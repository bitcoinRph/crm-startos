import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	mock,
	spyOn,
} from "bun:test";
import { db, EnrichmentStatus } from "@crm/db";
import { readContextDevKey, writeContextDevKey } from "@crm/db/settings";
import { runBrand } from "../agent/lib/brand";
import { contextBrandSource } from "../agent/lib/brand-source";
import {
	CONTEXT_DEV,
	CONTEXT_DEV_PEOPLE,
	capabilities,
	logCapabilities,
} from "../agent/lib/capabilities";
import { composeClosing } from "../agent/lib/preamble";
import defaultBriefings from "./fixtures/capabilities-default.json";

const ENV_KEYS = [
	"CRM_BRAND_PROVIDER",
	"CRM_MEDIA_DIR",
	"BLOB_READ_WRITE_TOKEN",
	"PERPLEXITY_API_KEY",
] as const;
const saved: Record<string, string | undefined> = {};
const created: string[] = [];
let storedKey: string | null;
let network: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;

beforeEach(async () => {
	for (const key of ENV_KEYS) {
		saved[key] = process.env[key];
		delete process.env[key];
	}
	storedKey = await readContextDevKey(db);
	network = spyOn(globalThis, "fetch").mockImplementation(async () => {
		throw new Error("NETWORK_FORBIDDEN");
	});
});

afterEach(async () => {
	network.mockRestore();
	for (const key of ENV_KEYS) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
	await writeContextDevKey(db, storedKey ?? "");
	await db.company.deleteMany({ where: { id: { in: created.splice(0) } } });
});

async function company() {
	const row = await db.company.create({
		data: { name: "provider-probe.test", domain: "provider-probe.test" },
	});
	created.push(row.id);
	return row;
}

describe("the configured brand provider", () => {
	it.each(defaultBriefings)(
		"preserves the default session prompt with key=$key web=$web storage=$storage",
		async ({ key, web, storage, markdown }) => {
			await writeContextDevKey(db, key ?? "");
			if (web) process.env.PERPLEXITY_API_KEY = "synthetic-web";
			if (storage) process.env.BLOB_READ_WRITE_TOKEN = "synthetic-storage";
			expect(await composeClosing(null)).toBe(markdown);
			expect((await capabilities()).map((entry) => entry.id)).not.toContain(
				"SITE_BRAND",
			);
			expect(markdown).not.toContain("No Context.dev fallback");
			expect(network).not.toHaveBeenCalled();
		},
	);

	it.each([undefined, "CONTEXT_DEV"])(
		"preserves Context.dev transport and blank-only writes with provider=%s",
		async (provider) => {
			if (provider !== undefined) process.env.CRM_BRAND_PROVIDER = provider;
			await writeContextDevKey(
				db,
				`synthetic-provider-key-${provider ?? "unset"}`,
			);
			const row = await company();
			await db.company.update({
				where: { id: row.id },
				data: { description: "Human description" },
			});
			network.mockImplementation(async () =>
				Response.json({
					brand: {
						title: "Context fixture",
						description: "Vendor description",
					},
				}),
			);
			const spend = mock(() => ({ ok: true }));

			expect(await runBrand({ companyId: row.id, spend })).toMatchObject({
				enriched: true,
				filled: ["name"],
			});
			expect(network).toHaveBeenCalledTimes(1);
			expect(spend).toHaveBeenCalledWith(2);
			expect(
				await db.company.findUnique({ where: { id: row.id } }),
			).toMatchObject({
				name: "Context fixture",
				description: "Human description",
				enrichmentStatus: EnrichmentStatus.COMPLETE,
			});
			expect(
				(await capabilities()).find((entry) => entry.id === CONTEXT_DEV)
					?.enabled,
			).toBe(true);
		},
	);

	it.each([
		{ provider: undefined, key: "", reason: "Context.dev is not configured" },
		{
			provider: "CONTEXT_DEV",
			key: "",
			reason: "Context.dev is not configured",
		},
		{ provider: "SITE", key: "", reason: "no reader is implemented" },
		{
			provider: "SITE",
			key: "synthetic-provider-key",
			reason: "no reader is implemented",
		},
		{ provider: "INVALID", key: "", reason: "CRM_BRAND_PROVIDER is invalid" },
		{
			provider: "INVALID",
			key: "synthetic-provider-key",
			reason: "CRM_BRAND_PROVIDER is invalid",
		},
	])(
		"leaves PENDING without charge, transport, or fallback for $provider with key=$key",
		async ({ provider, key, reason }) => {
			if (provider !== undefined) process.env.CRM_BRAND_PROVIDER = provider;
			await writeContextDevKey(db, key);
			const row = await company();
			const spend = mock(() => ({ ok: true }));
			const contextReady = spyOn(contextBrandSource, "ready");
			const contextLookup = spyOn(contextBrandSource, "lookup");
			try {
				const result = await runBrand({ companyId: row.id, spend });
				expect(result.enriched).toBe(false);
				expect(result.reason).toContain(reason);
				expect(spend).not.toHaveBeenCalled();
				expect(network).not.toHaveBeenCalled();
				if (provider === "SITE" || provider === "INVALID") {
					expect(contextReady).not.toHaveBeenCalled();
				}
				expect(contextLookup).not.toHaveBeenCalled();
				expect(
					await db.company.findUnique({ where: { id: row.id } }),
				).toMatchObject({
					name: row.name,
					description: null,
					enrichmentStatus: EnrichmentStatus.PENDING,
					enrichmentError: null,
					enrichedAt: null,
				});
				expect(
					await db.companyEnrichment.count({ where: { companyId: row.id } }),
				).toBe(0);
				const state = await capabilities();
				expect(state.find((entry) => entry.id === CONTEXT_DEV)?.enabled).toBe(
					false,
				);
				expect(
					state.find((entry) => entry.id === CONTEXT_DEV_PEOPLE)?.enabled,
				).toBe(Boolean(key));
			} finally {
				contextReady.mockRestore();
				contextLookup.mockRestore();
			}
		},
	);

	it("logs an invalid provider at boot without logging the configured value", async () => {
		process.env.CRM_BRAND_PROVIDER = "synthetic-private-invalid-value";
		const error = spyOn(console, "error").mockImplementation(() => {});
		const log = spyOn(console, "log").mockImplementation(() => {});
		try {
			await logCapabilities();
			const messages = [...error.mock.calls, ...log.mock.calls]
				.flat()
				.join("\n");
			expect(error).toHaveBeenCalledWith(
				expect.stringContaining("CRM_BRAND_PROVIDER is invalid"),
			);
			expect(messages).toContain("CONTEXT_DEV or SITE");
			expect(messages).toContain("No brand provider is selected");
			expect(messages).not.toContain(process.env.CRM_BRAND_PROVIDER);
			expect(network).not.toHaveBeenCalled();
		} finally {
			error.mockRestore();
			log.mockRestore();
		}
	});
});
