import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { db } from "@crm/db";
import * as live from "../agent/lib/site-live-read";
import * as staticReader from "../agent/lib/site-static-reader";
import { researchSessionFixture } from "./research-session-fixture";

let fixture: Awaited<ReturnType<typeof researchSessionFixture>> | undefined;
const owner = `research-session-owner-${crypto.randomUUID()}`;
const companyId = `research-session-company-${crypto.randomUUID()}`;
afterEach(async () => {
	const receipts = await fixture?.receipts().catch(() => []);
	await fixture?.close();
	fixture = undefined;
	mock.restore();
	await db.activity.deleteMany({ where: { companyId } });
	await db.agentTask.deleteMany({ where: { companyId } });
	await db.company.deleteMany({ where: { id: companyId } });
	await db.member.deleteMany({ where: { userId: owner } });
	await db.codexConnection.deleteMany({ where: { userId: owner } });
	await db.user.deleteMany({ where: { id: owner } });
	await db.trackingCounter.deleteMany({
		where: {
			key: {
				in: (receipts ?? []).map(
					(event) => `research:attempt:${event.sessionId}`,
				),
			},
		},
	});
});

async function seed() {
	await db.organization.upsert({
		where: { id: "workspace" },
		update: {},
		create: {
			id: "workspace",
			name: "Test",
			slug: "test",
			createdAt: new Date(),
		},
	});
	await db.user.create({
		data: { id: owner, name: "Owner", email: `${owner}@example.test` },
	});
	await db.member.create({
		data: {
			id: owner,
			userId: owner,
			organizationId: "workspace",
			role: "owner",
			createdAt: new Date(),
		},
	});
	await db.company.create({
		data: {
			id: companyId,
			name: "Company",
			website: "https://company.com/",
			ownerId: owner,
		},
	});
	await db.codexConnection.create({
		data: {
			userId: owner,
			label: "Offline",
			kind: "CHATGPT",
			status: "ACTIVE",
			modelId: "synthetic",
			modelContextWindowTokens: 262144,
			sealed: "not-a-credential",
		},
	});
}

it("refuses the second tool call in one real Eve step before an attempt or research effects", async () => {
	await seed();
	const modelTransport = spyOn(globalThis, "fetch").mockRejectedValue(
		new Error("UNEXPECTED_MODEL"),
	);
	const read = spyOn(staticReader, "readStaticSite").mockResolvedValue({
		outcome: "refused",
		status: "SKIPPED",
		reason: "page_missing",
		retryable: false,
	});
	spyOn(live, "crawl4aiReaderAccess").mockReturnValue({
		...live.crawl4aiReaderAccess({ origin: "", token: "" }),
		ready: async () => ({ ok: true as const }),
	});
	fixture = await researchSessionFixture({ double: true });
	await fixture.run(companyId, owner);
	const receipts = await fixture.receipts();
	const results = receipts
		.filter((event) => event.type === "action.result")
		.sort((left, right) =>
			left.data.result.callId.localeCompare(right.data.result.callId),
		);
	expect(results.map((event) => event.data.stepIndex)).toEqual([0, 0]);
	expect(modelTransport).not.toHaveBeenCalled();
	expect(read).not.toHaveBeenCalled();
	expect(results.map((event) => event.data.result.output)).toEqual([
		{ reserved: true },
		{
			written: false,
			reason: "Research requires a checkpointed two-unit charge.",
		},
	]);
	expect(
		await db.trackingCounter.count({
			where: { key: `research:attempt:${receipts.at(-1)?.sessionId}` },
		}),
	).toBe(0);
	expect(await db.activity.count({ where: { companyId } })).toBe(0);
	expect(await db.agentTask.count({ where: { companyId } })).toBe(0);
	expect(receipts.at(-1)?.focus.spent).toBe(2);
}, 120000);

it("keeps the two-unit charge when the admitted page read fails", async () => {
	await seed();
	const read = spyOn(staticReader, "readStaticSite").mockResolvedValue({
		outcome: "refused",
		status: "SKIPPED",
		reason: "page_missing",
		retryable: false,
	});
	spyOn(live, "crawl4aiReaderAccess").mockReturnValue({
		...live.crawl4aiReaderAccess({ origin: "", token: "" }),
		ready: async () => ({ ok: true as const }),
	});
	fixture = await researchSessionFixture();
	const { outputs } = await fixture.run(companyId, owner);
	expect(outputs).toEqual([
		{ reserved: true },
		{ written: false, reason: "page_missing" },
	]);
	expect(read).toHaveBeenCalledTimes(1);
	const receipts = await fixture.receipts();
	const starts = receipts.filter((event) => event.type === "step.started");
	expect(starts.map((event) => event.focus.spent)).toEqual([0, 2, 2]);
	expect(starts.map((event) => event.focus.budget)).toEqual([2, 2, 2]);
	expect(receipts.at(-1)?.focus.spent).toBe(2);
}, 120000);

it("stops configured owner research when the session budget is spent", async () => {
	await seed();
	const read = spyOn(staticReader, "readStaticSite");
	fixture = await researchSessionFixture({ exhausted: true });
	const { outputs } = await fixture.run(companyId, owner);
	expect(outputs).toEqual([
		{
			written: false,
			reason: expect.stringContaining("budget for this contact is spent"),
		},
	]);
	expect((await fixture.receipts()).at(-1)?.focus).toMatchObject({
		spent: 4,
		exhausted: true,
	});
	expect(read).not.toHaveBeenCalled();
}, 120000);

it("uses the disposable database in the production-mode fixture", async () => {
	await seed();
	const read = spyOn(staticReader, "readStaticSite").mockResolvedValue({
		outcome: "refused",
		status: "SKIPPED",
		reason: "page_missing",
		retryable: false,
	});
	spyOn(live, "crawl4aiReaderAccess").mockReturnValue({
		...live.crawl4aiReaderAccess({ origin: "", token: "" }),
		ready: async () => ({ ok: true as const }),
	});
	const originalUrl = process.env.DATABASE_URL;
	process.env.DATABASE_URL =
		"postgresql://surgical@127.0.0.1:65534/not_the_test_database";
	try {
		fixture = await researchSessionFixture();
		const { outputs } = await fixture.run(companyId, owner);
		expect(outputs).toEqual([
			{ reserved: true },
			{ written: false, reason: "page_missing" },
		]);
		expect(read).toHaveBeenCalledTimes(1);
	} finally {
		if (originalUrl === undefined) delete process.env.DATABASE_URL;
		else process.env.DATABASE_URL = originalUrl;
	}
}, 120000);

it("refuses a larger managed budget before charging or research effects", async () => {
	await seed();
	const read = spyOn(staticReader, "readStaticSite").mockResolvedValue({
		outcome: "refused",
		status: "SKIPPED",
		reason: "page_missing",
		retryable: false,
	});
	spyOn(live, "crawl4aiReaderAccess").mockReturnValue({
		...live.crawl4aiReaderAccess({ origin: "", token: "" }),
		ready: async () => ({ ok: true as const }),
	});
	fixture = await researchSessionFixture({ budget: 4 });
	const { outputs } = await fixture.run(companyId, owner);
	expect(outputs).toEqual([
		{ written: false, reason: "Research requires a two-unit session ceiling." },
	]);
	expect(read).not.toHaveBeenCalled();
	expect((await fixture.receipts()).at(-1)?.focus.spent).toBe(0);
}, 120000);

it.each(["DISABLED", "LOCAL", "LEGACY_GATEWAY"] as const)(
	"fails closed on a real step resolver error in %s",
	async (inferenceMode) => {
		await seed();
		const network = spyOn(globalThis, "fetch").mockRejectedValue(
			new Error("UNEXPECTED_VENDOR"),
		);
		const read = spyOn(staticReader, "readStaticSite");
		fixture = await researchSessionFixture({
			resolverError: true,
			inferenceMode,
		});
		const { outputs } = await fixture.run(companyId, owner);
		const receipts = await fixture.receipts();
		const log = await readFile(join(fixture.directory, "server.log"), "utf8");
		expect(outputs).toEqual([]);
		expect(log).toContain(
			"Dynamic model resolver (step.started) threw - skipping",
		);
		expect(log).toContain("SYNTHETIC_RESEARCH_RESOLVER_FAILURE");
		expect(log).toContain("INFERENCE_UNAVAILABLE");
		expect(
			receipts.filter((event) => event.type === "step.started").length,
		).toBeGreaterThan(0);
		expect(
			receipts
				.filter((event) => event.type === "step.started")
				.every((event) => event.focus.spent === 0 && event.focus.budget === 2),
		).toBe(true);
		expect(network).not.toHaveBeenCalled();
		expect(read).not.toHaveBeenCalled();
		expect(
			await db.trackingCounter.count({
				where: { key: `research:attempt:${receipts.at(-1)?.sessionId}` },
			}),
		).toBe(0);
		expect(await db.activity.count({ where: { companyId } })).toBe(0);
		expect((await fixture.receipts()).at(-1)?.focus.spent).toBe(0);
	},
	120000,
);

it("carries the research deadline and caller cancellation into inline extraction", async () => {
	await seed();
	const read = spyOn(staticReader, "readStaticSite").mockResolvedValue({
		outcome: "read",
		finalUrl: "https://company.com/",
		html: "<p>Public text</p>",
		bytes: 18,
	});
	const entered = Promise.withResolvers<void>();
	let extractionSignal: AbortSignal | undefined;
	const reader = live.crawl4aiReaderAccess({ origin: "", token: "" });
	spyOn(live, "crawl4aiReaderAccess").mockReturnValue({
		...reader,
		ready: async () => ({ ok: true as const }),
		processInline: async (_input, options) => {
			extractionSignal = options?.signal;
			entered.resolve();
			await new Promise<void>((resolve) => {
				if (extractionSignal?.aborted) resolve();
				else
					extractionSignal?.addEventListener("abort", () => resolve(), {
						once: true,
					});
			});
			return { outcome: "refused", reason: "cancelled" };
		},
	});
	fixture = await researchSessionFixture();
	const running = fixture.run(companyId, owner);
	await entered.promise;
	const sessionId = (await fixture.receipts()).at(-1)?.sessionId;
	if (!sessionId) throw new Error("Missing managed session");
	await fixture.cancel(sessionId);
	await running;
	expect(extractionSignal).toBeInstanceOf(AbortSignal);
	expect(extractionSignal?.aborted).toBe(true);
	expect(read).toHaveBeenCalledTimes(1);
	expect((await fixture.receipts()).at(-1)?.focus.spent).toBe(2);
	expect(await db.activity.count({ where: { companyId } })).toBe(0);
}, 120000);
