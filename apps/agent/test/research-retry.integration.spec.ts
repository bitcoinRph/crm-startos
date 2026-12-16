import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { db, EnrichmentStatus } from "@crm/db";
import { runResearchLane } from "../agent/lib/dispatch";
import { DISPATCH } from "../agent/lib/dispatch-config";
import { retireExhausted } from "../agent/lib/tasks";

const REASON = "research-retry-test";
const EMAIL_PREFIX = "research-retry-";
const TEST_PRIORITY = 2_000_000;
const SLACK_MS = 10_000;

const saved = process.env.CRM_INFERENCE_MODE;

async function clear() {
	await db.agentTask.deleteMany({ where: { reason: REASON } });
	await db.contact.deleteMany({
		where: { email: { startsWith: EMAIL_PREFIX } },
	});
}

beforeEach(async () => {
	await clear();
	process.env.CRM_INFERENCE_MODE = "LEGACY_GATEWAY";
});

afterEach(async () => {
	if (saved === undefined) delete process.env.CRM_INFERENCE_MODE;
	else process.env.CRM_INFERENCE_MODE = saved;
	await clear();
});

async function queueIdentify(
	attempts: number,
	sessionId: string | null = null,
) {
	const contact = await db.contact.create({
		data: {
			firstName: "Retry",
			email: `${EMAIL_PREFIX}${crypto.randomUUID()}@example.test`,
		},
		select: { id: true },
	});
	const task = await db.agentTask.create({
		data: {
			kind: "identify",
			reason: REASON,
			dueAt: new Date(Date.now() - 1000),
			priority: TEST_PRIORITY,
			budget: 2,
			attempts,
			sessionId,
			contactId: contact.id,
		},
		select: { id: true },
	});
	return { contactId: contact.id, taskId: task.id };
}

async function failingStart() {
	await runResearchLane(async () => {
		throw new Error("the session did not start");
	});
}

function expectAbout(actual: Date | null, offsetMs: number, from: number) {
	expect(actual).not.toBeNull();
	const delta = (actual?.getTime() ?? 0) - from;
	expect(delta).toBeGreaterThan(offsetMs - SLACK_MS);
	expect(delta).toBeLessThan(offsetMs + SLACK_MS);
}

describe("a failed research start", () => {
	it("releases the lease and comes back after the first backoff", async () => {
		const { taskId, contactId } = await queueIdentify(0);
		const before = Date.now();

		await failingStart();

		const row = await db.agentTask.findUniqueOrThrow({ where: { id: taskId } });
		expect(row.attempts).toBe(1);
		expect(row.finishedAt).toBeNull();
		expect(row.leasedUntil).toBeNull();
		expectAbout(row.dueAt, DISPATCH.research.retry.backoffMs[0], before);

		const contact = await db.contact.findUniqueOrThrow({
			where: { id: contactId },
		});
		expect(contact.enrichmentStatus).toBe(EnrichmentStatus.FAILED);
	});

	it("waits longer after the second failure", async () => {
		const { taskId } = await queueIdentify(1);
		const before = Date.now();

		await failingStart();

		const row = await db.agentTask.findUniqueOrThrow({ where: { id: taskId } });
		expect(row.attempts).toBe(2);
		expect(row.leasedUntil).toBeNull();
		expectAbout(row.dueAt, DISPATCH.research.retry.backoffMs[1], before);
	});

	it("forgets the earlier attempt's session when it claims the task", async () => {
		const { taskId } = await queueIdentify(1, "ses_old");

		await failingStart();

		const row = await db.agentTask.findUniqueOrThrow({ where: { id: taskId } });
		expect(row.sessionId).toBeNull();
	});

	it("is retired at once after the last attempt fails", async () => {
		const { taskId } = await queueIdentify(2);

		await failingStart();
		await retireExhausted();

		const row = await db.agentTask.findUniqueOrThrow({ where: { id: taskId } });
		expect(row.attempts).toBe(3);
		expect(row.finishedAt).not.toBeNull();
	});
});

describe("a research session that started", () => {
	it("keeps the long lease while it runs", async () => {
		const { taskId } = await queueIdentify(0);
		const before = Date.now();

		await runResearchLane(async () => ({ id: "session" }));

		const row = await db.agentTask.findUniqueOrThrow({ where: { id: taskId } });
		expectAbout(row.leasedUntil, DISPATCH.research.leaseMs, before);
	});
});
