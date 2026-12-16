import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { db, EnrichmentStatus } from "@crm/db";
import { DIRECT_KINDS } from "@crm/db/agent-tasks";
import { runResearchLane } from "../agent/lib/dispatch";
import { DISPATCH } from "../agent/lib/dispatch-config";

const REASON = "no-model-lane-test";
const EMAIL_PREFIX = "no-model-lane-";
const TEST_PRIORITY = 2_000_000;

const saved = process.env.CRM_INFERENCE_MODE;

async function clear() {
	await db.agentTask.deleteMany({ where: { reason: REASON } });
	await db.contact.deleteMany({
		where: { email: { startsWith: EMAIL_PREFIX } },
	});
}

beforeEach(clear);
afterEach(async () => {
	if (saved === undefined) delete process.env.CRM_INFERENCE_MODE;
	else process.env.CRM_INFERENCE_MODE = saved;
	await clear();
});

async function queueIdentify() {
	const contact = await db.contact.create({
		data: {
			firstName: "Lane",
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
			contactId: contact.id,
		},
		select: { id: true },
	});
	return { contact, task };
}

async function drain(start: () => Promise<{ id: string }>) {
	let calls = 0;
	const started = await runResearchLane(async () => {
		calls += 1;
		return start();
	});
	return { started, calls };
}

describe("research lane without a Gateway model", () => {
	for (const mode of ["LOCAL", "DISABLED", undefined]) {
		it(`closes the task and skips the contact in ${mode ?? "unset"} mode`, async () => {
			if (mode === undefined) delete process.env.CRM_INFERENCE_MODE;
			else process.env.CRM_INFERENCE_MODE = mode;
			const { contact, task } = await queueIdentify();

			const { started, calls } = await drain(async () => ({ id: "session" }));

			expect(calls).toBe(0);
			expect(started).toBe(0);

			const row = await db.agentTask.findUniqueOrThrow({
				where: { id: task.id },
			});
			expect(row.finishedAt).not.toBeNull();
			expect(row.outcome).toBe(DISPATCH.research.noModel.outcome);

			const after = await db.contact.findUniqueOrThrow({
				where: { id: contact.id },
				select: { enrichmentStatus: true, enrichmentError: true },
			});
			expect(after.enrichmentStatus).toBe(EnrichmentStatus.SKIPPED);
			expect(after.enrichmentError).toBe(DISPATCH.research.noModel.reason);
		});
	}

	it("starts a session in LEGACY_GATEWAY mode", async () => {
		process.env.CRM_INFERENCE_MODE = "LEGACY_GATEWAY";
		const { contact, task } = await queueIdentify();

		const { started, calls } = await drain(async () => ({ id: "session" }));

		expect(calls).toBeGreaterThanOrEqual(1);
		expect(started).toBeGreaterThanOrEqual(1);

		const row = await db.agentTask.findUniqueOrThrow({
			where: { id: task.id },
		});
		expect(row.finishedAt).toBeNull();

		const after = await db.contact.findUniqueOrThrow({
			where: { id: contact.id },
			select: { enrichmentStatus: true },
		});
		expect(after.enrichmentStatus).toBe(EnrichmentStatus.RUNNING);
	});

	it("leaves direct kinds alone", async () => {
		process.env.CRM_INFERENCE_MODE = "LOCAL";
		const direct = await db.agentTask.create({
			data: {
				kind: DIRECT_KINDS[0],
				reason: REASON,
				dueAt: new Date(Date.now() - 1000),
				priority: TEST_PRIORITY,
				budget: 2,
			},
			select: { id: true },
		});

		await drain(async () => ({ id: "session" }));

		const row = await db.agentTask.findUniqueOrThrow({
			where: { id: direct.id },
		});
		expect(row.finishedAt).toBeNull();
		expect(row.attempts).toBe(0);
	});
});
