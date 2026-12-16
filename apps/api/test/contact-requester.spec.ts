import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { db } from "@crm/db";
import { AgentQueueService } from "../src/agent/agent-queue.service";
import { AgentTriggerService } from "../src/agent/agent-trigger.service";
import { CompanyDirectoryService } from "../src/companies/company-directory.service";
import { ContactsService } from "../src/contacts/contacts.service";
import { ActivityStampService } from "../src/crm/activity-stamp.service";
import { FieldsService } from "../src/fields/fields.service";

const suffix = process.env.TEST_RUN_ID ?? "contact-requester-spec";
const userId = `requester-${suffix}`;
const email = `requester-${suffix}@example.test`;

const agent = new AgentTriggerService(db);
const contacts = new ContactsService(
	db,
	new CompanyDirectoryService(agent),
	agent,
	new AgentQueueService(db),
	new ActivityStampService(db),
	new FieldsService(db, agent),
);

let contactId: string;
let bridgeSecret: string | undefined;

async function clean() {
	if (contactId) await db.agentTask.deleteMany({ where: { contactId } });
	await db.contact.deleteMany({ where: { email } });
	await db.user.deleteMany({ where: { id: userId } });
}

beforeAll(async () => {
	bridgeSecret = process.env.AGENT_BRIDGE_SECRET;
	process.env.AGENT_BRIDGE_SECRET = "";
	await clean();
	await db.user.create({
		data: { id: userId, name: "Requester", email: `u-${email}` },
	});
	const contact = await db.contact.create({
		data: { firstName: "Asked", email },
		select: { id: true },
	});
	contactId = contact.id;
});

afterAll(async () => {
	await clean();
	if (bridgeSecret === undefined) delete process.env.AGENT_BRIDGE_SECRET;
	else process.env.AGENT_BRIDGE_SECRET = bridgeSecret;
});

async function openTask() {
	return db.agentTask.findFirstOrThrow({
		where: { contactId, kind: "identify", finishedAt: null },
		select: { id: true, requestedById: true },
	});
}

describe("who asked for the research", () => {
	it("records the user who asks for a fresh look", async () => {
		await contacts.enrich(contactId, userId);

		expect((await openTask()).requestedById).toBe(userId);
	});

	it("leaves an automatic task without a requester", async () => {
		await db.agentTask.deleteMany({ where: { contactId } });

		await agent.contactCreated(contactId, "Arrived through intake");

		expect((await openTask()).requestedById).toBeNull();
	});

	it("records the user on a bulk request", async () => {
		await db.agentTask.deleteMany({ where: { contactId } });

		await contacts.bulkEnrich([contactId], userId);

		expect((await openTask()).requestedById).toBe(userId);
	});
});
