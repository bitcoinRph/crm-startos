import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	mock,
	spyOn,
} from "bun:test";
import { db, EnrichmentStatus, type Prisma } from "@crm/db";
import { readContextDevKey, writeContextDevKey } from "@crm/db/settings";
import { runBrand } from "../agent/lib/brand";
import type { BrandSource } from "../agent/lib/brand-source";
import type { LookupResult } from "../agent/lib/context-dev";

const ENV_KEYS = [
	"CRM_MEDIA_DIR",
	"BLOB_READ_WRITE_TOKEN",
	"CRM_BRAND_PROVIDER",
] as const;
const saved: Record<string, string | undefined> = {};
const created: string[] = [];
const found: LookupResult = {
	outcome: "found",
	brand: { title: "Source Probe", description: "Synthetic description" },
	raw: { brand: { title: "Source Probe" }, fixture: true },
};
let network: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;

function fakeSource(result: LookupResult = found): BrandSource {
	return {
		ready: async () => ({ ok: true }),
		lookup: async () => result,
	};
}

async function company(data: Partial<Prisma.CompanyCreateInput> = {}) {
	const row = await db.company.create({
		data: {
			name: "source-probe.test",
			domain: "source-probe.test",
			...data,
		},
	});
	created.push(row.id);
	return row;
}

beforeEach(() => {
	for (const key of ENV_KEYS) {
		saved[key] = process.env[key];
		delete process.env[key];
	}
	network = spyOn(globalThis, "fetch").mockImplementation(async () => {
		throw new Error("NETWORK_FORBIDDEN");
	});
});

afterEach(async () => {
	for (const key of ENV_KEYS) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
	network.mockRestore();
	await db.company.deleteMany({ where: { id: { in: created.splice(0) } } });
});

describe("brand enrichment through a source", () => {
	it("fills blank fields and stores the source payload", async () => {
		const row = await company();
		const result = await runBrand({ companyId: row.id, source: fakeSource() });

		expect(result).toEqual({
			enriched: true,
			filled: ["name", "description"],
			mirrored: [],
		});
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			name: "Source Probe",
			description: "Synthetic description",
			enrichmentStatus: EnrichmentStatus.COMPLETE,
			enrichmentError: null,
			enrichedAt: expect.any(Date),
		});
		expect(
			await db.companyEnrichment.findUnique({ where: { companyId: row.id } }),
		).toMatchObject({
			raw: { brand: { title: "Source Probe" }, fixture: true },
			fetchedAt: expect.any(Date),
		});
		expect(network).not.toHaveBeenCalled();
	});

	it("keeps existing values and fills only the remaining blanks", async () => {
		const row = await company({
			name: "Human name",
			description: "Human description",
			phone: "Human phone",
		});
		const result = await runBrand({
			companyId: row.id,
			source: fakeSource({
				outcome: "found",
				brand: {
					title: "Vendor name",
					description: "Vendor description",
					phone: "Vendor phone",
					address: { city: "Omaha" },
				},
				raw: { fixture: "conflicts" },
			}),
		});

		expect(result.filled).toEqual(["city"]);
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			name: "Human name",
			description: "Human description",
			phone: "Human phone",
			city: "Omaha",
		});
	});

	it("keeps edits made while the lookup is in flight", async () => {
		const row = await company();
		const source: BrandSource = {
			...fakeSource(),
			async lookup() {
				await db.company.update({
					where: { id: row.id },
					data: { name: "Edited name", description: "Edited description" },
				});
				return found;
			},
		};

		expect(await runBrand({ companyId: row.id, source })).toEqual({
			enriched: true,
			filled: [],
			mirrored: [],
		});
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			name: "Edited name",
			description: "Edited description",
			enrichmentStatus: EnrichmentStatus.COMPLETE,
		});
		expect(
			await db.companyEnrichment.count({ where: { companyId: row.id } }),
		).toBe(1);
	});

	it("preserves replacement of the agent-owned icon", async () => {
		const row = await company({ iconUrl: "https://images.test/old.png" });
		const result = await runBrand({
			companyId: row.id,
			source: fakeSource({
				outcome: "found",
				brand: {
					logos: [{ type: "icon", url: "https://images.test/new.png" }],
				},
				raw: { fixture: "icon" },
			}),
		});

		expect(result.filled).toEqual(["iconUrl"]);
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			iconUrl: "https://images.test/new.png",
		});
		expect(network).not.toHaveBeenCalled();
	});

	it.each([
		{ outcome: "skipped", reason: "No brand matched." },
		{ outcome: "failed", reason: "Try again.", retryable: true },
		{ outcome: "failed", reason: "Final failure.", retryable: false },
	] satisfies LookupResult[])("settles $outcome: $reason", async (outcome) => {
		const row = await company();
		const result = await runBrand({
			companyId: row.id,
			source: fakeSource(outcome),
		});

		expect(result).toEqual({
			enriched: false,
			reason: outcome.reason,
			...(outcome.outcome === "failed" && { retryable: outcome.retryable }),
		});
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			enrichmentStatus:
				outcome.outcome === "skipped"
					? EnrichmentStatus.SKIPPED
					: EnrichmentStatus.FAILED,
			enrichmentError: outcome.reason,
			enrichedAt: null,
			description: null,
		});
		expect(
			await db.companyEnrichment.count({ where: { companyId: row.id } }),
		).toBe(0);
		expect(network).not.toHaveBeenCalled();
	});

	it.each([EnrichmentStatus.PENDING, EnrichmentStatus.FAILED])(
		"leaves an unavailable source's %s company eligible for a later sweep",
		async (status) => {
			const row = await company({ enrichmentStatus: status });
			const lookup = mock(fakeSource().lookup);
			const spend = mock(() => ({ ok: true }));
			const source: BrandSource = {
				ready: async () => ({ ok: false, reason: "Source unavailable." }),
				lookup,
			};

			expect(await runBrand({ companyId: row.id, source, spend })).toEqual({
				enriched: false,
				reason: "Source unavailable.",
			});
			expect(
				await db.company.findUnique({ where: { id: row.id } }),
			).toMatchObject({
				enrichmentStatus: status,
			});
			expect(lookup).not.toHaveBeenCalled();
			expect(spend).not.toHaveBeenCalled();
		},
	);

	it("skips a domainless company before charging or looking up", async () => {
		const row = await company({ domain: null });
		const lookup = mock(fakeSource().lookup);
		const spend = mock(() => ({ ok: true }));

		expect(
			await runBrand({
				companyId: row.id,
				source: { ...fakeSource(), lookup },
				spend,
			}),
		).toEqual({ enriched: false, reason: "No domain on this company." });
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			enrichmentStatus: EnrichmentStatus.SKIPPED,
			enrichmentError: "No domain to look up.",
		});
		expect(lookup).not.toHaveBeenCalled();
		expect(spend).not.toHaveBeenCalled();
	});

	it("leaves a company pending when the budget refuses the lookup", async () => {
		const row = await company();
		const lookup = mock(fakeSource().lookup);
		const spend = mock(() => ({ ok: false, reason: "Budget exhausted." }));

		expect(
			await runBrand({
				companyId: row.id,
				source: { ...fakeSource(), lookup },
				spend,
			}),
		).toEqual({ enriched: false, reason: "Budget exhausted." });
		expect(spend).toHaveBeenCalledWith(2);
		expect(lookup).not.toHaveBeenCalled();
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			enrichmentStatus: EnrichmentStatus.PENDING,
		});
	});

	it("updates the single payload row on a later lookup without overwriting fields", async () => {
		const row = await company();
		await runBrand({ companyId: row.id, source: fakeSource() });
		await db.companyEnrichment.update({
			where: { companyId: row.id },
			data: { fetchedAt: new Date("2020-01-01T00:00:00Z") },
		});

		const result = await runBrand({
			companyId: row.id,
			fresh: true,
			source: fakeSource({
				outcome: "found",
				brand: { title: "New title", description: "New description" },
				raw: { fixture: "second payload" },
			}),
		});

		expect(result.filled).toEqual([]);
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			name: "Source Probe",
			description: "Synthetic description",
		});
		const payloads = await db.companyEnrichment.findMany({
			where: { companyId: row.id },
		});
		expect(payloads).toHaveLength(1);
		expect(payloads[0]?.raw).toEqual({ fixture: "second payload" });
		expect(payloads[0]?.fetchedAt.getTime()).toBeGreaterThan(
			Date.parse("2020-01-01T00:00:00Z"),
		);
	});
});

describe("the default Context.dev source with mocked transport", () => {
	let key: string | null;

	beforeAll(async () => {
		key = await readContextDevKey(db);
	});

	afterAll(async () => {
		await writeContextDevKey(db, key ?? "");
	});

	it.each([{ fresh: false }, { fresh: true }])(
		"preserves the request and two-unit charge with fresh=$fresh",
		async ({ fresh }) => {
			await writeContextDevKey(db, `synthetic-brand-source-${fresh}`);
			const row = await company();
			const response = {
				brand: { title: "Context fixture", description: "Transport fixture" },
				fixture: "context",
			};
			network.mockImplementation(async () => Response.json(response));
			const spend = mock(() => ({ ok: true }));

			const result = await runBrand({ companyId: row.id, fresh, spend });

			expect(result).toEqual({
				enriched: true,
				filled: ["name", "description"],
				mirrored: [],
			});
			expect(spend).toHaveBeenCalledTimes(1);
			expect(spend).toHaveBeenCalledWith(2);
			expect(network).toHaveBeenCalledTimes(1);
			const request = JSON.parse(String(network.mock.calls[0]?.[1]?.body));
			expect(request).toMatchObject({
				type: "by_domain",
				domain: "source-probe.test",
				timeoutMS: expect.any(Number),
			});
			if (fresh) expect(request.maxAgeMs).toBe(0);
			else expect(request).not.toHaveProperty("maxAgeMs");
			expect(
				await db.companyEnrichment.findUnique({ where: { companyId: row.id } }),
			).toMatchObject({ raw: response });
		},
	);
});
