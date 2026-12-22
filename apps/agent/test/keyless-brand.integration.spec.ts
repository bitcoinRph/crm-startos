import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
} from "bun:test";
import { db, EnrichmentStatus } from "@crm/db";
import { readContextDevKey, writeContextDevKey } from "@crm/db/settings";
import { runBrand } from "../agent/lib/brand";
import { settle } from "../agent/lib/enrichment";

const created: string[] = [];
const tasks: string[] = [];
let savedProvider: string | undefined;

beforeEach(() => {
	savedProvider = process.env.CRM_BRAND_PROVIDER;
	delete process.env.CRM_BRAND_PROVIDER;
});

afterEach(async () => {
	if (savedProvider === undefined) delete process.env.CRM_BRAND_PROVIDER;
	else process.env.CRM_BRAND_PROVIDER = savedProvider;
	if (tasks.length > 0) {
		await db.agentTask.deleteMany({ where: { id: { in: tasks.splice(0) } } });
	}
	if (created.length === 0) return;
	await db.company.deleteMany({ where: { id: { in: created.splice(0) } } });
});

async function company(status: EnrichmentStatus) {
	const row = await db.company.create({
		data: {
			name: "Keyless Probe",
			domain: `keyless-${created.length}-${status}.test`.toLowerCase(),
			enrichmentStatus: status,
		},
		select: { id: true },
	});

	created.push(row.id);
	return row.id;
}

const subjectOf = (companyId: string) => ({
	id: `keyless-${companyId}`,
	kind: "brand",
	contactId: null,
	companyId,
	dealId: null,
});

async function retiredSubjectOf(companyId: string) {
	await db.$executeRaw`
		UPDATE "company"
		SET "updatedAt" = NOW() - INTERVAL '1 second'
		WHERE id = ${companyId}
	`;

	const row = await db.agentTask.create({
		data: {
			companyId,
			kind: "brand",
			reason: "keyless",
			attempts: 3,
			dueAt: new Date(),
			finishedAt: new Date(),
		},
		select: { id: true },
	});

	tasks.push(row.id);
	return { ...subjectOf(companyId), id: row.id };
}

const statusOf = async (id: string) =>
	(
		await db.company.findUnique({
			where: { id },
			select: { enrichmentStatus: true },
		})
	)?.enrichmentStatus;

describe("a brand task with no key", () => {
	it("leaves the company where the sweep will find it again", async () => {
		const id = await company(EnrichmentStatus.PENDING);

		await settle(
			subjectOf(id),
			EnrichmentStatus.SKIPPED,
			"Context.dev is not configured, so there is nowhere to look.",
		);

		expect(await statusOf(id)).toBe(EnrichmentStatus.PENDING);
	});

	it("does not strand a company that had already failed", async () => {
		const id = await company(EnrichmentStatus.FAILED);

		await settle(subjectOf(id), EnrichmentStatus.SKIPPED, "no key");

		expect(await statusOf(id)).toBe(EnrichmentStatus.FAILED);
	});

	it("still settles a lookup that genuinely ran", async () => {
		const id = await company(EnrichmentStatus.RUNNING);

		await settle(subjectOf(id), EnrichmentStatus.SKIPPED, "No brand.");

		expect(await statusOf(id)).toBe(EnrichmentStatus.SKIPPED);
	});

	it("records a failure on a company that never started", async () => {
		const id = await company(EnrichmentStatus.PENDING);

		await settle(
			await retiredSubjectOf(id),
			EnrichmentStatus.FAILED,
			"Research was attempted several times and never completed.",
		);

		expect(await statusOf(id)).toBe(EnrichmentStatus.FAILED);
	});

	it("does not revive a company that already completed", async () => {
		const id = await company(EnrichmentStatus.COMPLETE);

		await settle(
			await retiredSubjectOf(id),
			EnrichmentStatus.FAILED,
			"too late",
		);

		expect(await statusOf(id)).toBe(EnrichmentStatus.COMPLETE);
	});
});

async function domainlessCompany(status: EnrichmentStatus) {
	const row = await db.company.create({
		data: {
			name: `Keyless Probe ${created.length}`,
			enrichmentStatus: status,
		},
		select: { id: true },
	});

	created.push(row.id);
	return row.id;
}

describe("a brand task on a company with no domain", () => {
	let key: string | null;

	beforeAll(async () => {
		key = await readContextDevKey(db);
	});

	afterAll(async () => {
		await writeContextDevKey(db, key ?? "");
	});

	it("marks the company skipped, because no sweep will find it again", async () => {
		await writeContextDevKey(db, "ctx-test-key");
		const id = await domainlessCompany(EnrichmentStatus.PENDING);

		const result = await runBrand({ companyId: id });

		expect(result.enriched).toBe(false);
		expect(await statusOf(id)).toBe(EnrichmentStatus.SKIPPED);
	});

	it("still leaves a keyless install's company pending for the sweep", async () => {
		await writeContextDevKey(db, "");
		const id = await domainlessCompany(EnrichmentStatus.PENDING);

		const result = await runBrand({ companyId: id });

		expect(result.enriched).toBe(false);
		expect(await statusOf(id)).toBe(EnrichmentStatus.PENDING);
	});
});
