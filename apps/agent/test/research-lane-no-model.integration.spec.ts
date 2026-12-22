import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { db, EnrichmentStatus } from "@crm/db";
import { DIRECT_KINDS } from "@crm/db/agent-tasks";
import { runResearchLane, taskAuth } from "../agent/lib/dispatch";
import { DISPATCH } from "../agent/lib/dispatch-config";
import type { LeasedTask } from "../agent/lib/tasks";

const REASON = "no-model-lane-test";
const EMAIL_PREFIX = "no-model-lane-";
const USER_ID = "no-model-lane-user";
const TEST_PRIORITY = 2_000_000;

const saved = process.env.CRM_INFERENCE_MODE;

async function clear() {
	await db.agentTask.deleteMany({ where: { reason: REASON } });
	await db.contact.deleteMany({
		where: { email: { startsWith: EMAIL_PREFIX } },
	});
	await db.codexConnection.deleteMany({ where: { userId: USER_ID } });
	await db.user.deleteMany({ where: { id: USER_ID } });
}

beforeEach(async () => {
	await clear();
	await db.user.create({
		data: { id: USER_ID, name: USER_ID, email: `${USER_ID}@example.test` },
	});
});

afterEach(async () => {
	if (saved === undefined) delete process.env.CRM_INFERENCE_MODE;
	else process.env.CRM_INFERENCE_MODE = saved;
	await clear();
});

async function connectCodex() {
	await db.codexConnection.create({
		data: {
			userId: USER_ID,
			kind: "CHATGPT",
			label: "rep@example.com",
			sealed: "sealed",
			modelId: "gpt-test",
			modelContextWindowTokens: 200_000,
		},
	});
}

async function queueIdentify(requestedById: string | null) {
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
			requestedById,
		},
		select: { id: true },
	});
	return { contact, task };
}

async function drain() {
	const started: LeasedTask[] = [];
	await runResearchLane(async (task) => {
		started.push(task);
		return { id: "session" };
	});
	return started;
}

async function closed(taskId: string, contactId: string) {
	const row = await db.agentTask.findUniqueOrThrow({ where: { id: taskId } });
	const contact = await db.contact.findUniqueOrThrow({
		where: { id: contactId },
		select: { enrichmentStatus: true, enrichmentError: true },
	});
	return { row, contact };
}

describe("research lane without a Gateway model", () => {
	for (const mode of ["LOCAL", "DISABLED", undefined]) {
		it(`closes an automatic task in ${mode ?? "unset"} mode`, async () => {
			if (mode === undefined) delete process.env.CRM_INFERENCE_MODE;
			else process.env.CRM_INFERENCE_MODE = mode;
			const { contact, task } = await queueIdentify(null);

			const started = await drain();

			expect(started.map((t) => t.id)).not.toContain(task.id);
			const after = await closed(task.id, contact.id);
			expect(after.row.finishedAt).not.toBeNull();
			expect(after.row.outcome).toBe(DISPATCH.research.noModel.automatic);
			expect(after.contact.enrichmentStatus).toBe(EnrichmentStatus.SKIPPED);
			expect(after.contact.enrichmentError).toBe(
				DISPATCH.research.noModel.automatic,
			);
		});
	}

	it("starts a requested task when the requester has Codex", async () => {
		process.env.CRM_INFERENCE_MODE = "LOCAL";
		await connectCodex();
		const { contact, task } = await queueIdentify(USER_ID);

		const started = await drain();

		const mine = started.find((t) => t.id === task.id);
		expect(mine?.requestedById).toBe(USER_ID);
		expect(taskAuth(mine as LeasedTask).attributes).toMatchObject({
			requestedBy: USER_ID,
		});
		const after = await closed(task.id, contact.id);
		expect(after.row.finishedAt).toBeNull();
		expect(after.contact.enrichmentStatus).toBe(EnrichmentStatus.RUNNING);
	});

	it("closes a requested task when the requester has no Codex", async () => {
		process.env.CRM_INFERENCE_MODE = "LOCAL";
		const { contact, task } = await queueIdentify(USER_ID);

		const started = await drain();

		expect(started.map((t) => t.id)).not.toContain(task.id);
		const after = await closed(task.id, contact.id);
		expect(after.row.finishedAt).not.toBeNull();
		expect(after.contact.enrichmentStatus).toBe(EnrichmentStatus.SKIPPED);
		expect(after.contact.enrichmentError).toBe(
			DISPATCH.research.noModel.noCodex,
		);
	});

	it("starts every task in LEGACY_GATEWAY mode", async () => {
		process.env.CRM_INFERENCE_MODE = "LEGACY_GATEWAY";
		const { contact, task } = await queueIdentify(null);

		const started = await drain();

		expect(started.map((t) => t.id)).toContain(task.id);
		const after = await closed(task.id, contact.id);
		expect(after.row.finishedAt).toBeNull();
		expect(after.contact.enrichmentStatus).toBe(EnrichmentStatus.RUNNING);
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

		await drain();

		const row = await db.agentTask.findUniqueOrThrow({
			where: { id: direct.id },
		});
		expect(row.finishedAt).toBeNull();
		expect(row.attempts).toBe(0);
	});
});
