import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { db } from "@crm/db";
import { ConflictException } from "@nestjs/common";
import { AgentQueueService } from "../src/agent/agent-queue.service";
import type { AgentTriggerService } from "../src/agent/agent-trigger.service";
import { CompaniesService } from "../src/companies/companies.service";
import { CompanyDirectoryService } from "../src/companies/company-directory.service";
import type { FaviconService } from "../src/companies/favicon.service";
import { ContactsService } from "../src/contacts/contacts.service";
import { ActivityStampService } from "../src/crm/activity-stamp.service";
import { ConversionService } from "../src/currency/conversion.service";
import { FieldsService } from "../src/fields/fields.service";
import { withDiscardedCrmEvents } from "./agent-trigger.stub";

const suffix = process.env.TEST_RUN_ID ?? "record-create-conflict-spec";
const domain = `race-${suffix}.test`;
const email = `ada@${domain}`;
const rounds = 5;
const parallel = 4;

const agent = {
	contactCreated: async () => true,
	companyCreated: async () => undefined,
	withCrmEvents: withDiscardedCrmEvents,
	companyRequested: async () => true,
} as unknown as AgentTriggerService;

const stamp = new ActivityStampService(db);
const fields = new FieldsService(db, agent);
const queue = new AgentQueueService(db);
const contacts = new ContactsService(
	db,
	new CompanyDirectoryService(agent),
	agent,
	queue,
	stamp,
	fields,
);
const companies = new CompaniesService(
	db,
	agent,
	queue,
	{ backfill: async () => undefined } as unknown as FaviconService,
	stamp,
	new ConversionService(db),
	fields,
);

async function clean() {
	await db.contact.deleteMany({ where: { email } });
	await db.company.deleteMany({ where: { domain } });
}

beforeEach(clean);
afterAll(clean);

function rejections(results: PromiseSettledResult<unknown>[]) {
	return results.flatMap((result) =>
		result.status === "rejected" ? [result.reason] : [],
	);
}

describe("parallel creates of one record", () => {
	it("answers every duplicate contact with a conflict", async () => {
		for (let round = 0; round < rounds; round++) {
			await clean();
			const results = await Promise.allSettled(
				Array.from({ length: parallel }, () =>
					contacts.create({ firstName: "Ada", lastName: "Lovelace", email }),
				),
			);

			const failed = rejections(results);
			expect(failed).toHaveLength(parallel - 1);
			for (const error of failed) {
				expect(error).toBeInstanceOf(ConflictException);
				expect(error.message).toBe(`Ada Lovelace already uses ${email}.`);
			}
			expect(await db.contact.count({ where: { email } })).toBe(1);
		}
	});

	it("answers every duplicate company with a conflict", async () => {
		for (let round = 0; round < rounds; round++) {
			await clean();
			const results = await Promise.allSettled(
				Array.from({ length: parallel }, () =>
					companies.create({ name: "Race Co", domain }),
				),
			);

			const failed = rejections(results);
			expect(failed).toHaveLength(parallel - 1);
			for (const error of failed) {
				expect(error).toBeInstanceOf(ConflictException);
				expect(error.message).toBe(
					`Race Co already uses the domain ${domain}.`,
				);
			}
			expect(await db.company.count({ where: { domain } })).toBe(1);
		}
	});
});
