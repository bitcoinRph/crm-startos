import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Db } from "@crm/db";
import { z } from "zod";
import { AGENT_DISPATCH } from "../src/agent/agent-dispatch.config";
import { AgentTriggerService } from "../src/agent/agent-trigger.service";
import {
	type ResearchHttpEvent,
	researchHttpEvent,
} from "./company-research-http-contract";

const realFetch = globalThis.fetch;
const priorUrl = process.env.AGENT_URL;
const prior = process.env.AGENT_BRIDGE_SECRET;
afterEach(() => {
	mock.restore();
	if (priorUrl === undefined) delete process.env.AGENT_URL;
	else process.env.AGENT_URL = priorUrl;
	if (prior === undefined) delete process.env.AGENT_BRIDGE_SECRET;
	else process.env.AGENT_BRIDGE_SECRET = prior;
});
it("relays only the company identifier and initiating user over the private bridge", async () => {
	process.env.AGENT_BRIDGE_SECRET = "synthetic-bridge";
	delete process.env.AGENT_URL;
	const network = spyOn(globalThis, "fetch").mockResolvedValue(
		Response.json({ written: true, activityId: "brief" }),
	);
	const trigger = new AgentTriggerService({} as Db);

	expect(await trigger.companyResearchRequested("company", "owner")).toEqual({
		written: true,
		activityId: "brief",
	});
	expect(String(network.mock.calls[0]?.[0])).toBe(
		"http://127.0.0.1:2000/internal/crm/company-research",
	);
	expect(JSON.parse(String(network.mock.calls[0]?.[1]?.body))).toEqual({
		companyId: "company",
		userId: "owner",
	});
});

async function within<T>(
	promise: Promise<T>,
	timeoutMs = 1500,
): Promise<T | false> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<false>((resolve) => {
				timer = setTimeout(() => resolve(false), timeoutMs);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

async function httpResearchFixture() {
	const child = spawn(
		"node",
		[
			"--import",
			fileURLToPath(
				new URL("./company-research-node-loader.mjs", import.meta.url),
			),
			fileURLToPath(
				new URL("./company-research-http-fixture.ts", import.meta.url),
			),
		],
		{
			env: {
				PATH: process.env.PATH,
				HOME: process.env.HOME,
				NODE_ENV: "test",
				CRM_TELEMETRY_DISABLED: "1",
				TEST_DATABASE_URL:
					"postgresql://synthetic:synthetic@127.0.0.1:1/cancellation_offline_test",
				BETTER_AUTH_SECRET: "synthetic-secret-at-least-32-characters-long",
				API_URL: "http://127.0.0.1:3001",
				ALLOWED_SIGN_IN: "example.test",
			},
			stdio: ["pipe", "pipe", "pipe"],
		},
	);
	const events = new Map<string, ResearchHttpEvent["value"]>();
	const waiting = new Map<
		string,
		(value: ResearchHttpEvent["value"]) => void
	>();
	let stderr = "";
	let pending = "";
	child.stderr.on("data", (chunk) => {
		stderr += String(chunk);
	});
	child.stdout.on("data", (chunk) => {
		pending += String(chunk);
		let newline = pending.indexOf("\n");
		while (newline !== -1) {
			const line = pending.slice(0, newline);
			pending = pending.slice(newline + 1);
			if (line.startsWith("{")) {
				const { event, value } = researchHttpEvent.parse(JSON.parse(line));
				events.set(event, value);
				waiting.get(event)?.(value);
			}
			newline = pending.indexOf("\n");
		}
	});
	const event = (name: string) =>
		events.has(name)
			? Promise.resolve(events.get(name))
			: new Promise<ResearchHttpEvent["value"]>((resolve) =>
					waiting.set(name, resolve),
				);
	const exited = new Promise<void>((resolve) =>
		child.once("exit", () => resolve()),
	);
	const close = async () => {
		child.stdin.end();
		if ((await within(exited)) === false) child.kill("SIGKILL");
		await exited;
	};
	const ready = z.url().safeParse(await within(event("ready"), 20000));
	if (!ready.success) {
		await close();
		throw new Error(`Research HTTP fixture did not start: ${stderr}`);
	}
	return {
		origin: ready.data,
		event,
		close,
		seen: (name: string) => events.has(name),
		finish: () => child.stdin.write("finish\n"),
	};
}

it("cancels the private bridge HTTP request after the owner disconnects with a fully read API request", async () => {
	const api = await httpResearchFixture();
	const controller = new AbortController();
	const response = realFetch(`${api.origin}/trpc/companies.research`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			cookie: "synthetic-session",
		},
		body: JSON.stringify({ id: "company" }),
		signal: controller.signal,
	}).catch(() => null);
	try {
		expect(await within(api.event("bridge-entered"))).toEqual({
			body: { companyId: "company", userId: "owner" },
			authorized: true,
		});
		expect(await within(api.event("request-closed"))).toBe(true);
		controller.abort();
		expect(await within(api.event("bridge-closed"))).toBe(true);
		expect(await within(api.event("bridge-signal-aborted"))).toBeNull();
	} finally {
		controller.abort();
		await response;
		await api.close();
	}
}, 30000);

it("does not cancel research when the owner request finishes uploading normally", async () => {
	const api = await httpResearchFixture();
	try {
		const response = realFetch(`${api.origin}/trpc/companies.research`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				cookie: "synthetic-session",
			},
			body: JSON.stringify({ id: "company" }),
			signal: AbortSignal.timeout(15000),
		});
		expect(await within(api.event("bridge-entered"))).toEqual({
			body: { companyId: "company", userId: "owner" },
			authorized: true,
		});
		expect(await within(api.event("request-closed"))).toBe(true);
		expect(api.seen("bridge-signal-aborted")).toBe(false);
		api.finish();
		const result = await response;
		expect(result.status).toBe(200);
		expect(await result.json()).toEqual({
			result: { data: { ok: true, queued: true } },
		});
	} finally {
		await api.close();
	}
}, 30000);

it.each([false, true])(
	"preserves the bridge deadline with caller signal present: %s",
	async (withCaller) => {
		process.env.AGENT_BRIDGE_SECRET = "synthetic-bridge";
		const deadline = new AbortController();
		const caller = new AbortController();
		const timeout = spyOn(AbortSignal, "timeout").mockReturnValue(
			deadline.signal,
		);
		let bridgeSignal: AbortSignal | null | undefined;
		spyOn(globalThis, "fetch").mockImplementation(
			Object.assign(
				(_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
					bridgeSignal = init?.signal;
					return new Promise<Response>((_resolve, reject) => {
						init?.signal?.addEventListener(
							"abort",
							() => reject(init.signal?.reason),
							{
								once: true,
							},
						);
					});
				},
				{ preconnect: realFetch.preconnect },
			),
		);
		const trigger = new AgentTriggerService({} as Db);
		const result = trigger.companyResearchRequested(
			"company",
			"owner",
			withCaller ? caller.signal : undefined,
		);
		expect(timeout).toHaveBeenCalledWith(AGENT_DISPATCH.research.timeoutMs);
		expect(bridgeSignal?.aborted).toBe(false);
		deadline.abort(new Error("synthetic-deadline"));
		expect(await result).toMatchObject({ written: false });
		expect(bridgeSignal?.aborted).toBe(true);
		expect(caller.signal.aborted).toBe(false);
	},
);

it("carries an already-aborted caller signal to the bridge transport", async () => {
	process.env.AGENT_BRIDGE_SECRET = "synthetic-bridge";
	const caller = new AbortController();
	caller.abort(new Error("synthetic-owner-abort"));
	let bridgeSignal: AbortSignal | null | undefined;
	spyOn(globalThis, "fetch").mockImplementation(
		Object.assign(
			async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
				bridgeSignal = init?.signal;
				throw init?.signal?.reason;
			},
			{ preconnect: realFetch.preconnect },
		),
	);
	const trigger = new AgentTriggerService({} as Db);
	expect(
		await trigger.companyResearchRequested("company", "owner", caller.signal),
	).toMatchObject({ written: false });
	expect(bridgeSignal?.aborted).toBe(true);
	expect(bridgeSignal?.reason).toBe(caller.signal.reason);
});
