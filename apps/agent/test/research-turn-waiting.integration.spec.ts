import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { db, EnrichmentStatus } from "@crm/db";
import { closeWaitingTask, failTask, taskToken } from "../agent/channels/crm";
import { DISPATCH } from "../agent/lib/dispatch-config";

const email = `turn-waiting-${crypto.randomUUID()}@example.test`;
const taskIds: string[] = [];

async function clear() {
	if (taskIds.length > 0) {
		await db.agentTask.deleteMany({ where: { id: { in: taskIds.splice(0) } } });
	}
	await db.contact.deleteMany({ where: { email } });
}

beforeEach(clear);
afterEach(clear);

async function leased() {
	const contact = await db.contact.create({
		data: {
			firstName: "Waiting",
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
			attempts: 1,
			sessionId: "ses_current",
			leasedUntil: new Date(Date.now() + DISPATCH.research.leaseMs),
		},
		select: { id: true },
	});
	taskIds.push(task.id);
	return { contactId: contact.id, taskId: task.id };
}

async function contactStatus(contactId: string) {
	const contact = await db.contact.findUniqueOrThrow({
		where: { id: contactId },
		select: { enrichmentStatus: true },
	});
	return contact.enrichmentStatus;
}

describe("session.waiting after a turn", () => {
	it("closes the task when the turn succeeded", async () => {
		const { taskId, contactId } = await leased();

		expect(await closeWaitingTask(taskToken(taskId), 1)).toBe(true);

		const task = await db.agentTask.findUniqueOrThrow({
			where: { id: taskId },
		});
		expect(task.finishedAt).not.toBeNull();
		expect(task.outcome).toBe("ran");
		expect(await contactStatus(contactId)).toBe(EnrichmentStatus.COMPLETE);
	});

	it("leaves the task for retry when the same turn failed", async () => {
		const { taskId, contactId } = await leased();

		await failTask(taskToken(taskId), "the turn failed", "ses_current", 1);
		expect(await closeWaitingTask(taskToken(taskId), 1)).toBe(true);

		const task = await db.agentTask.findUniqueOrThrow({
			where: { id: taskId },
		});
		expect(task.finishedAt).toBeNull();
		expect(task.leasedUntil).toBeNull();
		expect(await contactStatus(contactId)).toBe(EnrichmentStatus.FAILED);
	});

	it("closes the task when the retry turn succeeds", async () => {
		const { taskId, contactId } = await leased();

		await failTask(taskToken(taskId), "the turn failed", "ses_current", 1);
		await db.agentTask.update({
			where: { id: taskId },
			data: {
				attempts: 2,
				leasedUntil: new Date(Date.now() + DISPATCH.research.leaseMs),
			},
		});
		await db.contact.update({
			where: { id: contactId },
			data: { enrichmentStatus: EnrichmentStatus.RUNNING },
		});
		expect(await closeWaitingTask(taskToken(taskId), 2)).toBe(true);

		const task = await db.agentTask.findUniqueOrThrow({
			where: { id: taskId },
		});
		expect(task.finishedAt).not.toBeNull();
		expect(await contactStatus(contactId)).toBe(EnrichmentStatus.COMPLETE);
	});

	it("leaves a token that names no task alone", async () => {
		expect(await closeWaitingTask("crm:adhoc:1234", null)).toBe(false);
		expect(await closeWaitingTask(undefined, null)).toBe(false);
	});
});
