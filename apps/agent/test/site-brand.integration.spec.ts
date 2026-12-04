import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	mock,
	spyOn,
} from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db, EnrichmentStatus, type Prisma } from "@crm/db";
import { safeFetchTransport } from "@crm/db/safe-fetch";
import { brandOutcome, runBrand } from "../agent/lib/brand";
import { SITE_EXTRACTION } from "../agent/lib/site-config";

const created: string[] = [];
const envKeys = [
	"CRM_MEDIA_DIR",
	"BLOB_READ_WRITE_TOKEN",
	"CRM_BRAND_PROVIDER",
] as const;
const saved: Record<string, string | undefined> = {};
let network: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;

async function company(data: Partial<Prisma.CompanyCreateInput> = {}) {
	const row = await db.company.create({
		data: { name: "site-probe.test", domain: "site-probe.test", ...data },
	});
	created.push(row.id);
	return row;
}

function page(html: string) {
	return {
		outcome: "page" as const,
		requestedUrl: "https://site-probe.test/",
		finalUrl: "https://site-probe.test/",
		status: 200,
		html,
	};
}

const declared = `<script type="application/ld+json">${JSON.stringify({
	"@type": "Organization",
	url: "https://site-probe.test/",
	name: "Site Probe",
	description: "Declared site description",
	telephone: "+1 402 555 0100",
	email: "info@site-probe.test",
	logo: "/logo.svg",
	address: {
		addressLocality: "Omaha",
		addressRegion: "NE",
		addressCountry: "US",
	},
	sameAs: [
		"https://linkedin.com/company/site-probe",
		"https://x.com/siteprobe",
		"https://github.com/site-probe",
	],
})}</script>`;

beforeEach(() => {
	for (const key of envKeys) {
		saved[key] = process.env[key];
		delete process.env[key];
	}
	process.env.CRM_BRAND_PROVIDER = "SITE";
	network = spyOn(globalThis, "fetch").mockImplementation(
		Object.assign(
			async () => {
				throw new Error("NETWORK_FORBIDDEN");
			},
			{
				preconnect() {
					throw new Error("NETWORK_FORBIDDEN");
				},
			},
		),
	);
});

afterEach(async () => {
	expect(network).not.toHaveBeenCalled();
	network.mockRestore();
	for (const key of envKeys) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
	await db.company.deleteMany({ where: { id: { in: created.splice(0) } } });
});

describe("offline site brand through runBrand", () => {
	it.each([
		"",
		`<link rel="icon" href="/first.svg"><link rel="icon" href="/second.svg">`,
	])(
		"does not use a dark-only icon as a missing or conflicting light icon: %s",
		async (lightIcons) => {
			const { siteBrandSource } = await import(
				"../agent/lib/site-brand-source"
			);
			const row = await company();
			const media = await mkdtemp(join(tmpdir(), "site-brand-"));
			process.env.CRM_MEDIA_DIR = media;
			const lookup = spyOn(safeFetchTransport, "lookup").mockResolvedValue([
				{ address: "93.184.216.34", family: 4 },
			]);
			const fetchImage = spyOn(safeFetchTransport, "fetch").mockImplementation(
				async () =>
					new Response("<svg/>", {
						headers: { "content-type": "image/svg+xml" },
					}),
			);
			try {
				await runBrand({
					companyId: row.id,
					source: siteBrandSource({
						id: "fake",
						read: async () =>
							page(
								`<head>${lightIcons}<link rel="icon" media="(prefers-color-scheme: dark)" href="/dark.svg"></head>`,
							),
					}),
				});
				const current = await db.company.findUniqueOrThrow({
					where: { id: row.id },
				});
				expect(current.iconUrl).toBeNull();
				expect(current.iconDarkUrl).toMatch(/^\/media\/[a-z0-9-]+\.svg$/);
			} finally {
				lookup.mockRestore();
				fetchImage.mockRestore();
				await rm(media, { recursive: true, force: true });
			}
		},
	);
	it("does not attribute an empty site result to Context.dev", async () => {
		const { siteBrandSource } = await import("../agent/lib/site-brand-source");
		const row = await company();
		const result = await runBrand({
			companyId: row.id,
			source: siteBrandSource({ id: "fake", read: async () => page("") }),
		});
		expect(brandOutcome(result)).toBe(
			"No declared site values filled a blank field.",
		);
	});
	it("keeps declared conflicts, anchors, and theme values off filled fields", async () => {
		const { siteBrandSource } = await import("../agent/lib/site-brand-source");
		const row = await company({
			name: "Human name",
			description: "Human description",
			city: "Lincoln",
			stateCode: "IA",
			country: "Canada",
			countryCode: "CA",
			linkedinUrl: "https://linkedin.com/company/human",
			twitterUrl: "https://x.com/human",
			githubUrl: "https://github.com/human",
			logoUrl: "/media/human-logo.svg",
			iconUrl: "/media/human-icon.svg",
		});
		const vendor = await db.companyEnrichment.create({
			data: { companyId: row.id, raw: { fixture: "vendor retained" } },
		});
		const html = `<head><meta name="theme-color" content="#123456"></head>${declared}<a href="https://github.com/other">GitHub</a><nav><a href="/pricing">Pricing</a><a href="/careers">Careers</a></nav>`;
		const result = await runBrand({
			companyId: row.id,
			source: siteBrandSource({ id: "fake", read: async () => page(html) }),
		});
		expect(result.filled).toEqual(["pricingUrl", "careersUrl"]);
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			name: row.name,
			description: row.description,
			city: row.city,
			stateCode: row.stateCode,
			country: row.country,
			countryCode: row.countryCode,
			linkedinUrl: row.linkedinUrl,
			twitterUrl: row.twitterUrl,
			githubUrl: row.githubUrl,
			logoUrl: row.logoUrl,
			iconUrl: row.iconUrl,
			phone: null,
			email: null,
			brandColor: null,
			pricingUrl: "https://site-probe.test/pricing",
			careersUrl: "https://site-probe.test/careers",
		});
		expect(
			await db.companyEnrichment.findUnique({ where: { companyId: row.id } }),
		).toEqual(vendor);
	});

	it("fills meta declarations but leaves anchor and theme claims for review", async () => {
		const { siteBrandSource } = await import("../agent/lib/site-brand-source");
		const row = await company();
		const html = `<head><meta property="og:site_name" content="Meta company"><meta name="description" content="Meta description"><meta name="theme-color" content="#123456"></head><a href="https://github.com/site-probe">GitHub</a>`;
		await runBrand({
			companyId: row.id,
			source: siteBrandSource({ id: "fake", read: async () => page(html) }),
		});
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			name: "Meta company",
			description: "Meta description",
			brandColor: null,
			githubUrl: null,
		});
		const read = await db.companySiteRead.findUniqueOrThrow({
			where: { companyId_pageKey: { companyId: row.id, pageKey: "home" } },
		});
		expect(read.observations).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ kind: "site.anchor", field: "githubUrl" }),
				expect.objectContaining({ kind: "site.theme", field: "brandColor" }),
			]),
		);
	});

	it("keeps owner edits made during the site read", async () => {
		const { siteBrandSource } = await import("../agent/lib/site-brand-source");
		const row = await company();
		await runBrand({
			companyId: row.id,
			source: siteBrandSource({
				id: "fake",
				async read() {
					await db.company.update({
						where: { id: row.id },
						data: {
							name: "Edited name",
							description: "Edited description",
							city: "Edited city",
						},
					});
					return page(declared);
				},
			}),
		});
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			name: "Edited name",
			description: "Edited description",
			city: "Edited city",
			enrichmentStatus: EnrichmentStatus.COMPLETE,
		});
	});

	it("stores successful mirrored copies and leaves a failed image blank", async () => {
		const { siteBrandSource } = await import("../agent/lib/site-brand-source");
		const row = await company();
		const media = await mkdtemp(join(tmpdir(), "site-brand-"));
		process.env.CRM_MEDIA_DIR = media;
		const lookup = spyOn(safeFetchTransport, "lookup").mockResolvedValue([
			{ address: "93.184.216.34", family: 4 },
		]);
		const fetchImage = spyOn(safeFetchTransport, "fetch").mockImplementation(
			async (url) =>
				url.pathname === "/failed.svg"
					? new Response("", { status: 404 })
					: new Response("<svg>fixture</svg>", {
							headers: { "content-type": "image/svg+xml" },
						}),
		);
		try {
			const result = await runBrand({
				companyId: row.id,
				source: siteBrandSource({
					id: "fake",
					read: async () =>
						page(
							`<head><link rel="icon" href="/icon.svg"><link rel="icon" media="(prefers-color-scheme: dark)" href="/failed.svg"></head>${declared}`,
						),
				}),
			});
			const current = await db.company.findUniqueOrThrow({
				where: { id: row.id },
			});
			expect(result.mirrored?.sort()).toEqual(["iconUrl", "logoUrl"]);
			expect(current.iconDarkUrl).toBeNull();
			for (const value of [current.logoUrl, current.iconUrl]) {
				expect(value).toMatch(/^\/media\/[a-z0-9-]+\.svg$/);
				if (!value) throw new Error("Mirrored image missing.");
				expect(
					await readFile(join(media, value.slice("/media/".length)), "utf8"),
				).toBe("<svg>fixture</svg>");
			}
			expect(fetchImage).toHaveBeenCalledTimes(3);
		} finally {
			lookup.mockRestore();
			fetchImage.mockRestore();
			await rm(media, { recursive: true, force: true });
		}
	});

	it.each([
		{ fresh: false, ageMs: 11 * 60_000, calls: 1 },
		{ fresh: true, ageMs: 11 * 60_000, calls: 2 },
		{ fresh: false, ageMs: 25 * 60 * 60_000, calls: 2 },
	])(
		"uses the interval for fresh=$fresh and age=$ageMs",
		async ({ fresh, ageMs, calls }) => {
			const { siteBrandSource } = await import(
				"../agent/lib/site-brand-source"
			);
			const row = await company();
			const read = mock(async () => page(declared));
			await runBrand({
				companyId: row.id,
				source: siteBrandSource({ id: "fake", read }),
			});
			await db.companySiteRead.update({
				where: { companyId_pageKey: { companyId: row.id, pageKey: "home" } },
				data: { lastGoodReadAt: new Date(Date.now() - ageMs) },
			});
			await runBrand({
				companyId: row.id,
				fresh,
				source: siteBrandSource({ id: "fake", read }),
			});
			expect(read).toHaveBeenCalledTimes(calls);
			expect(
				await db.companySiteRead.count({ where: { companyId: row.id } }),
			).toBe(1);
		},
	);

	it.each([
		{ outcome: "refused" as const, reason: "Fixture refusal" },
		{ outcome: "failed" as const, reason: "Fixture retry", retryable: true },
		{ outcome: "failed" as const, reason: "Fixture final", retryable: false },
	])("preserves the $outcome reader outcome: $reason", async (outcome) => {
		const { siteBrandSource } = await import("../agent/lib/site-brand-source");
		const row = await company();
		const result = await runBrand({
			companyId: row.id,
			source: siteBrandSource({ id: "fake", read: async () => outcome }),
		});
		expect(result).toEqual({
			enriched: false,
			reason: outcome.reason,
			...(outcome.outcome === "failed" && { retryable: outcome.retryable }),
		});
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			enrichmentStatus: outcome.outcome === "failed" ? "FAILED" : "SKIPPED",
			enrichmentError: outcome.reason,
			enrichedAt: null,
		});
		expect(
			await db.companySiteRead.count({ where: { companyId: row.id } }),
		).toBe(0);
	});

	it.each([
		"",
		`<script type="application/ld+json">[{"@type":"Organization","url":"https://site-probe.test/","name":"First"},{"@type":"Organization","url":"https://site-probe.test/","name":"Second"}]</script>`,
	])(
		"completes without inventing missing or conflicting values: %s",
		async (html) => {
			const { siteBrandSource } = await import(
				"../agent/lib/site-brand-source"
			);
			const row = await company();
			const result = await runBrand({
				companyId: row.id,
				source: siteBrandSource({ id: "fake", read: async () => page(html) }),
			});
			expect(result.filled).toEqual([]);
			expect(
				await db.company.findUnique({ where: { id: row.id } }),
			).toMatchObject({
				name: "site-probe.test",
				description: null,
				enrichmentStatus: EnrichmentStatus.COMPLETE,
			});
		},
	);
});

describe("offline site brand fail-closed and cache behavior", () => {
	it.each(["cache", "extractor"] as const)(
		"rejects invalid %s locators without throwing, partial writes, or leaving RUNNING",
		async (origin) => {
			const { siteBrandSource } = await import(
				"../agent/lib/site-brand-source"
			);
			const row = await company();
			await runBrand({
				companyId: row.id,
				source: siteBrandSource({ id: "fake", read: async () => page("") }),
			});
			const vendor = await db.companyEnrichment.create({
				data: { companyId: row.id, raw: { fixture: "preserve vendor" } },
			});
			const observations = [
				{
					field: "name" as const,
					value: "Must not escape",
					kind: "site.meta" as const,
					sourceUrl: "https://site-probe.test/",
					locator: "html:0:10",
				},
				{
					field: "description" as const,
					value: "Invalid provenance",
					kind: "site.meta" as const,
					sourceUrl: "https://site-probe.test/",
					locator: "x".repeat(2049),
				},
			];
			const before = await db.companySiteRead.update({
				where: { companyId_pageKey: { companyId: row.id, pageKey: "home" } },
				data: {
					lastGoodReadAt: new Date(
						Date.now() - (origin === "extractor" ? 25 * 60 * 60_000 : 0),
					),
					...(origin === "cache" && { observations }),
					pageCandidates: [{ url: "https://site-probe.test/about" }],
				},
			});
			await db.company.update({
				where: { id: row.id },
				data: { enrichmentStatus: EnrichmentStatus.PENDING, enrichedAt: null },
			});
			const extraction = await import("../agent/lib/site-extraction");
			const extractor =
				origin === "extractor"
					? spyOn(extraction, "extractSiteObservations").mockReturnValue({
							observations,
							conflicts: [],
						})
					: null;
			const read = mock(async () => page(declared));
			try {
				const result = await runBrand({
					companyId: row.id,
					source: siteBrandSource({ id: "fake", read }),
				});
				const reason = "The site details could not be used safely.";
				expect(result).toEqual({ enriched: false, reason, retryable: false });
				expect(
					await db.company.findUniqueOrThrow({ where: { id: row.id } }),
				).toMatchObject({
					name: row.name,
					description: null,
					enrichmentStatus: EnrichmentStatus.FAILED,
					enrichmentError: reason,
					enrichedAt: null,
				});
				expect(
					await db.companySiteRead.findUniqueOrThrow({
						where: {
							companyId_pageKey: { companyId: row.id, pageKey: "home" },
						},
					}),
				).toEqual(before);
				expect(
					await db.companyEnrichment.findUnique({
						where: { companyId: row.id },
					}),
				).toEqual(vendor);
				expect(read).toHaveBeenCalledTimes(origin === "cache" ? 0 : 1);
			} finally {
				extractor?.mockRestore();
			}
		},
	);
	it.each(["é".repeat(400), "%C3%A9".repeat(400)])(
		"settles overlong source URLs without throwing or leaving RUNNING: %s",
		async (path) => {
			const { siteBrandSource } = await import(
				"../agent/lib/site-brand-source"
			);
			const row = await company();
			const result = await runBrand({
				companyId: row.id,
				source: siteBrandSource({
					id: "fake",
					read: async () => ({
						...page(declared),
						finalUrl: `https://site-probe.test/${path}`,
					}),
				}),
			});
			const reason = "The site reader returned an unsupported page address.";
			expect(result).toEqual({ enriched: false, reason });
			expect(
				await db.company.findUniqueOrThrow({ where: { id: row.id } }),
			).toMatchObject({
				name: row.name,
				description: null,
				enrichmentStatus: EnrichmentStatus.SKIPPED,
				enrichmentError: reason,
				enrichedAt: null,
			});
			expect(
				await db.companySiteRead.count({ where: { companyId: row.id } }),
			).toBe(0);
		},
	);
	it.each([
		[
			"input_limit",
			page("x".repeat(SITE_EXTRACTION.documentBytes + 1)),
			"The site page exceeded safe reading limits.",
		],
		[
			"structural_limit",
			page('<a href="/nothing">No</a>'.repeat(SITE_EXTRACTION.anchors + 1)),
			"The site page exceeded safe reading limits.",
		],
		[
			"array_limit",
			page(
				`<script type="application/ld+json">${JSON.stringify({ "@type": "Organization", url: "https://site-probe.test/", sameAs: Array(SITE_EXTRACTION.inputArrayItems + 1).fill("https://github.com/one") })}</script>`,
			),
			"The site page exceeded safe reading limits.",
		],
		[
			"candidate_limit",
			page(
				'<a href="https://github.com/one">Profile</a>'.repeat(
					SITE_EXTRACTION.candidates + 1,
				),
			),
			"The site page exceeded safe reading limits.",
		],
		[
			"evidence_limit",
			page(
				Array.from(
					{ length: SITE_EXTRACTION.conflictEvidence + 1 },
					(_, i) => `<a href="https://github.com/org${i}">Profile</a>`,
				).join(""),
			),
			"The site page exceeded safe reading limits.",
		],
		[
			"unsafe_page",
			{ ...page(declared), finalUrl: "https://weibo.com/" },
			"The site reader returned an unsupported page address.",
		],
		[
			"domain_mismatch",
			{ ...page(declared), finalUrl: "https://other.test/" },
			"The site redirected to a different company domain.",
		],
	] as const)(
		"uses a user-safe message for extraction refusal %s",
		async (code, response, reason) => {
			const { siteBrandSource } = await import(
				"../agent/lib/site-brand-source"
			);
			const row = await company();
			const result = await runBrand({
				companyId: row.id,
				source: siteBrandSource({ id: "fake", read: async () => response }),
			});
			expect(result).toEqual({ enriched: false, reason });
			expect(brandOutcome(result)).not.toContain(code);
			expect(
				await db.company.findUniqueOrThrow({ where: { id: row.id } }),
			).toMatchObject({
				name: row.name,
				description: null,
				enrichmentStatus: EnrichmentStatus.SKIPPED,
				enrichmentError: reason,
				enrichedAt: null,
			});
			expect(
				await db.companySiteRead.count({ where: { companyId: row.id } }),
			).toBe(0);
		},
	);
	it.each(["https://other.test/", "https://weibo.com/"])(
		"does not map an extractor refusal for %s",
		async (finalUrl) => {
			const { siteBrandSource } = await import(
				"../agent/lib/site-brand-source"
			);
			const row = await company();
			const result = await runBrand({
				companyId: row.id,
				source: siteBrandSource({
					id: "fake",
					read: async () => ({ ...page(declared), finalUrl }),
				}),
			});
			expect(result.enriched).toBe(false);
			expect(
				await db.company.findUnique({ where: { id: row.id } }),
			).toMatchObject({
				description: null,
				enrichmentStatus: EnrichmentStatus.SKIPPED,
			});
			expect(
				await db.companySiteRead.count({ where: { companyId: row.id } }),
			).toBe(0);
		},
	);
	it.each([
		{
			status: 404,
			expected: "SKIPPED",
			reason: "The site has no home page.",
			retryable: undefined,
		},
		{
			status: 410,
			expected: "SKIPPED",
			reason: "The site has no home page.",
			retryable: undefined,
		},
		{
			status: 429,
			expected: "FAILED",
			reason: "The site did not answer.",
			retryable: true,
		},
		{
			status: 503,
			expected: "FAILED",
			reason: "The site did not answer.",
			retryable: true,
		},
		{
			status: 401,
			expected: "FAILED",
			reason: "The site reader refused the request.",
			retryable: false,
		},
	])(
		"does not fill from an HTTP $status page",
		async ({ status, expected, reason, retryable }) => {
			const { siteBrandSource } = await import(
				"../agent/lib/site-brand-source"
			);
			const row = await company();
			const result = await runBrand({
				companyId: row.id,
				source: siteBrandSource({
					id: "fake",
					read: async () => ({ ...page(declared), status }),
				}),
			});
			expect(result).toEqual({
				enriched: false,
				reason,
				...(retryable !== undefined && { retryable }),
			});
			expect(
				await db.company.findUnique({ where: { id: row.id } }),
			).toMatchObject({
				name: "site-probe.test",
				description: null,
				enrichedAt: null,
				enrichmentStatus: expected,
				enrichmentError: reason,
			});
			expect(
				await db.companySiteRead.count({ where: { companyId: row.id } }),
			).toBe(0);
		},
	);
	it("refuses a non-fake reader without calling it", async () => {
		const { siteBrandSource } = await import("../agent/lib/site-brand-source");
		const read = mock(async () => page(declared));
		const source = siteBrandSource({ id: "crawl4ai" as "fake", read });
		const row = await company();
		expect(await runBrand({ companyId: row.id, source })).toEqual({
			enriched: false,
			reason: "Live site reads are not approved.",
		});
		expect(read).not.toHaveBeenCalled();
		expect(
			(await db.company.findUniqueOrThrow({ where: { id: row.id } }))
				.enrichmentStatus,
		).toBe(EnrichmentStatus.PENDING);
		expect(
			await source.lookup({
				companyId: row.id,
				domain: "site-probe.test",
				fresh: true,
			}),
		).toEqual({
			outcome: "skipped",
			reason: "Live site reads are not approved.",
		});
		expect(read).not.toHaveBeenCalled();
	});
	it.each(["SITE", "CONTEXT_DEV"])(
		"discards a %s result after a domain change",
		async (provider) => {
			const { siteBrandSource } = await import(
				"../agent/lib/site-brand-source"
			);
			const row = await company();
			const vendor = await db.companyEnrichment.create({
				data: { companyId: row.id, raw: { fixture: "keep vendor" } },
			});
			const changeDomain = async () => {
				await db.company.update({
					where: { id: row.id },
					data: {
						domain: "new-site.test",
						enrichmentStatus: EnrichmentStatus.PENDING,
						enrichmentError: "New domain pending",
					},
				});
			};
			const source =
				provider === "SITE"
					? siteBrandSource({
							id: "fake",
							async read() {
								await changeDomain();
								return page(declared);
							},
						})
					: {
							ready: async () => ({ ok: true as const }),
							async lookup() {
								await changeDomain();
								return {
									outcome: "found" as const,
									brand: { description: "Old domain description" },
									raw: { fixture: "discard vendor" },
								};
							},
						};
			expect(await runBrand({ companyId: row.id, source })).toEqual({
				enriched: false,
				reason: "Company domain changed during lookup.",
			});
			expect(
				await db.company.findUnique({ where: { id: row.id } }),
			).toMatchObject({
				domain: "new-site.test",
				name: "site-probe.test",
				description: null,
				enrichmentStatus: EnrichmentStatus.PENDING,
				enrichmentError: "New domain pending",
				enrichedAt: null,
			});
			expect(
				await db.companySiteRead.count({ where: { companyId: row.id } }),
			).toBe(0);
			expect(
				await db.companyEnrichment.findUnique({ where: { companyId: row.id } }),
			).toEqual(vendor);
		},
	);
	it.each([false, true])(
		"preserves an existing icon, including an in-flight edit=%s",
		async (inFlight) => {
			const { siteBrandSource } = await import(
				"../agent/lib/site-brand-source"
			);
			const row = await company({
				iconUrl: inFlight ? null : "/media/human.svg",
			});
			const media = await mkdtemp(join(tmpdir(), "site-brand-"));
			process.env.CRM_MEDIA_DIR = media;
			const lookup = spyOn(safeFetchTransport, "lookup").mockResolvedValue([
				{ address: "93.184.216.34", family: 4 },
			]);
			const fetchImage = spyOn(safeFetchTransport, "fetch").mockImplementation(
				async () =>
					new Response("<svg/>", {
						headers: { "content-type": "image/svg+xml" },
					}),
			);
			try {
				const result = await runBrand({
					companyId: row.id,
					source: siteBrandSource({
						id: "fake",
						async read() {
							if (inFlight)
								await db.company.update({
									where: { id: row.id },
									data: { iconUrl: "/media/human.svg" },
								});
							return page(`<link rel="icon" href="/icon.svg">`);
						},
					}),
				});
				expect(
					(await db.company.findUniqueOrThrow({ where: { id: row.id } }))
						.iconUrl,
				).toBe("/media/human.svg");
				expect(result.filled).not.toContain("iconUrl");
				expect(result.mirrored).not.toContain("iconUrl");
			} finally {
				lookup.mockRestore();
				fetchImage.mockRestore();
				await rm(media, { recursive: true, force: true });
			}
		},
	);
	it.each([false, true])(
		"invalidates cached home observations after a domain change with fresh=%s",
		async (fresh) => {
			const { siteBrandSource } = await import(
				"../agent/lib/site-brand-source"
			);
			const row = await company();
			await runBrand({
				companyId: row.id,
				source: siteBrandSource({
					id: "fake",
					read: async () => page(declared),
				}),
			});
			await db.company.update({
				where: { id: row.id },
				data: {
					domain: "new-site.test",
					description: null,
					enrichmentStatus: EnrichmentStatus.PENDING,
				},
			});
			const read = mock(async () => ({
				...page('<meta name="description" content="New domain description">'),
				requestedUrl: "https://new-site.test/",
				finalUrl: "https://new-site.test/",
			}));
			const result = await runBrand({
				companyId: row.id,
				fresh,
				source: siteBrandSource({ id: "fake", read }),
			});
			expect(read).toHaveBeenCalledTimes(1);
			expect(read).toHaveBeenCalledWith(new URL("https://new-site.test/"));
			expect(result.filled).toContain("description");
			expect(
				await db.company.findUniqueOrThrow({ where: { id: row.id } }),
			).toMatchObject({
				domain: "new-site.test",
				description: "New domain description",
				enrichmentStatus: EnrichmentStatus.COMPLETE,
			});
			const cached = await db.companySiteRead.findUniqueOrThrow({
				where: { companyId_pageKey: { companyId: row.id, pageKey: "home" } },
			});
			expect(cached.domain).toBe("new-site.test");
			expect(cached.observations).toEqual([
				expect.objectContaining({
					sourceUrl: "https://new-site.test/",
					value: "New domain description",
				}),
			]);
		},
	);
	it.each([false, true])(
		"reuses stored home observations inside the interval with fresh=%s",
		async (fresh) => {
			const { siteBrandSource } = await import(
				"../agent/lib/site-brand-source"
			);
			const row = await company();
			const read = mock(async () => page(declared));
			await runBrand({
				companyId: row.id,
				source: siteBrandSource({ id: "fake", read }),
			});
			await db.companySiteRead.update({
				where: { companyId_pageKey: { companyId: row.id, pageKey: "home" } },
				data: {
					pageCandidates: [
						{ url: "https://site-probe.test/about", kind: "about" },
					],
				},
			});
			const before = await db.companySiteRead.findUniqueOrThrow({
				where: { companyId_pageKey: { companyId: row.id, pageKey: "home" } },
			});
			await db.company.update({
				where: { id: row.id },
				data: { description: null },
			});
			await runBrand({
				companyId: row.id,
				fresh,
				source: siteBrandSource({ id: "fake", read }),
			});
			expect(read).toHaveBeenCalledTimes(1);
			expect(
				await db.company.findUnique({ where: { id: row.id } }),
			).toMatchObject({
				description: "Declared site description",
				enrichmentStatus: EnrichmentStatus.COMPLETE,
			});
			expect(
				await db.companySiteRead.findUnique({
					where: { companyId_pageKey: { companyId: row.id, pageKey: "home" } },
				}),
			).toEqual(before);
		},
	);
	it("fills declared blanks without phone, email, or unmirrored artwork", async () => {
		const { siteBrandSource } = await import("../agent/lib/site-brand-source");
		const row = await company();
		const read = mock(async () => page(declared));
		const result = await runBrand({
			companyId: row.id,
			source: siteBrandSource({ id: "fake", read }),
		});
		expect(result.enriched).toBe(true);
		expect(
			await db.company.findUnique({ where: { id: row.id } }),
		).toMatchObject({
			name: "Site Probe",
			description: "Declared site description",
			city: "Omaha",
			stateCode: "NE",
			country: "United States",
			countryCode: "US",
			linkedinUrl: "https://linkedin.com/company/site-probe",
			twitterUrl: "https://x.com/siteprobe",
			githubUrl: "https://github.com/site-probe",
			phone: null,
			email: null,
			logoUrl: null,
			enrichmentStatus: EnrichmentStatus.COMPLETE,
			enrichmentError: null,
			enrichedAt: expect.any(Date),
		});
		expect(result.mirrored).toEqual([]);
		const reads = await db.companySiteRead.findMany({
			where: { companyId: row.id },
		});
		expect(reads).toHaveLength(1);
		expect(reads[0]).toMatchObject({
			pageKey: "home",
			domain: "site-probe.test",
			requestedUrl: "https://site-probe.test/",
			finalUrl: "https://site-probe.test/",
			lastOutcome: "READ",
			httpStatus: 200,
			contentHash: expect.stringMatching(/^[a-f0-9]{64}$/),
			lastGoodReadAt: expect.any(Date),
			lastAttemptAt: expect.any(Date),
			readerId: "fake",
			observations: expect.arrayContaining([
				expect.objectContaining({
					field: "name",
					value: "Site Probe",
					kind: "site.jsonld",
					sourceUrl: "https://site-probe.test/",
					locator: expect.stringContaining(";json:/name"),
				}),
			]),
		});
		expect(JSON.stringify(reads)).not.toContain("<script");
		expect(
			await db.companyEnrichment.count({ where: { companyId: row.id } }),
		).toBe(0);
		const changes = await db.recordChange.findMany({
			where: { recordId: row.id, operation: "UPDATE" },
		});
		expect(changes.length).toBeGreaterThan(0);
		expect(changes.every((change) => change.actorKind === "AGENT")).toBe(true);
		expect(read).toHaveBeenCalledTimes(1);
		expect(read).toHaveBeenCalledWith(new URL("https://site-probe.test/"));
	});
});
