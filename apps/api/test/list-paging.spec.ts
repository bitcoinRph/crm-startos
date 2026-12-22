import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { db } from "@crm/db";
import { AgentQueueService } from "../src/agent/agent-queue.service";
import type { AgentTriggerService } from "../src/agent/agent-trigger.service";
import { CompanyDirectoryService } from "../src/companies/company-directory.service";
import { contactListInput } from "../src/contacts/contacts.contracts";
import { ContactsService } from "../src/contacts/contacts.service";
import { ActivityStampService } from "../src/crm/activity-stamp.service";
import { ConversionService } from "../src/currency/conversion.service";
import { dealListInput } from "../src/deals/deals.contracts";
import { DealsService } from "../src/deals/deals.service";
import { FieldsService } from "../src/fields/fields.service";
import { withDiscardedCrmEvents } from "./agent-trigger.stub";

const suffix = process.env.TEST_RUN_ID ?? "list-paging-spec";
const domain = `paging-${suffix}.test`;
const ownerId = `paging-owner-${suffix}`;
const ROWS = 60;
const PAGE_SIZE = 10;

const agent = {
	contactCreated: async () => true,
	companyCreated: async () => undefined,
	companyRequested: async () => true,
	withCrmEvents: withDiscardedCrmEvents,
} as unknown as AgentTriggerService;

const stamp = new ActivityStampService(db);
const fields = new FieldsService(db, agent);
const contacts = new ContactsService(
	db,
	new CompanyDirectoryService(agent),
	agent,
	new AgentQueueService(db),
	stamp,
	fields,
);
const deals = new DealsService(
	db,
	agent,
	stamp,
	new ConversionService(db),
	fields,
);

let companyId: string;

async function clean() {
	await db.deal.deleteMany({ where: { company: { domain } } });
	await db.contact.deleteMany({
		where: { email: { endsWith: `@${domain}` } },
	});
	await db.company.deleteMany({ where: { domain } });
	await db.user.deleteMany({ where: { id: ownerId } });
}

beforeAll(async () => {
	await clean();
	await db.user.create({
		data: { id: ownerId, name: "Paging Rep", email: `rep@${domain}` },
	});
	const company = await db.company.create({
		data: { name: `Paging Co ${suffix}`, domain },
		select: { id: true },
	});
	companyId = company.id;

	const createdAt = new Date("2026-01-01T00:00:00Z");
	await db.deal.createMany({
		data: Array.from({ length: ROWS }, (_, index) => ({
			name: `Paging deal ${index}`,
			companyId,
			ownerId,
			expectedCloseDate: new Date("2026-06-30T00:00:00Z"),
			createdAt,
		})),
	});
	await db.contact.createMany({
		data: Array.from({ length: ROWS }, (_, index) => ({
			firstName: "Sam",
			lastName: "Lee",
			email: `sam${index}@${domain}`,
			companyId,
			createdAt,
		})),
	});
});

afterAll(clean);

describe("paging through tied sort keys", () => {
	for (const sort of ["expectedCloseDate", "createdAt", "stage"]) {
		it(`shows every deal once when sorted by ${sort}`, async () => {
			const seen: string[] = [];
			for (let page = 1; page <= ROWS / PAGE_SIZE; page++) {
				const result = await deals.list(
					dealListInput.parse({
						sort,
						page,
						pageSize: PAGE_SIZE,
						owner: [ownerId],
					}),
				);
				seen.push(...result.rows.map((row) => row.id));
			}
			expect(seen).toHaveLength(ROWS);
			expect(new Set(seen).size).toBe(ROWS);
		});
	}

	for (const sort of ["name", "createdAt", ""]) {
		it(`shows every contact once when sorted by "${sort}"`, async () => {
			const seen: string[] = [];
			for (let page = 1; page <= ROWS / PAGE_SIZE; page++) {
				const result = await contacts.list(
					contactListInput.parse({
						sort,
						page,
						pageSize: PAGE_SIZE,
						company: [companyId],
					}),
				);
				seen.push(...result.rows.map((row) => row.id));
			}
			expect(seen).toHaveLength(ROWS);
			expect(new Set(seen).size).toBe(ROWS);
		});
	}
});
