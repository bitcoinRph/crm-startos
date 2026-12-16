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
const subdomain = `mail.${domain}`;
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
	await db.contact.deleteMany({
		where: { email: { endsWith: `${domain}` } },
	});
	await db.company.deleteMany({ where: { domain: { endsWith: domain } } });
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

	it("files mail from a subdomain under the parent company", async () => {
		await db.company.deleteMany({ where: { domain: { endsWith: domain } } });
		const parent = await db.company.create({
			data: { name: "Parent Co", domain, source: "MANUAL" },
			select: { id: true },
		});

		const result = await match.resolve(
			{
				participants: [{ email: `bob@${subdomain}`, name: "Bob Smith" }],
				allowCreate: true,
				source: "EMAIL",
				ownerId: userId,
			},
			context,
		);

		expect(result.companyId).toBe(parent.id);
		const contact = await db.contact.findFirst({
			where: { email: `bob@${subdomain}`, archivedAt: null },
			select: { id: true, companyId: true },
		});
		expect(result.contactId).toBe(contact?.id ?? "missing");
		expect(contact?.companyId).toBe(parent.id);

		const companies = await db.company.findMany({
			where: { domain: { endsWith: domain } },
			select: { id: true, source: true },
		});
		expect(companies).toEqual([{ id: parent.id, source: "MANUAL" }]);
	});

	it("links a subdomain address to the parent company directly", async () => {
		await db.company.deleteMany({ where: { domain: { endsWith: domain } } });
		const parent = await db.company.create({
			data: { name: "Parent Co", domain },
			select: { id: true },
		});

		const companyId = await new CompanyDirectoryService(agent).companyForEmail(
			`carol@${subdomain}`,
		);

		expect(companyId).toBe(parent.id);
		expect(
			await db.company.count({ where: { domain: { endsWith: domain } } }),
		).toBe(1);
	});

	it("does not link a subdomain to an archived parent", async () => {
		await db.company.deleteMany({ where: { domain: { endsWith: domain } } });
		await db.company.create({
			data: { name: "Old Parent", domain, archivedAt: new Date() },
		});

		const companyId = await new CompanyDirectoryService(agent).companyForEmail(
			`dan@${subdomain}`,
		);

		const created = await db.company.findFirst({
			where: { id: companyId ?? "missing" },
			select: { domain: true },
		});
		expect(created?.domain).toBe(subdomain);
	});
});
