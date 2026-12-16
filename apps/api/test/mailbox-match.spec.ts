import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { db } from "@crm/db";
import type { AgentTriggerService } from "../src/agent/agent-trigger.service";
import { CompanyDirectoryService } from "../src/companies/company-directory.service";
import { ActivityStampService } from "../src/crm/activity-stamp.service";
import { EnrichmentLogService } from "../src/crm/enrichment-log.service";
import { MailboxMatchService } from "../src/mailbox/mailbox-match.service";
import { withDiscardedCrmEvents } from "./agent-trigger.stub";

const suffix = process.env.TEST_RUN_ID ?? "mailbox-match-spec";
const domain = `match-${suffix}.test`;
const archivedPerson = `gone@${domain}`;
const userId = `user-${suffix}`;

const agent = {
	contactCreated: async () => true,
	companyCreated: async () => undefined,
	withCrmEvents: withDiscardedCrmEvents,
	companyRequested: async () => true,
} as unknown as AgentTriggerService;

const match = new MailboxMatchService(
	db,
	new CompanyDirectoryService(agent),
	agent,
	new EnrichmentLogService(db, new ActivityStampService(db)),
);

const context = {
	ourAddresses: new Set<string>(),
	ourDomains: new Set<string>(),
	suppressedDomains: new Set<string>(),
	suppressedEmails: new Set<string>(),
};

async function clean() {
	await db.contact.deleteMany({ where: { email: { endsWith: `@${domain}` } } });
	await db.company.deleteMany({ where: { domain } });
	await db.user.deleteMany({ where: { id: userId } });
}

beforeAll(async () => {
	await clean();
	await db.user.create({
		data: {
			id: userId,
			name: "Match Rep",
			email: `rep-${suffix}@example.test`,
		},
	});
});

afterAll(clean);

describe("matching mail to records", () => {
	it("never matches an archived contact", async () => {
		await db.contact.create({
			data: {
				firstName: "Gone",
				email: archivedPerson,
				archivedAt: new Date(),
			},
		});

		const result = await match.resolve(
			{
				participants: [{ email: archivedPerson, name: null }],
				allowCreate: false,
				source: "EMAIL",
				ownerId: userId,
			},
			context,
		);

		expect(result.contactId).toBeNull();
	});

	it("picks the active company when an archived one shares the domain", async () => {
		const archived = await db.company.create({
			data: { name: "Old Co", domain, archivedAt: new Date() },
			select: { id: true },
		});
		const active = await db.company.create({
			data: { name: "Live Co", domain },
			select: { id: true },
		});

		const result = await match.resolve(
			{
				participants: [{ email: `new@${domain}`, name: null }],
				allowCreate: false,
				source: "EMAIL",
				ownerId: userId,
			},
			context,
		);

		expect(result.companyId).toBe(active.id);
		expect(result.companyId).not.toBe(archived.id);
	});
});
