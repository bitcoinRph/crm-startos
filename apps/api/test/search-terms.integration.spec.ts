import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { db } from "@crm/db";
import { AgentQueueService } from "../src/agent/agent-queue.service";
import type { AgentTriggerService } from "../src/agent/agent-trigger.service";
import { companyListInput } from "../src/companies/companies.contracts";
import { CompaniesService } from "../src/companies/companies.service";
import { CompanyDirectoryService } from "../src/companies/company-directory.service";
import type { FaviconService } from "../src/companies/favicon.service";
import { contactListInput } from "../src/contacts/contacts.contracts";
import { ContactsService } from "../src/contacts/contacts.service";
import { ActivityStampService } from "../src/crm/activity-stamp.service";
import { ConversionService } from "../src/currency/conversion.service";
import { dealListInput } from "../src/deals/deals.contracts";
import { DealsService } from "../src/deals/deals.service";
import { FieldsService } from "../src/fields/fields.service";
import { SearchService } from "../src/search/search.service";
import { matchRank } from "../src/search/search-terms";
import { withDiscardedCrmEvents } from "./agent-trigger.stub";

const suffix = process.env.TEST_RUN_ID ?? "search-terms";
const domain = `zq${suffix}.test`;
const ownerId = `owner-${suffix}`;
const marker = `Zq${suffix.replace(/[^a-z0-9]/gi, "")}`;

const agent = {
	contactCreated: async () => true,
	companyCreated: async () => undefined,
	companyRequested: async () => true,
	withCrmEvents: withDiscardedCrmEvents,
} as unknown as AgentTriggerService;

const stamp = new ActivityStampService(db);
const queue = new AgentQueueService(db);
const conversion = new ConversionService(db);
const fields = new FieldsService(db, agent);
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
	conversion,
	fields,
);
const deals = new DealsService(db, agent, stamp, conversion, fields);
const search = new SearchService(db);

async function clean() {
	const owned = await db.company.findMany({
		where: { domain: { endsWith: domain } },
		select: { id: true },
	});
	const companyIds = owned.map((row) => row.id);
	await db.deal.deleteMany({ where: { companyId: { in: companyIds } } });
	await db.contact.deleteMany({ where: { email: { endsWith: `@${domain}` } } });
	await db.company.deleteMany({ where: { id: { in: companyIds } } });
	await db.user.deleteMany({ where: { id: ownerId } });
}

const labels = async (q: string) =>
	(await search.quick(q)).hits.map((hit) => `${hit.kind}:${hit.label}`);

beforeAll(async () => {
	await clean();
	await db.user.create({
		data: { id: ownerId, name: "Search Owner", email: `owner@${domain}` },
	});
	const acme = await db.company.create({
		data: { name: `${marker} Acme, Inc.`, domain: `acme.${domain}` },
	});
	await db.company.create({
		data: { name: `${marker} Globex`, domain: `globex.${domain}` },
	});
	for (let n = 1; n <= 6; n++) {
		await db.company.create({
			data: { name: `A ${marker}Stripe Fan ${n}`, domain: `fan${n}.${domain}` },
		});
	}
	await db.company.create({
		data: { name: `${marker}Stripe`, domain: `stripe.${domain}` },
	});
	await db.contact.createMany({
		data: [
			{
				firstName: "Jane",
				lastName: `${marker}Doe`,
				email: `jane.doe@${domain}`,
				companyId: acme.id,
			},
			{
				firstName: "Janet",
				lastName: `${marker}Roe`,
				email: `janet@${domain}`,
			},
		],
	});
	await db.deal.create({
		data: {
			name: `${marker} Renewal 2027`,
			companyId: acme.id,
			ownerId,
		},
	});
	const creme = await db.company.create({
		data: { name: `${marker} Crème Brûlée`, domain: `creme.${domain}` },
	});
	await db.contact.createMany({
		data: [
			{
				firstName: "José",
				lastName: `${marker}Müller`,
				email: `accented@${domain}`,
			},
			{
				firstName: "Jose",
				lastName: `${marker}Muller`,
				email: `plain@${domain}`,
			},
			{
				firstName: "Łukasz",
				lastName: `${marker}Wójcik`,
				email: `lukasz@${domain}`,
				companyId: creme.id,
			},
		],
	});
	await db.deal.create({
		data: { name: `${marker} Façade`, companyId: creme.id, ownerId },
	});
});

afterAll(clean);

describe("quick search", () => {
	it("finds a person by first and last name together, in either order", async () => {
		expect(await labels(`jane ${marker}doe`)).toEqual([
			`contact:Jane ${marker}Doe`,
		]);
		expect(await labels(`${marker}doe jane`)).toEqual([
			`contact:Jane ${marker}Doe`,
		]);
		expect(await labels(`${marker}Doe, Jane`)).toEqual([
			`contact:Jane ${marker}Doe`,
		]);
	});

	it("finds a company whatever the punctuation in its name", async () => {
		const hits = await labels(`${marker} acme inc`);
		expect(hits.filter((hit) => hit.startsWith("company:"))).toEqual([
			`company:${marker} Acme, Inc.`,
		]);
	});

	it("finds a deal by its name and its company together", async () => {
		expect(await labels(`${marker} renewal acme`)).toEqual([
			`deal:${marker} Renewal 2027`,
		]);
	});

	it("treats % and _ as letters, not as wildcards", async () => {
		expect(await labels("%%")).toEqual([]);
		expect(await labels("__")).toEqual([]);
		expect(await labels(`${marker}%`)).toEqual([]);
	});

	it("puts an exact name ahead of longer names that contain it", async () => {
		const hits = await labels(`${marker}stripe`);
		expect(hits[0]).toBe(`company:${marker}Stripe`);
		expect(hits.filter((hit) => hit.startsWith("company:"))).toHaveLength(5);
	});
});

describe("list search", () => {
	it("filters contacts by a full name", async () => {
		const result = await contacts.list(
			contactListInput.parse({ q: `Jane ${marker}Doe` }),
		);
		expect(result.rows.map((row) => row.email)).toEqual([`jane.doe@${domain}`]);
		expect(result.total).toBe(1);
	});

	it("filters companies by words in any order", async () => {
		const result = await companies.list(
			companyListInput.parse({ q: `inc ${marker} acme` }),
		);
		expect(result.rows.map((row) => row.name)).toEqual([
			`${marker} Acme, Inc.`,
		]);
	});

	it("filters deals by deal and company words together", async () => {
		const result = await deals.list(
			dealListInput.parse({ q: `${marker} renewal acme` }),
		);
		expect(result.rows.map((row) => row.name)).toEqual([
			`${marker} Renewal 2027`,
		]);
	});

	it("does not treat % as a wildcard in a list", async () => {
		const result = await contacts.list(contactListInput.parse({ q: "%" }));
		expect(result.total).toBe(0);
	});
});

describe("accents", () => {
	const both = [`contact:Jose ${marker}Muller`, `contact:José ${marker}Müller`];

	it("quick search finds accented names from plain letters", async () => {
		expect((await labels(`jose ${marker}muller`)).sort()).toEqual(both);
	});

	it("quick search finds plain names from accented letters", async () => {
		expect((await labels(`JOSÉ ${marker}MÜLLER`)).sort()).toEqual(both);
	});

	it("quick search folds letters that do not decompose", async () => {
		expect(await labels(`lukasz ${marker}wojcik`)).toEqual([
			`contact:Łukasz ${marker}Wójcik`,
		]);
	});

	it("quick search finds companies and deals without their accents", async () => {
		expect(await labels(`${marker} creme brulee`)).toEqual([
			`company:${marker} Crème Brûlée`,
			`deal:${marker} Façade`,
		]);
		expect(await labels(`${marker} facade creme`)).toEqual([
			`deal:${marker} Façade`,
		]);
	});

	it("the contacts list ignores accents in both directions", async () => {
		const plain = await contacts.list(
			contactListInput.parse({ q: `Jose ${marker}Muller` }),
		);
		expect(plain.rows.map((row) => row.email).sort()).toEqual([
			`accented@${domain}`,
			`plain@${domain}`,
		]);
		expect(plain.total).toBe(2);

		const accented = await contacts.list(
			contactListInput.parse({ q: `José ${marker}Müller` }),
		);
		expect(accented.rows.map((row) => row.email).sort()).toEqual([
			`accented@${domain}`,
			`plain@${domain}`,
		]);
	});

	it("the contacts list matches a company name without its accents", async () => {
		const result = await contacts.list(
			contactListInput.parse({ q: `${marker} creme lukasz` }),
		);
		expect(result.rows.map((row) => row.email)).toEqual([`lukasz@${domain}`]);
	});

	it("the companies and deals lists ignore accents", async () => {
		const companyResult = await companies.list(
			companyListInput.parse({ q: `${marker} brulee` }),
		);
		expect(companyResult.rows.map((row) => row.name)).toEqual([
			`${marker} Crème Brûlée`,
		]);
		const dealResult = await deals.list(
			dealListInput.parse({ q: `${marker} facade` }),
		);
		expect(dealResult.rows.map((row) => row.name)).toEqual([
			`${marker} Façade`,
		]);
	});

	it("ranks an accented name as an exact match for plain letters", () => {
		expect(matchRank("José Müller", "jose muller")).toBe(0);
		expect(matchRank("Jose Muller", "JOSÉ MÜLLER")).toBe(0);
	});
});
