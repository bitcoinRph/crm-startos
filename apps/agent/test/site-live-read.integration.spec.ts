import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	mock,
	spyOn,
} from "bun:test";
import { randomUUID } from "node:crypto";
import { db, EnrichmentStatus } from "@crm/db";
import { runBrand } from "../agent/lib/brand";
import { selectedBrandSource } from "../agent/lib/brand-source";
import { logCapabilities } from "../agent/lib/capabilities";
import { siteBrandSource } from "../agent/lib/site-brand-source";
import { SITE_LIVE_READ } from "../agent/lib/site-config";

const created: string[] = [];
const envKeys = [
	"NODE_ENV",
	"CRM_BRAND_PROVIDER",
	"CRM_SITE_LIVE_APPROVAL",
] as const;
const saved = new Map<string, string | undefined>();

beforeEach(() => {
	for (const key of envKeys) saved.set(key, process.env[key]);
	process.env.CRM_BRAND_PROVIDER = "SITE";
	process.env.NODE_ENV = "production";
	delete process.env.CRM_SITE_LIVE_APPROVAL;
});

afterEach(async () => {
	for (const key of envKeys) {
		const value = saved.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	await db.company.deleteMany({ where: { id: { in: created.splice(0) } } });
});

describe("default build live-read interlock through runBrand", () => {
	it.each([
		["crawl4ai", undefined],
		["crawl4ai", "signed-record-fixture"],
		["crawl4ai", "arbitrary-value-do-not-log"],
		["static", "signed-record-fixture"],
		["unknown", "signed-record-fixture"],
		["fake", "signed-record-fixture"],
	] as const)(
		"sends zero health, crawl, and site requests for %s with approval %s",
		async (readerKind, approval) => {
			if (approval !== undefined) process.env.CRM_SITE_LIVE_APPROVAL = approval;
			const requests = { probe: 0, health: 0, crawl: 0, site: 0 };
			const server = Bun.serve({
				hostname: "127.0.0.1",
				port: 0,
				fetch(request) {
					const path = new URL(request.url).pathname;
					if (path === "/probe") requests.probe++;
					else if (path === "/health") requests.health++;
					else if (path === "/crawl") requests.crawl++;
					else requests.site++;
					return Response.json({ version: "0.9.4" });
				},
			});
			try {
				expect((await fetch(new URL("/probe", server.url))).ok).toBe(true);
				const health = mock(async () => {
					await fetch(new URL("/health", server.url));
					return { version: "0.9.4" };
				});
				const read = mock(async () => {
					await fetch(new URL("/crawl", server.url));
					await fetch(new URL("/site", server.url));
					return { outcome: "refused" as const, reason: "fixture" };
				});
				const domain = `interlock-${randomUUID()}.test`;
				const row = await db.company.create({ data: { name: domain, domain } });
				created.push(row.id);
				const source = siteBrandSource({ id: readerKind, health, read });
				const spend = mock(() => ({ ok: true }));
				expect(await runBrand({ companyId: row.id, source, spend })).toEqual({
					enriched: false,
					reason: "Live site reads are not approved.",
				});
				expect(
					await source.lookup({ domain, companyId: row.id, fresh: true }),
				).toEqual({
					outcome: "skipped",
					reason: "Live site reads are not approved.",
				});
				expect(
					await db.company.findUniqueOrThrow({ where: { id: row.id } }),
				).toEqual(row);
				expect(row.enrichmentStatus).toBe(EnrichmentStatus.PENDING);
				expect(
					await db.companySiteRead.count({ where: { companyId: row.id } }),
				).toBe(0);
				expect(
					await db.companyEnrichment.count({ where: { companyId: row.id } }),
				).toBe(0);
				expect(health).not.toHaveBeenCalled();
				expect(read).not.toHaveBeenCalled();
				expect(spend).not.toHaveBeenCalled();
				expect(requests).toEqual({ probe: 1, health: 0, crawl: 0, site: 0 });
				expect(SITE_LIVE_READ.approvedReaders).toEqual([]);
				expect(Object.isFrozen(SITE_LIVE_READ.approvedReaders)).toBe(true);
			} finally {
				await server.stop(true);
			}
		},
	);

	it("keeps the public SITE selector unavailable with an owner approval value", async () => {
		process.env.CRM_SITE_LIVE_APPROVAL = "signed-record-fixture";
		const source = selectedBrandSource();
		expect(await source.ready()).toMatchObject({ ok: false });
		expect(
			await source.lookup({ domain: "interlock.test", fresh: true }),
		).toMatchObject({ outcome: "skipped" });
	});

	it("logs the missing source entry without a false guard blocker or approval value", async () => {
		const approval = "private-owner-record-do-not-log";
		process.env.CRM_SITE_LIVE_APPROVAL = approval;
		const lines: string[] = [];
		const log = spyOn(console, "error").mockImplementation((message) => {
			lines.push(String(message));
		});
		try {
			await logCapabilities();
		} finally {
			log.mockRestore();
		}
		const output = lines.join("\n");
		expect(output).toContain("approved_reader_entry_missing");
		expect(output).not.toContain("target_guard_unavailable");
		expect(output).not.toContain("target_guard_self_check_failed");
		expect(output).not.toContain(approval);
	});
});
