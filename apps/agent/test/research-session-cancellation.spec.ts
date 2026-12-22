import { afterEach, expect, it, mock, spyOn } from "bun:test";
import type { SendFn } from "eve/channels";
import * as attempt from "../agent/lib/company-research-attempt";
import { runCompanyResearchSession } from "../agent/lib/company-research-session";

type Session = Awaited<ReturnType<SendFn>>;
type Event =
	Awaited<ReturnType<Session["getEventStream"]>> extends ReadableStream<
		infer Value
	>
		? Value
		: never;

const meta = { id: "synthetic-event", at: "2026-12-05T00:00:00.000Z" };
const failed: Event = {
	type: "turn.failed",
	data: {
		code: "SYNTHETIC_FAILURE",
		message: "Synthetic turn failure",
		sequence: 0,
		turnId: "synthetic-turn",
	},
	meta,
};
const cancelled: Event = {
	type: "turn.cancelled",
	data: { sequence: 0, turnId: "synthetic-turn" },
	meta,
};
const resultEvent: Event = {
	type: "action.result",
	data: {
		sequence: 0,
		stepIndex: 1,
		turnId: "synthetic-turn",
		status: "completed",
		result: {
			kind: "tool-result",
			callId: "synthetic-call",
			toolName: "research_company",
			output: { written: true, activityId: "synthetic-activity" },
		},
	},
	meta,
};
const completed: Event = { type: "session.completed", meta };
const sessionFailed: Event = {
	type: "session.failed",
	data: {
		code: "SYNTHETIC_FAILURE",
		message: "Synthetic session failure",
		sessionId: "synthetic-session",
	},
	meta,
};

function stream(events: Event[] = []) {
	return new ReadableStream<Event>({
		start(controller) {
			for (const event of events) controller.enqueue(event);
			controller.close();
		},
	});
}

function admittedSession(getEventStream: Session["getEventStream"]) {
	const release = Promise.withResolvers<void>();
	const site = mock(() => {});
	const model = mock(() => {});
	const activity = mock(() => {});
	let stopped = false;
	const cancel = mock(async () => {
		await Promise.resolve();
		stopped = true;
		return { status: "accepted" as const };
	});
	const work = release.promise.then(() => {
		if (stopped) return;
		site();
		model();
		activity();
	});
	const send: SendFn = mock(async () => ({
		id: "synthetic-session",
		continuationToken: "synthetic-token",
		getEventStream,
		getStreamTailIndex: async () => -1,
		cancel,
	}));
	return { send, cancel, release, work, site, model, activity };
}

afterEach(() => mock.restore());

const failures: [string, Session["getEventStream"]][] = [
	[
		"stream acquisition rejection",
		async () => {
			throw new Error("SYNTHETIC_STREAM_SETUP_FAILURE");
		},
	],
	[
		"reader acquisition failure",
		async () => {
			const locked = stream();
			locked.getReader();
			return locked;
		},
	],
	[
		"stream read rejection",
		async () =>
			new ReadableStream<Event>({
				pull(controller) {
					controller.error(new Error("SYNTHETIC_STREAM_READ_FAILURE"));
				},
			}),
	],
	["stream closure before completion", async () => stream()],
	["stream closure after a tool result", async () => stream([resultEvent])],
	["turn failure before session termination", async () => stream([failed])],
	[
		"turn cancellation before session termination",
		async () => stream([cancelled]),
	],
];

it.each(failures)(
	"cancels admitted research after %s before subsequent effects",
	async (_name, getEventStream) => {
		const readback = spyOn(
			attempt,
			"companyResearchActivity",
		).mockResolvedValue(null);
		const session = admittedSession(getEventStream);
		const result = await runCompanyResearchSession(
			"synthetic-company",
			"synthetic-owner",
			session.send,
			new AbortController().signal,
		);
		session.release.resolve();
		await session.work;
		expect(session.site).not.toHaveBeenCalled();
		expect(session.model).not.toHaveBeenCalled();
		expect(session.activity).not.toHaveBeenCalled();
		expect(session.cancel).toHaveBeenCalledTimes(1);
		expect(readback).not.toHaveBeenCalled();
		expect(result).toEqual({
			written: false,
			reason:
				"Company research did not complete. Check the timeline before retrying.",
		});
	},
);

it.each([
	["completed", completed],
	["failed", sessionFailed],
] as const)("does not cancel an already %s session", async (_name, event) => {
	const session = admittedSession(async () => stream([event]));
	const result = await runCompanyResearchSession(
		"synthetic-company",
		"synthetic-owner",
		session.send,
		new AbortController().signal,
	);
	expect(result.written).toBe(false);
	expect(session.cancel).not.toHaveBeenCalled();
});

it("returns the verified Activity after session completion without cancellation", async () => {
	const activity = { written: true as const, activityId: "synthetic-activity" };
	const readback = spyOn(attempt, "companyResearchActivity").mockResolvedValue(
		activity,
	);
	const session = admittedSession(async () => stream([resultEvent, completed]));
	const result = await runCompanyResearchSession(
		"synthetic-company",
		"synthetic-owner",
		session.send,
		new AbortController().signal,
	);
	expect(result).toEqual(activity);
	expect(readback).toHaveBeenCalledWith(
		"synthetic-company",
		"synthetic-session",
	);
	expect(session.cancel).not.toHaveBeenCalled();
});

it("requests cancellation only once when caller abort races stream cleanup", async () => {
	const caller = new AbortController();
	const session = admittedSession(async () => {
		caller.abort();
		return stream();
	});
	const result = await runCompanyResearchSession(
		"synthetic-company",
		"synthetic-owner",
		session.send,
		caller.signal,
	);
	session.release.resolve();
	await session.work;
	expect(result.written).toBe(false);
	expect(session.cancel).toHaveBeenCalledTimes(1);
	expect(session.site).not.toHaveBeenCalled();
	expect(session.model).not.toHaveBeenCalled();
	expect(session.activity).not.toHaveBeenCalled();
});

it("keeps refusal when the cancellation request rejects", async () => {
	const session = admittedSession(async () => {
		throw new Error("SYNTHETIC_STREAM_SETUP_FAILURE");
	});
	session.cancel.mockRejectedValue(new Error("SYNTHETIC_CANCEL_FAILURE"));
	const result = await runCompanyResearchSession(
		"synthetic-company",
		"synthetic-owner",
		session.send,
		new AbortController().signal,
	);
	expect(result.written).toBe(false);
	expect(session.cancel).toHaveBeenCalledTimes(1);
});
