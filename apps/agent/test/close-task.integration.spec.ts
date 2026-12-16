import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { db, EnrichmentStatus } from "@crm/db";
import { closeTask, failTask, taskToken } from "../agent/channels/crm";
import { DISPATCH } from "../agent/lib/dispatch-config";

const kind = "identify";
const email = `close-task-${crypto.randomUUID()}@example.test`;

const taskIds: string[] = [];

async function clear() {
	if (taskIds.length > 0) {
		await db.agentTask.deleteMany({ where: { id: { in: taskIds.splice(0) } } });
	}
	await db.contact.deleteMany({ where: { email } });
}

beforeEach(clear);
afterEach(clear);

async function running() {
	const contact = await db.contact.create({
		data: {
			firstName: "Close",
			email,
			enrichmentStatus: EnrichmentStatus.RUNNING,
		},
		select: { id: true },
	});

	const task = await db.agentTask.create({
		data: {
			kind,
			reason: "test",
			dueAt: new Date(Date.now() - 1000),
			budget: 4,
			contactId: contact.id,
			startedAt: new Date(),
			attempts: 1,
		},
		select: { id: true },
	});

	taskIds.push(task.id);

	return { contactId: contact.id, taskId: task.id };
}

describe("closeTask", () => {
	it("closes the row and marks the record complete", async () => {
		const { contactId, taskId } = await running();

		expect(await closeTask(taskToken(taskId), "ran")).toBe(true);

		const task = await db.agentTask.findUnique({ where: { id: taskId } });
		expect(task?.finishedAt).not.toBeNull();
		expect(task?.outcome).toBe("ran");

		const contact = await db.contact.findUnique({ where: { id: contactId } });
		expect(contact?.enrichmentStatus).toBe(EnrichmentStatus.COMPLETE);
		expect(contact?.enrichedAt).not.toBeNull();
	});

	it("marks the record skipped when the turn is stopped", async () => {
		const { contactId, taskId } = await running();

		expect(
			await closeTask(taskToken(taskId), "stopped", EnrichmentStatus.SKIPPED),
		).toBe(true);

		const contact = await db.contact.findUnique({ where: { id: contactId } });
		expect(contact?.enrichmentStatus).toBe(EnrichmentStatus.SKIPPED);
	});

	it("claims a task token it has already closed", async () => {
		const { taskId } = await running();

		await closeTask(taskToken(taskId), "ran");
		expect(await closeTask(taskToken(taskId), "ran again")).toBe(true);

		const task = await db.agentTask.findUnique({ where: { id: taskId } });
		expect(task?.outcome).toBe("ran");
	});

	it("leaves a token that names no task alone", async () => {
		expect(await closeTask("crm:adhoc:1234", "ran")).toBe(false);
		expect(await closeTask(undefined, "ran")).toBe(false);
	});
});

describe("failTask", () => {
	it("marks the record failed and releases the lease for a short backoff", async () => {
		const { contactId, taskId } = await running();
		await db.agentTask.update({
			where: { id: taskId },
			data: { leasedUntil: new Date(Date.now() + DISPATCH.research.leaseMs) },
		});
		const before = Date.now();

		expect(
			await failTask(taskToken(taskId), "the turn failed", "ses_current", 1),
		).toBe(true);

		const task = await db.agentTask.findUniqueOrThrow({
			where: { id: taskId },
		});
		expect(task.finishedAt).toBeNull();
		expect(task.leasedUntil).toBeNull();
		const delay = task.dueAt.getTime() - before;
		expect(delay).toBeGreaterThanOrEqual(DISPATCH.research.retry.backoffMs[0]);
		expect(delay).toBeLessThan(DISPATCH.research.retry.backoffMs[1]);

		const contact = await db.contact.findUniqueOrThrow({
			where: { id: contactId },
		});
		expect(contact.enrichmentStatus).toBe(EnrichmentStatus.FAILED);
		expect(contact.enrichmentError).toBe("the turn failed");
	});

	it("leaves a closed task closed", async () => {
		const { taskId } = await running();
		await closeTask(taskToken(taskId), "ran");

		expect(
			await failTask(taskToken(taskId), "late failure", "ses_current", 1),
		).toBe(true);

		const task = await db.agentTask.findUniqueOrThrow({
			where: { id: taskId },
		});
		expect(task.finishedAt).not.toBeNull();
		expect(task.outcome).toBe("ran");
	});

	it("leaves a token that names no task alone", async () => {
		expect(await failTask("crm:adhoc:1234", "failed", "ses_current", 1)).toBe(
			false,
		);
		expect(await failTask(undefined, "failed", "ses_current", 1)).toBe(false);
	});
});
