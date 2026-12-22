import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { db, EnrichmentStatus } from "@crm/db";
import { failTask, taskToken } from "../agent/channels/crm";
import { DISPATCH } from "../agent/lib/dispatch-config";

const email = `turn-failure-${crypto.randomUUID()}@example.test`;
const taskIds: string[] = [];

async function clear() {
	if (taskIds.length > 0) {
		await db.agentTask.deleteMany({ where: { id: { in: taskIds.splice(0) } } });
	}
	await db.contact.deleteMany({ where: { email } });
}

beforeEach(clear);
afterEach(clear);

async function leased(attempts: number, sessionId: string | null) {
	const contact = await db.contact.create({
		data: {
			firstName: "Turn",
			email,
			enrichmentStatus: EnrichmentStatus.RUNNING,
		},
		select: { id: true },
	});
	const task = await db.agentTask.create({
		data: {
			kind: "identify",
			reason: "test",
			dueAt: new Date(Date.now() - 1000),
			budget: 4,
			contactId: contact.id,
			startedAt: new Date(),
			attempts,
			sessionId,
			leasedUntil: new Date(Date.now() + DISPATCH.research.leaseMs),
		},
		select: { id: true },
	});
	taskIds.push(task.id);
	return { contactId: contact.id, taskId: task.id };
}

async function state(taskId: string, contactId: string) {
	const task = await db.agentTask.findUniqueOrThrow({ where: { id: taskId } });
	const contact = await db.contact.findUniqueOrThrow({
		where: { id: contactId },
		select: { enrichmentStatus: true },
	});
	return { task, contact };
}

describe("a failure from a turn that is not the task's current one", () => {
	it("leaves a newer attempt's lease alone when the attempt is older", async () => {
		const { taskId, contactId } = await leased(2, "ses_new");

		await failTask(taskToken(taskId), "late failure", "ses_old", 1);

		const { task, contact } = await state(taskId, contactId);
		expect(task.leasedUntil).not.toBeNull();
		expect(contact.enrichmentStatus).toBe(EnrichmentStatus.RUNNING);
	});

	it("leaves the lease alone when an unknown attempt comes from another session", async () => {
		const { taskId, contactId } = await leased(2, "ses_new");

		await failTask(taskToken(taskId), "late failure", "ses_old", null);

		const { task, contact } = await state(taskId, contactId);
		expect(task.leasedUntil).not.toBeNull();
		expect(contact.enrichmentStatus).toBe(EnrichmentStatus.RUNNING);
	});

	it("leaves the lease alone when an unknown attempt has no linked session to match", async () => {
		const { taskId } = await leased(2, null);

		await failTask(taskToken(taskId), "late failure", "ses_old", null);

		const task = await db.agentTask.findUniqueOrThrow({
			where: { id: taskId },
		});
		expect(task.leasedUntil).not.toBeNull();
	});
});

describe("a failure from the task's current turn", () => {
	it("releases the task when the attempt matches", async () => {
		const { taskId, contactId } = await leased(2, "ses_new");

		await failTask(taskToken(taskId), "the turn failed", "ses_new", 2);

		const { task, contact } = await state(taskId, contactId);
		expect(task.leasedUntil).toBeNull();
		expect(contact.enrichmentStatus).toBe(EnrichmentStatus.FAILED);
	});

	it("releases the task when the session matches and the attempt is unknown", async () => {
		const { taskId } = await leased(1, "ses_current");

		await failTask(
			taskToken(taskId),
			"the session failed",
			"ses_current",
			null,
		);

		const task = await db.agentTask.findUniqueOrThrow({
			where: { id: taskId },
		});
		expect(task.leasedUntil).toBeNull();
	});

	it("releases once when session.failed follows turn.failed", async () => {
		const { taskId } = await leased(1, "ses_current");

		await failTask(taskToken(taskId), "the turn failed", "ses_current", 1);
		const first = await db.agentTask.findUniqueOrThrow({
			where: { id: taskId },
		});
		await new Promise((resolve) => setTimeout(resolve, 20));
		await failTask(
			taskToken(taskId),
			"the session failed",
			"ses_current",
			null,
		);
		const second = await db.agentTask.findUniqueOrThrow({
			where: { id: taskId },
		});

		expect(second.dueAt.getTime()).toBe(first.dueAt.getTime());
	});
});
