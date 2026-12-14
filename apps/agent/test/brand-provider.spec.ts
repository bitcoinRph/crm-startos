import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
	brandProviderFrom,
	SITE_READER_UNAVAILABLE,
} from "../agent/lib/brand-config";
import {
	contextBrandSource,
	selectedBrandSource,
} from "../agent/lib/brand-source";
import {
	CONTEXT_DEV,
	CONTEXT_DEV_PEOPLE,
	capabilitiesFrom,
	markdownFor,
	SITE_BRAND,
} from "../agent/lib/capabilities";

let savedProvider: string | undefined;
const ENV_KEYS = [
	"PERPLEXITY_API_KEY",
	"CRM_MEDIA_DIR",
	"BLOB_READ_WRITE_TOKEN",
];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
	savedProvider = process.env.CRM_BRAND_PROVIDER;
	delete process.env.CRM_BRAND_PROVIDER;
	for (const key of ENV_KEYS) {
		saved[key] = process.env[key];
		delete process.env[key];
	}
});

afterEach(() => {
	if (savedProvider === undefined) delete process.env.CRM_BRAND_PROVIDER;
	else process.env.CRM_BRAND_PROVIDER = savedProvider;
	for (const key of ENV_KEYS) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
});

describe("brand provider selection", () => {
	it.each([undefined, "CONTEXT_DEV"])("selects Context.dev for %s", (value) => {
		expect(brandProviderFrom(value)).toEqual({
			provider: "CONTEXT_DEV",
			reason: null,
		});
		if (value !== undefined) process.env.CRM_BRAND_PROVIDER = value;
		expect(selectedBrandSource()).toBe(contextBrandSource);
	});

	it("selects SITE without claiming a reader exists", async () => {
		process.env.CRM_BRAND_PROVIDER = "SITE";
		expect(brandProviderFrom("SITE")).toEqual({
			provider: "SITE",
			reason: SITE_READER_UNAVAILABLE,
		});
		const source = selectedBrandSource();
		expect(source).not.toBe(contextBrandSource);
		expect(await source.ready()).toEqual({
			ok: false,
			reason: SITE_READER_UNAVAILABLE,
		});
		expect(
			await source.lookup({ domain: "provider-probe.test", fresh: true }),
		).toEqual({
			outcome: "skipped",
			reason: SITE_READER_UNAVAILABLE,
		});
	});

	it.each(["", " ", "site", "context_dev", " SITE", "SITE ", "OTHER"])(
		"rejects the exact invalid value %s without normalization or fallback",
		async (value) => {
			process.env.CRM_BRAND_PROVIDER = value;
			const selection = brandProviderFrom(value);
			expect(selection.provider).toBeNull();
			expect(selection.reason).toContain("CRM_BRAND_PROVIDER is invalid");
			const source = selectedBrandSource();
			expect(source).not.toBe(contextBrandSource);
			expect(await source.ready()).toEqual({
				ok: false,
				reason: selection.reason,
			});
			expect(
				await source.lookup({ domain: "provider-probe.test", fresh: false }),
			).toEqual({
				outcome: "skipped",
				reason: selection.reason,
			});
		},
	);

	it("reads the selection live instead of retaining the initial provider", async () => {
		expect(selectedBrandSource()).toBe(contextBrandSource);
		process.env.CRM_BRAND_PROVIDER = "SITE";
		expect(await selectedBrandSource().ready()).toMatchObject({ ok: false });
		delete process.env.CRM_BRAND_PROVIDER;
		expect(selectedBrandSource()).toBe(contextBrandSource);
	});
});

describe("brand provider capabilities", () => {
	it.each([undefined, "CONTEXT_DEV", "SITE", "INVALID"])(
		"reports reader, brand, and independent people state for %s",
		(provider) => {
			if (provider !== undefined) process.env.CRM_BRAND_PROVIDER = provider;
			for (const key of [null, "synthetic-key"]) {
				const all = capabilitiesFrom(key);
				const site = all.find((entry) => entry.id === SITE_BRAND);
				if (provider === "SITE") {
					expect(site).toMatchObject({
						enabled: false,
						reason: SITE_READER_UNAVAILABLE,
					});
				} else {
					expect(site).toBeUndefined();
				}
				expect(all.find((entry) => entry.id === CONTEXT_DEV)?.enabled).toBe(
					(provider === undefined || provider === "CONTEXT_DEV") &&
						key !== null,
				);
				expect(
					all.find((entry) => entry.id === CONTEXT_DEV_PEOPLE)?.enabled,
				).toBe(key !== null);
				const markdown = markdownFor(all);
				if (provider === "SITE") {
					expect(markdown).toContain("Company site reader");
					expect(markdown.split(SITE_READER_UNAVAILABLE)).toHaveLength(2);
					expect(
						all.find((entry) => entry.id === CONTEXT_DEV)?.reason,
					).toBeUndefined();
				} else {
					expect(markdown).not.toContain("Company site reader");
					expect(markdown).not.toContain("No Context.dev fallback");
				}
				if (provider === "INVALID") {
					expect(markdown).toContain("CRM_BRAND_PROVIDER is invalid");
				}
			}
		},
	);
});
