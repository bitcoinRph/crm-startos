import { describe, expect, it, spyOn } from "bun:test";
import { SITE_EXTRACTION } from "../agent/lib/site-config";
import { extractSiteObservations } from "../agent/lib/site-extraction";

import fixtures from "./fixtures/site-observations.json";

const finalUrl = "https://example.com/";
const jsonld = <T>(value: T) =>
	`<script type="application/ld+json">${JSON.stringify(value)}</script>`;
const extract = (html: string) =>
	extractSiteObservations({ html, finalUrl, expectedDomain: "example.com" });

describe("site extraction refusal contract", () => {
	it.each(["é".repeat(400), "%C3%A9".repeat(400)])(
		"refuses an overlong normalized source URL without partial evidence: %s",
		(path) => {
			const url = `${finalUrl}${path}`;
			expect(new URL(url).href.length).toBeGreaterThan(2048);
			expect(
				extractSiteObservations({
					html: '<meta name="description" content="Must not escape">',
					finalUrl: url,
					expectedDomain: "example.com",
				}),
			).toEqual({ refusal: "unsafe_page", observations: [], conflicts: [] });
		},
	);
	it.each([
		[
			"oversized HTML",
			"x".repeat(SITE_EXTRACTION.documentBytes + 1),
			"input_limit",
		],
		[
			"oversized block",
			`<script type="application/ld+json">${" ".repeat(SITE_EXTRACTION.jsonldBytes + 1)}</script>`,
			"input_limit",
		],
		[
			"array cap",
			jsonld({
				"@type": "Organization",
				url: finalUrl,
				sameAs: Array(SITE_EXTRACTION.inputArrayItems + 1).fill(
					"https://github.com/one",
				),
			}),
			"array_limit",
		],
		[
			"structural cap",
			'<a href="/nothing">No</a>'.repeat(SITE_EXTRACTION.anchors + 1),
			"structural_limit",
		],
		[
			"candidate cap",
			'<a href="https://github.com/one">Profile</a>'.repeat(
				SITE_EXTRACTION.candidates + 1,
			),
			"candidate_limit",
		],
		[
			"conflict cap",
			Array.from(
				{ length: SITE_EXTRACTION.conflictEvidence + 1 },
				(_, index) => `<a href="https://github.com/org${index}">Profile</a>`,
			).join(""),
			"evidence_limit",
		],
		[
			"returned-evidence cap",
			jsonld(
				Array.from(
					{ length: SITE_EXTRACTION.conflictEvidence },
					(_, index) => ({
						"@type": "Organization",
						url: finalUrl,
						name: `Name ${index}`,
						description: `Description ${index}`,
						logo: `/logo${index}.png`,
						address: {
							addressLocality: `City ${index}`,
							addressRegion: `A${String.fromCharCode(65 + index)}`,
							addressCountry: `Country ${index}`,
						},
						telephone: `+120255501${String(index).padStart(2, "0")}`,
						email: `${SITE_EXTRACTION.roleMailboxes[index]}@example.com`,
						sameAs: index === 0 ? "https://github.com/one" : undefined,
					}),
				),
			),
			"evidence_limit",
		],
	] as const)(
		"signals %s without partial evidence",
		(_name, suffix, refusal) => {
			const earlier = '<meta property="og:site_name" content="Earlier">';
			expect(extract(earlier + suffix)).toEqual({
				refusal,
				observations: [],
				conflicts: [],
			});
		},
	);

	it.each([
		["bad scheme", "javascript:bad", "example.com", "unsafe_page"],
		["blocked host", "https://sub.baidu.com/", "sub.baidu.com", "unsafe_page"],
		["wrong expected domain", finalUrl, "other.example", "domain_mismatch"],
		["malformed URL", "not a URL", "example.com", "unsafe_page"],
		[
			"credentials",
			"https://user:pass@example.com/",
			"example.com",
			"unsafe_page",
		],
		["port", "https://example.com:444/", "example.com", "unsafe_page"],
	] as const)(
		"signals %s without input in the reason",
		(_name, page, expectedDomain, refusal) => {
			expect(
				extractSiteObservations({
					html: '<meta property="og:site_name" content="Earlier">',
					finalUrl: page,
					expectedDomain,
				}),
			).toEqual({ refusal, observations: [], conflicts: [] });
		},
	);

	it.each([
		["valid empty page", "<html><body>No declarations</body></html>"],
		["malformed JSON", '<script type="application/ld+json">{broken}</script>'],
		["unusable declarations", jsonld({ "@type": "Person", name: "Ignored" })],
	])("keeps %s distinct from refusal", (_name, html) => {
		expect(extract(html)).toEqual({ observations: [], conflicts: [] });
	});

	it("ignores malformed JSON before a usable block without refusing", () => {
		const result = extract(
			'<script type="application/ld+json">{broken}</script>' +
				jsonld({ "@type": "Organization", url: finalUrl, name: "Usable" }),
		);
		expect(result.observations.map((item) => item.value)).toEqual(["Usable"]);
		expect(result.conflicts).toEqual([]);
		expect(result).not.toHaveProperty("refusal");
	});
});

describe("site observation re-review regressions", () => {
	it("excludes specialty values that are not Organization classes", () => {
		for (const type of [
			"Audiology",
			"CommunityHealth",
			"Dermatology",
			"DietNutrition",
			"Emergency",
			"Geriatric",
			"Gynecologic",
			"Midwifery",
			"Nursing",
			"Obstetric",
			"Oncologic",
			"Ophthalmology",
			"Optometric",
			"Otolaryngologic",
			"Pediatric",
			"Physiotherapy",
			"PlasticSurgery",
			"Podiatric",
			"PrimaryCare",
			"Psychiatric",
			"PublicHealth",
		]) {
			expect(SITE_EXTRACTION.organizationTypes).not.toContain(type);
			for (const qualified of [
				type,
				`schema:${type}`,
				`https://schema.org/${type}`,
			])
				expect(
					extract(
						jsonld({ "@type": qualified, url: finalUrl, name: "Specialty" }),
					),
				).toEqual({ observations: [], conflicts: [] });
		}
	});

	it("prefers an unsized favicon to unsized apple icons without breaking same-rel ties", () => {
		for (const apple of ["apple-touch-icon", "apple-touch-icon-precomposed"]) {
			for (const links of [
				`<link rel="${apple}" href="/apple.png"><link rel="icon" href="/favicon.ico">`,
				`<link rel="icon" href="/favicon.ico"><link rel="${apple}" href="/apple.png">`,
			]) {
				const result = extract(links);
				expect(result.observations.map((item) => item.value)).toEqual([
					"https://example.com/favicon.ico",
				]);
				expect(result.conflicts).toEqual([]);
			}
		}
		const tied = extract(
			'<link rel="icon" href="/a.ico"><link rel="icon" href="/b.ico">',
		);
		expect(tied.observations).toEqual([]);
		expect(tied.conflicts).toHaveLength(1);
		expect(tied.conflicts[0]?.observations).toHaveLength(2);
	});

	it("resolves head links and anchors against the first head base without changing source URLs", () => {
		const html =
			'<head><link rel="icon" href="icon.ico"><base href="/assets/"><base href="https://other.example/"></head><body><a href="pricing">Plans</a></body>';
		const result = extract(html);
		expect(
			result.observations.map((item) => [
				item.field,
				item.value,
				item.sourceUrl,
			]),
		).toEqual([
			["iconUrl", "https://example.com/assets/icon.ico", finalUrl],
			["pricingUrl", "https://example.com/assets/pricing", finalUrl],
		]);
		for (const observation of result.observations) {
			const match = /^html:(\d+):(\d+)$/.exec(observation.locator);
			expect(match).not.toBeNull();
			expect(html.slice(Number(match?.[1]), Number(match?.[2]))).toContain(
				observation.field === "iconUrl" ? 'href="icon.ico"' : 'href="pricing"',
			);
		}
	});

	it("does not turn an offsite base into same-site navigation or use a later rescue base", () => {
		const result = extract(
			'<base href="https://other.example/assets/"><base href="https://example.com/"><link rel="icon" href="icon.ico"><a href="pricing">Plans</a><a href="jobs">Jobs</a><a href="https://example.com/plans">Explicit</a>',
		);
		expect(result.observations.map((item) => [item.field, item.value])).toEqual(
			[
				["iconUrl", "https://other.example/assets/icon.ico"],
				["pricingUrl", "https://example.com/plans"],
			],
		);
	});

	it.each([
		"https://sub.baidu.com/",
		"javascript:bad",
		"https://user:pass@other.example/",
		"https://other.example:444/",
	])("fails closed for relative links under rejected base %s", (base) => {
		const result = extract(
			`<base href="${base}"><base href="https://example.com/"><link rel="icon" href="icon.ico"><a href="pricing">Plans</a><a href="https://example.com/jobs">Explicit</a>`,
		);
		expect(result.observations.map((item) => [item.field, item.value])).toEqual(
			[["careersUrl", "https://example.com/jobs"]],
		);
	});

	it("bounds per-node arrays and refuses earlier values instead of hiding late contradictions", () => {
		const first = { "@type": "Organization", url: finalUrl, name: "Earlier" };
		for (const extra of [
			{
				sameAs: [
					...Array(64).fill("https://github.com/one"),
					"https://github.com/two",
				],
			},
			{ telephone: [...Array(64).fill("+14085550100"), "+14085550101"] },
			{ email: [...Array(64).fill("sales@example.com"), "info@example.com"] },
			{ contactPoint: Array(65).fill({ email: "sales@example.com" }) },
			{ contactPoint: { telephone: Array(65).fill("+14085550100") } },
			{ contactPoint: [{ email: Array(65).fill("sales@example.com") }] },
			{ address: Array(65).fill({ addressLocality: "Here" }) },
			{ "@type": [...Array(64).fill("Organization"), "LocalBusiness"] },
		]) {
			expect(extract(jsonld(first) + jsonld({ ...first, ...extra }))).toEqual({
				refusal: "array_limit",
				observations: [],
				conflicts: [],
			});
		}
	});

	it("caps candidate and conflict evidence without choosing a truncated prefix", () => {
		for (const links of [
			Array.from(
				{ length: 129 },
				(_, index) => `<a href="https://github.com/org${index}">Profile</a>`,
			).join(""),
			'<a href="https://github.com/one">Profile</a>'.repeat(520) +
				'<a href="https://github.com/two">Late contradiction</a>',
			Array.from(
				{ length: 65 },
				(_, index) => `<link rel="icon" href="/${index}.ico">`,
			).join(""),
			'<meta property="og:site_name" content="Earlier">'.repeat(520) +
				'<meta property="og:site_name" content="Later">',
		])
			expect(extract(links)).toEqual({
				refusal: expect.any(String),
				observations: [],
				conflicts: [],
			});
	});

	it("fails closed at each traversal cap even after an earlier usable value", () => {
		const first = jsonld({
			"@type": "Organization",
			url: finalUrl,
			name: "Earlier",
		});
		const later = { "@type": "Organization", url: finalUrl, name: "Later" };
		for (const suffix of [
			jsonld(
				Array.from({ length: SITE_EXTRACTION.graphNodes + 1 }, () => later),
			),
			jsonld({
				"@graph": [
					Array.from({ length: 300 }, () => null),
					Array.from({ length: 300 }, () => null),
					later,
				],
			}),
			'<script type="application/ld+json">{}</script>'.repeat(
				SITE_EXTRACTION.jsonldBlocks,
			),
			`<script type="application/ld+json">${" ".repeat(SITE_EXTRACTION.jsonldBytes + 1)}</script>`,
			`<script type="application/ld+json">${"[".repeat(SITE_EXTRACTION.graphDepth + 1)}${JSON.stringify(later)}${"]".repeat(SITE_EXTRACTION.graphDepth + 1)}</script>`,
			'<a href="/nothing">Link</a>'.repeat(SITE_EXTRACTION.anchors + 1),
		])
			expect(extract(first + suffix)).toEqual({
				refusal: expect.any(String),
				observations: [],
				conflicts: [],
			});
	});

	it("returns bounded fail-closed output for a two MiB adversarial page", () => {
		const block = jsonld({
			"@type": "Organization",
			url: finalUrl,
			sameAs: Array.from(
				{ length: 1400 },
				(_, index) => `https://github.com/org${index}`,
			),
		});
		const repeated = block.repeat(32);
		const html =
			repeated +
			" ".repeat(
				SITE_EXTRACTION.documentBytes -
					new TextEncoder().encode(repeated).length,
			);
		expect(new TextEncoder().encode(html)).toHaveLength(
			SITE_EXTRACTION.documentBytes,
		);
		const result = extract(html);
		expect(result).toEqual({
			refusal: "array_limit",
			observations: [],
			conflicts: [],
		});
	});

	it("keeps exact cap boundaries usable and refuses the next item", () => {
		const node = { "@type": "Organization", url: finalUrl, name: "Bound" };
		const cases = [
			[
				jsonld({
					...node,
					sameAs: Array(SITE_EXTRACTION.inputArrayItems).fill(
						"https://github.com/one",
					),
				}),
				jsonld({
					...node,
					sameAs: Array(SITE_EXTRACTION.inputArrayItems + 1).fill(
						"https://github.com/one",
					),
				}),
			],
			[
				jsonld(Array(SITE_EXTRACTION.organizationNodes).fill(node)),
				jsonld(Array(SITE_EXTRACTION.organizationNodes + 1).fill(node)),
			],
			[
				jsonld([node, ...Array(SITE_EXTRACTION.graphNodes - 2).fill(null)]),
				jsonld([node, ...Array(SITE_EXTRACTION.graphNodes - 1).fill(null)]),
			],
			[
				'<link rel="icon" href="/icon.ico">'.repeat(SITE_EXTRACTION.icons),
				'<link rel="icon" href="/icon.ico">'.repeat(SITE_EXTRACTION.icons + 1),
			],
			[
				'<meta property="og:site_name" content="Bound">'.repeat(
					SITE_EXTRACTION.headNodes,
				),
				'<meta property="og:site_name" content="Bound">'.repeat(
					SITE_EXTRACTION.headNodes + 1,
				),
			],
			[
				'<a href="https://github.com/one">Profile</a>'.repeat(
					SITE_EXTRACTION.candidates,
				),
				'<a href="https://github.com/one">Profile</a>'.repeat(
					SITE_EXTRACTION.candidates + 1,
				),
			],
			[
				'<a href="/nothing">No</a>'.repeat(SITE_EXTRACTION.anchors - 1) +
					'<a href="/pricing">Plans</a>',
				'<a href="/nothing">No</a>'.repeat(SITE_EXTRACTION.anchors) +
					'<a href="/pricing">Plans</a>',
			],
		];
		for (const [within, beyond] of cases) {
			expect(extract(within ?? "").observations.length).toBeGreaterThan(0);
			expect(extract(beyond ?? "")).toEqual({
				refusal: expect.any(String),
				observations: [],
				conflicts: [],
			});
		}
	});

	it("caps each conflict evidence list and all returned evidence without truncation", () => {
		const nodes = Array.from(
			{ length: SITE_EXTRACTION.conflictEvidence },
			(_, index) => ({
				"@type": "Organization",
				url: finalUrl,
				name: `Name ${index}`,
				description: `Description ${index}`,
				logo: `/logo${index}.png`,
				address: {
					addressLocality: `City ${index}`,
					addressRegion: `A${String.fromCharCode(65 + index)}`,
					addressCountry: `Country ${index}`,
				},
				telephone: `+140855501${String(index).padStart(2, "0")}`,
				email: `${SITE_EXTRACTION.roleMailboxes[index]}@example.com`,
			}),
		);
		const within = extract(jsonld(nodes));
		expect(within.observations).toEqual([]);
		expect(within.conflicts).toHaveLength(8);
		expect(
			within.conflicts.flatMap((conflict) => conflict.observations),
		).toHaveLength(SITE_EXTRACTION.outputEvidence);
		for (const conflict of within.conflicts)
			expect(conflict.observations).toHaveLength(
				SITE_EXTRACTION.conflictEvidence,
			);
		expect(
			extract(
				jsonld([
					...nodes,
					{ "@type": "Organization", url: finalUrl, name: "Late" },
				]),
			),
		).toEqual({ refusal: "evidence_limit", observations: [], conflicts: [] });
		expect(
			extract(
				jsonld(
					nodes.map((node, index) =>
						index === 0 ? { ...node, sameAs: "https://github.com/one" } : node,
					),
				),
			),
		).toEqual({ refusal: "evidence_limit", observations: [], conflicts: [] });
	});

	it.each(["", " ", "/assets/", "../assets/"])(
		"honors a single valid relative head base %j",
		(base) => {
			const page = "https://example.com/nested/page";
			const result = extractSiteObservations({
				html: `<base target="_blank"><base href="${base}"><link rel="icon" href="icon.ico"><a href="pricing">Plans</a>`,
				finalUrl: page,
				expectedDomain: "example.com",
			});
			const resolvedBase = new URL(base.trim(), page);
			expect(result.observations.map((item) => item.value)).toEqual([
				new URL("icon.ico", resolvedBase).href,
				new URL("pricing", resolvedBase).href,
			]);
		},
	);

	it("keeps HTML base resolution separate from JSON-LD binding and image resolution", () => {
		const result = extract(
			'<base href="https://other.example/assets/">' +
				jsonld({
					"@type": "Organization",
					url: "/company",
					"@id": finalUrl,
					name: "Unbound",
				}) +
				jsonld({ "@type": "Organization", url: finalUrl, logo: "logo.png" }),
		);
		expect(result.observations.map((item) => [item.field, item.value])).toEqual(
			[["logoUrl", "https://example.com/logo.png"]],
		);
	});

	it("keeps original phone canonical limitations explicit", () => {
		const result = extract(
			jsonld({
				"@type": "Organization",
				url: finalUrl,
				telephone: ["+14085550100", "+1 (408) 555-0100"],
			}),
		);
		expect(result.observations).toEqual([]);
		expect(result.conflicts).toHaveLength(1);
		expect(result.conflicts[0]?.observations.map((item) => item.value)).toEqual(
			["+14085550100", "+1 (408) 555-0100"],
		);
	});
});

describe("site observation review regressions", () => {
	it("uses all pinned Organization descendants and assigned ISO codes", () => {
		expect(SITE_EXTRACTION.organizationTypes).toHaveLength(167);
		expect(SITE_EXTRACTION.countryCodes).toHaveLength(249);
		for (const type of SITE_EXTRACTION.organizationTypes) {
			expect(
				extract(
					jsonld({
						"@type": `https://schema.org/${type}`,
						url: finalUrl,
						name: "Bound",
					}),
				).observations.map((item) => item.value),
			).toEqual(["Bound"]);
		}
		for (const code of SITE_EXTRACTION.countryCodes) {
			expect(
				extract(
					jsonld({
						"@type": "Organization",
						url: finalUrl,
						address: { addressCountry: code },
					}),
				).observations.find((item) => item.field === "countryCode")?.value,
			).toBe(code);
		}
	});

	it("reuses country name maps without new Intl lookups during extraction", () => {
		const lookup = spyOn(Intl.DisplayNames.prototype, "of").mockImplementation(
			() => {
				throw new Error("Country map must already exist");
			},
		);
		try {
			for (const country of ["United States", "US"]) {
				expect(
					extract(
						jsonld({
							"@type": "Organization",
							url: finalUrl,
							address: { addressCountry: country },
						}),
					).observations.find((item) => item.field === "countryCode")?.value,
				).toBe("US");
			}
			expect(lookup).not.toHaveBeenCalled();
		} finally {
			lookup.mockRestore();
		}
	});

	it("trims final and JSON-LD URL whitespace without changing source attribution", () => {
		const result = extractSiteObservations({
			html: jsonld({
				"@type": "Organization",
				url: ` ${finalUrl} `,
				name: "Bound",
				logo: " /logo.png ",
			}),
			finalUrl: ` ${finalUrl}\n`,
			expectedDomain: "example.com",
		});
		expect(
			result.observations.map((item) => [
				item.field,
				item.value,
				item.sourceUrl,
			]),
		).toEqual([
			["name", "Bound", finalUrl],
			["logoUrl", "https://example.com/logo.png", finalUrl],
		]);
	});

	it.each([
		"https://schema.org.evil.example/Organization",
		"evil:Organization",
		"https://schema.org/Person",
		"https://schema.org/Thing",
	])("refuses nonorganization or lookalike type %s", (type) => {
		expect(
			extract(jsonld({ "@type": type, url: finalUrl, name: "Wrong type" }))
				.observations,
		).toEqual([]);
	});

	it("refuses listed link hosts with multiple terminal dots", () => {
		for (const blocked of SITE_EXTRACTION.blockedHosts) {
			for (const suffix of ["..", "..."]) {
				const href = `https://sub.${blocked}${suffix}/image.png`;
				expect(
					extract(
						`<link rel="icon" href="${href}">${jsonld({ "@type": "Organization", url: finalUrl, logo: href })}`,
					),
				).toEqual({ observations: [], conflicts: [] });
			}
		}
	});

	it.each(["#company", "_:b0", "company", "/company", "//example.com/company"])(
		"refuses nonabsolute organization identifiers %s",
		(identifier) => {
			for (const key of ["url", "@id"]) {
				expect(
					extract(
						jsonld({
							"@type": "Organization",
							[key]: identifier,
							name: "Unbound",
						}),
					).observations,
				).toEqual([]);
			}
		},
	);

	it.each([
		"https://partner.example",
		"#company",
		"company",
		"javascript:bad",
		"",
		null,
		42,
	])(
		"does not let a same-site id rescue an invalid organization url %s",
		(url) => {
			expect(
				extract(
					jsonld({
						"@type": "Organization",
						"@id": `${finalUrl}#org`,
						url,
						name: "Not bound",
					}),
				).observations,
			).toEqual([]);
		},
	);

	it.each(["UK", "EU", "ZZ", "QO", "XK", "AC", "TA", "AA", " UK ", " eu "])(
		"refuses unassigned ISO country code %s",
		(country) => {
			expect(
				extract(
					jsonld({
						"@type": "Organization",
						url: finalUrl,
						address: { addressCountry: country },
					}),
				).observations,
			).toEqual([]);
		},
	);

	it.each([
		"Goa",
		"ne",
		"Ne",
		"nE",
		"nsw",
		"NsW",
		"Nebraska",
		"NEBRASKA",
		"N",
		"ABCD",
		" NE",
		"NE ",
		"NE\n",
		"N1",
		"N-E",
	])("refuses non-code addressRegion %j for stateCode", (addressRegion) => {
		const result = extract(
			jsonld({
				"@type": "Organization",
				url: finalUrl,
				address: { addressRegion },
			}),
		);
		expect(result).toEqual({ observations: [], conflicts: [] });
	});

	it.each(["NE", "NSW"])(
		"preserves uppercase addressRegion %s as stateCode",
		(addressRegion) => {
			const html = jsonld({
				"@type": "Organization",
				url: finalUrl,
				address: { addressRegion },
			});
			expect(extract(html)).toEqual({
				observations: [
					{
						field: "stateCode",
						value: addressRegion,
						kind: "site.jsonld",
						sourceUrl: finalUrl,
						locator: `html:0:${html.length};json:/address/addressRegion`,
					},
				],
				conflicts: [],
			});
		},
	);

	it.each(["GB", "US", "AX", "BQ", "SS"])(
		"accepts assigned ISO country code %s",
		(code) => {
			expect(
				extract(
					jsonld({
						"@type": "Organization",
						url: finalUrl,
						address: { addressCountry: code },
					}),
				).observations.find((item) => item.field === "countryCode")?.value,
			).toBe(code);
		},
	);

	it.each([
		"RoofingContractor",
		"HVACBusiness",
		"HomeAndConstructionBusiness",
		"OnlineStore",
		"WorkersUnion",
		"FundingAgency",
	])("accepts Organization descendant %s and qualified equivalents", (type) => {
		for (const qualified of [
			type,
			`https://schema.org/${type}`,
			`http://schema.org/${type}`,
			`schema:${type}`,
		]) {
			expect(
				extract(
					jsonld({ "@type": qualified, url: finalUrl, name: "Declared" }),
				).observations.map((item) => item.value),
			).toEqual(["Declared"]);
		}
	});

	it("bounds organization processing across all blocks on a synthetic large page", () => {
		const nodes = Array.from({ length: 400 }, () => ({
			"@type": "Organization",
			url: finalUrl,
			address: { addressCountry: "Nowhereland" },
		}));
		const html = jsonld(nodes).repeat(32);
		const started = performance.now();
		const result = extract(html);
		expect(performance.now() - started).toBeLessThan(1500);
		expect(result).toEqual({
			refusal: "structural_limit",
			observations: [],
			conflicts: [],
		});
	});

	it("applies the organization cap across block boundaries", () => {
		const limit = SITE_EXTRACTION.organizationNodes;
		expect(limit).toBeGreaterThan(0);
		const first = {
			"@type": "Organization",
			url: finalUrl,
			name: "Within cap",
		};
		const last = jsonld({
			"@type": "Organization",
			url: finalUrl,
			name: "Beyond cap",
		});
		expect(
			extract(
				jsonld(Array.from({ length: Number(limit) }, () => first)) + last,
			).observations.map((item) => item.value),
		).toEqual([]);
	});

	it("chooses 32 over 16 and an unsized apple icon while ranking dark icons separately", () => {
		const result = extract(
			'<link rel="icon" sizes="16x16" href="/16.png"><link rel="icon" sizes="16x16 32x32" href="/32.png"><link rel="apple-touch-icon" href="/apple.png"><link rel="icon" sizes="64x64" href="/dark64.png" media="(prefers-color-scheme: dark)"><link rel="icon" sizes="32x32" href="/dark32.png" media="(prefers-color-scheme: dark)">',
		);
		expect(result.observations.map((item) => [item.field, item.value])).toEqual(
			[
				["iconUrl", "https://example.com/32.png"],
				["iconDarkUrl", "https://example.com/dark64.png"],
			],
		);
		expect(result.conflicts).toEqual([]);
	});

	it("keeps equally ranked distinct icon hrefs conflicting, including query differences", () => {
		for (const href of ["/other.png", "/icon.png?v=2"]) {
			const result = extract(
				`<link rel="icon" sizes="32x32" href="/icon.png?v=1"><link rel="icon" sizes="32x32" href="${href}"><link rel="icon" sizes="16x16" href="/small.png">`,
			);
			expect(result.observations).toEqual([]);
			expect(
				result.conflicts.map((item) => [item.field, item.observations.length]),
			).toEqual([["iconUrl", 2]]);
		}
	});

	it("removes bidi format characters and preserves joined emoji", () => {
		const name =
			"Good\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069 Company 👩‍🔧";
		expect(
			extract(
				jsonld({ "@type": "Organization", url: finalUrl, name }),
			).observations.map((item) => item.value),
		).toEqual(["Good Company 👩‍🔧"]);
		expect(
			extract(
				`<meta property="og:site_name" content="${name}">`,
			).observations.map((item) => item.value),
		).toEqual(["Good Company 👩‍🔧"]);
	});

	it("trims outer URL whitespace but refuses embedded whitespace and controls", () => {
		expect(
			extract(
				'<head><link rel="icon" href=" https://example.com/icon.png "></head><body><a href=" \n/pricing	 ">Plans</a></body>',
			).observations.map((item) => [item.field, item.value]),
		).toEqual([
			["iconUrl", "https://example.com/icon.png"],
			["pricingUrl", "https://example.com/pricing"],
		]);
		for (const href of ["/pri cing", "/pri\tcing", "/pri\u202ecing"])
			expect(extract(`<a href="${href}">Plans</a>`).observations).toEqual([]);
	});

	it("drops personal mailboxes from JSON-LD and mailto under plan 2.4", () => {
		for (const mailbox of ["jane", "jane.doe", "owner"]) {
			expect(
				extract(
					`${jsonld({
						"@type": "Organization",
						url: finalUrl,
						email: `${mailbox}@example.com`,
						contactPoint: { email: `${mailbox}@example.com` },
					})}<a href="mailto:${mailbox}@example.com">Email</a>`,
				).observations,
			).toEqual([]);
		}
	});

	it("dereferences exact JSON pointers across CRLF, emoji and multiple blocks", () => {
		const html = `\uFEFF<!doctype html>\r\n<p>😀</p>\r\n${jsonld({ "@type": "Organization", url: finalUrl, name: "One" })}\r\n${jsonld({ "@graph": [{ "@type": "Organization", url: finalUrl, description: "Two" }] })}`;
		const result = extract(html);
		expect(result.observations).toHaveLength(2);
		expect(result.conflicts).toEqual([]);
		for (const observation of result.observations) {
			const match = /^html:(\d+):(\d+);json:(.*)$/.exec(observation.locator);
			expect(match).not.toBeNull();
			const block = html.slice(Number(match?.[1]), Number(match?.[2]));
			let source: unknown = JSON.parse(
				block.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, ""),
			);
			for (const token of (match?.[3] ?? "").slice(1).split("/"))
				source = Reflect.get(
					Object(source),
					token.replace(/~1/g, "/").replace(/~0/g, "~"),
				);
			expect(source).toBe(observation.value);
		}
	});
});

describe("site observations", () => {
	it.each(fixtures)("extracts the synthetic $case fixture", (fixture) => {
		const result = extractSiteObservations({
			html: fixture.html,
			finalUrl,
			expectedDomain: "example.com",
		});
		expect(
			JSON.stringify(
				result.observations.map((item) => [item.field, item.value]).sort(),
			),
		).toBe(JSON.stringify(Object.entries(fixture.fields).sort()));
		expect(result.conflicts.map((item) => item.field).join(",")).toBe(
			fixture.conflicts.join(","),
		);
		for (const item of result.observations) {
			expect(item.kind).toBe("site.jsonld");
			expect(item.sourceUrl).toBe(finalUrl);
			const match = /^html:(\d+):(\d+);json:(\/.*)$/.exec(item.locator);
			expect(match).not.toBeNull();
			const script = fixture.html.slice(Number(match?.[1]), Number(match?.[2]));
			expect(script).toContain("application/ld+json");
			const body = script
				.replace(/^<script[^>]*>/, "")
				.replace(/<\/script>$/, "");
			let source: unknown = JSON.parse(body);
			for (const token of (match?.[3] ?? "").slice(1).split("/")) {
				const key = token.replace(/~1/g, "/").replace(/~0/g, "~");
				expect(source).not.toBeNull();
				expect(source).toEqual(expect.any(Object));
				source = Reflect.get(Object(source), key);
			}
			expect(source).toEqual(expect.any(String));
			const raw = String(source);
			if (item.field.endsWith("Url")) {
				expect(new URL(raw, finalUrl).href).toBe(new URL(item.value).href);
			} else if (item.field === "country" && /^[A-Z]{2}$/.test(raw)) {
				expect(new Intl.DisplayNames(["en"], { type: "region" }).of(raw)).toBe(
					item.value,
				);
			} else if (item.field === "countryCode" && raw.length !== 2) {
				expect(
					new Intl.DisplayNames(["en"], { type: "region" }).of(item.value),
				).toBe(raw);
			} else {
				expect(
					raw
						.replace(/\p{Cc}/gu, "")
						.replace(/\s+/g, " ")
						.trim(),
				).toBe(item.value);
			}
		}
	});
	it("extracts metadata from head tags with decoded attributes", () => {
		const html = `<head><meta property="og:site_name" content="Meta &amp; Company"><meta name="description" content="Plain description"><meta property="og:description" content="Fallback description"><link rel="icon" href="/icon.png" sizes="32x32"><link rel="icon" href="/dark.svg" media="(prefers-color-scheme: dark)"><meta name="theme-color" content="#12abEF"><meta property="og:image" content="/share.png"></head><body><meta name="description" content="Not head metadata"></body>`;
		const result = extractSiteObservations({
			html,
			finalUrl,
			expectedDomain: "example.com",
		});
		expect(
			result.observations.map(({ field, value, kind }) => ({
				field,
				value,
				kind,
			})),
		).toEqual([
			{ field: "name", value: "Meta & Company", kind: "site.meta" },
			{ field: "description", value: "Plain description", kind: "site.meta" },
			{
				field: "iconUrl",
				value: "https://example.com/icon.png",
				kind: "site.meta",
			},
			{
				field: "iconDarkUrl",
				value: "https://example.com/dark.svg",
				kind: "site.meta",
			},
			{ field: "brandColor", value: "#12abEF", kind: "site.theme" },
		]);
		for (const item of result.observations) {
			const match = /^html:(\d+):(\d+)$/.exec(item.locator);
			expect(match).not.toBeNull();
			expect(html.slice(Number(match?.[1]), Number(match?.[2]))).toMatch(
				/^<(meta|link)\s/,
			);
		}
	});

	it("extracts exact navigation, company profiles and role contact links", () => {
		const html = `<base href="https://example.com/"><a href="/en/pricing/">Pricing</a><a href="/en/careers">Careers</a><a href="https://linkedin.com/company/example/">Company</a><a href="https://x.com/example?lang=en">Social</a><a href="https://github.com/example">Code</a><a href="mailto:sales@example.com">Sales</a><a href="tel:+14025550100">Phone</a><template><a href="https://github.com/not-real">Inert</a></template>`;
		const result = extractSiteObservations({
			html,
			finalUrl,
			expectedDomain: "example.com",
		});
		expect(
			result.observations.map(({ field, value, kind }) => ({
				field,
				value,
				kind,
			})),
		).toEqual([
			{ field: "phone", value: "+14025550100", kind: "site.anchor" },
			{ field: "email", value: "sales@example.com", kind: "site.anchor" },
			{
				field: "linkedinUrl",
				value: "https://linkedin.com/company/example/",
				kind: "site.anchor",
			},
			{
				field: "twitterUrl",
				value: "https://x.com/example?lang=en",
				kind: "site.anchor",
			},
			{
				field: "githubUrl",
				value: "https://github.com/example",
				kind: "site.anchor",
			},
			{
				field: "pricingUrl",
				value: "https://example.com/en/pricing/",
				kind: "site.nav",
			},
			{
				field: "careersUrl",
				value: "https://example.com/en/careers",
				kind: "site.nav",
			},
		]);
		expect(result.conflicts).toEqual([]);
	});

	it("uses JSON-LD over metadata and leaves strongest-kind conflicts empty", () => {
		const html = `<meta property="og:site_name" content="Fallback"><script type="application/ld+json">[{"@type":"Organization","url":"https://example.com","name":"First"},{"@type":"Organization","url":"https://example.com","name":"Second"}]</script>`;
		const result = extractSiteObservations({
			html,
			finalUrl,
			expectedDomain: "example.com",
		});
		expect(result.observations).toEqual([]);
		expect(
			result.conflicts.map(({ field, kind }) => ({ field, kind })),
		).toEqual([{ field: "name", kind: "site.jsonld" }]);
	});

	it.each([
		"javascript:alert(1)",
		"data:image/png;base64,AAAA",
		"file:///etc/passwd",
		"ftp://example.com/logo.png",
		"https://user:pass@example.com/logo.png",
		"https://example.com:444/logo.png",
		"https://baidu.com/logo.png",
		"https://sub.baidu.com/logo.png",
		"https://BAIDU.COM./logo.png",
		"https://weixin.qq.com/logo.png",
		"https://douyin.com/logo.png",
		"https://tiktok.com/logo.png",
	])("refuses an unsafe image URL %s", (value) => {
		const html = `<script type="application/ld+json">${JSON.stringify({ "@type": "Organization", url: finalUrl, logo: value })}</script>`;
		expect(
			extractSiteObservations({ html, finalUrl, expectedDomain: "example.com" })
				.observations,
		).toEqual([]);
	});

	it.each([
		"https://linkedin.com/in/person",
		"https://linkedin.com/sharing/share-offsite?url=example.com",
		"https://linkedin.com/company/example/posts",
		"https://linkedin.com.evil.example/company/example",
		"https://x.com/intent/post",
		"https://x.com/share",
		"https://x.com/i",
		"https://x.com/example/status/123",
		"https://github.com/example/repository",
		"https://github.com/users/person",
		"https://github.com/features",
		"https://github.com/topics",
	])("refuses personal, share, reserved and non-profile paths %s", (href) => {
		const html = `<a href="${href}">Link</a><script type="application/ld+json">${JSON.stringify({ "@type": "Organization", url: finalUrl, sameAs: href })}</script>`;
		expect(
			extractSiteObservations({ html, finalUrl, expectedDomain: "example.com" })
				.observations,
		).toEqual([]);
	});

	it.each([
		"mailto:person@example.com",
		"mailto:sales@other.example",
		"mailto:sales@example.com?subject=Hello",
		"mailto:%ZZ",
		"tel:javascript:alert(1)",
		"tel:123",
		"tel:+14025550100?x=y",
	])("refuses unsafe or personal contact links %s", (href) => {
		expect(
			extractSiteObservations({
				html: `<a href="${href}">Contact</a>`,
				finalUrl,
				expectedDomain: "example.com",
			}).observations,
		).toEqual([]);
	});

	it.each([
		"https://other.example/",
		"https://example.com.evil.example/",
		"javascript:alert(1)",
		"https://user:pass@example.com/",
	])("refuses a bad final page URL %s", (url) => {
		expect(
			extractSiteObservations({
				html: '<meta property="og:site_name" content="Company">',
				finalUrl: url,
				expectedDomain: "example.com",
			}),
		).toEqual({ refusal: expect.any(String), observations: [], conflicts: [] });
	});

	it("rejects every listed platform and its subdomains without banning a TLD", () => {
		for (const blocked of SITE_EXTRACTION.blockedHosts) {
			for (const hostname of [
				blocked,
				`sub.${blocked}`,
				`${blocked}.`,
				`${blocked}..`,
				`sub.${blocked}...`,
			]) {
				expect(
					extractSiteObservations({
						html: '<meta property="og:site_name" content="Company">',
						finalUrl: `https://${hostname}/`,
						expectedDomain: hostname,
					}).observations,
				).toEqual([]);
			}
		}
		expect(
			extractSiteObservations({
				html: '<meta property="og:site_name" content="Company">',
				finalUrl: "https://example.cn/",
				expectedDomain: "example.cn",
			}).observations.map((item) => item.value),
		).toEqual(["Company"]);
	});

	it("drops conflicting profiles but collapses canonical URL variants", () => {
		const agreed = extractSiteObservations({
			html: '<a href="http://www.twitter.com/Example/">One</a><a href="https://x.com/example?lang=en">Same</a>',
			finalUrl,
			expectedDomain: "example.com",
		});
		expect(agreed.observations.map((item) => item.value)).toEqual([
			"http://www.twitter.com/Example/",
		]);
		const conflict = extractSiteObservations({
			html: '<a href="https://github.com/first">One</a><a href="https://github.com/second">Other</a>',
			finalUrl,
			expectedDomain: "example.com",
		});
		expect(conflict.observations).toEqual([]);
		expect(
			conflict.conflicts.map(({ field, kind, observations }) => ({
				field,
				kind,
				values: observations.map((item) => item.value),
			})),
		).toEqual([
			{
				field: "githubUrl",
				kind: "site.anchor",
				values: ["https://github.com/first", "https://github.com/second"],
			},
		]);
	});

	it("prefers declared profiles and supports metadata and job-board fallbacks", () => {
		const html =
			'<meta property="og:description" content="Fallback"><link rel="apple-touch-icon" href="/apple.png"><a href="https://jobs.lever.co/example">Jobs</a><a href="https://x.com/weak">Social</a><script type="application/ld+json">{"@type":"Organization","url":"https://example.com","sameAs":"https://x.com/declared"}</script>';
		expect(
			extractSiteObservations({
				html,
				finalUrl,
				expectedDomain: "example.com",
			}).observations.map(({ field, value, kind }) => ({ field, value, kind })),
		).toEqual([
			{ field: "description", value: "Fallback", kind: "site.meta" },
			{
				field: "iconUrl",
				value: "https://example.com/apple.png",
				kind: "site.meta",
			},
			{
				field: "twitterUrl",
				value: "https://x.com/declared",
				kind: "site.jsonld",
			},
			{
				field: "careersUrl",
				value: "https://jobs.lever.co/example",
				kind: "site.anchor",
			},
		]);
	});

	it("keeps exact path segments and refuses near matches and off-site navigation", () => {
		const html =
			'<a href="/pricing-guide">No</a><a href="/jobs/apply">No</a><a href="https://other.example/pricing">No</a><a href="https://other.example/jobs">No</a><meta name="theme-color" content="#abc">';
		expect(
			extractSiteObservations({ html, finalUrl, expectedDomain: "example.com" })
				.observations,
		).toEqual([]);
	});

	it("rejects oversize fields instead of manufacturing truncated values", () => {
		for (const field of ["name", "description"] as const) {
			const html = `<script type="application/ld+json">${JSON.stringify({ "@type": "Organization", url: finalUrl, [field]: "a".repeat(SITE_EXTRACTION.fieldLengths[field] + 1) })}</script>`;
			expect(
				extractSiteObservations({
					html,
					finalUrl,
					expectedDomain: "example.com",
				}).observations,
			).toEqual([]);
		}
		const html = `<link rel="icon" href="https://example.com/${"a".repeat(SITE_EXTRACTION.fieldLengths.iconUrl)}">`;
		expect(
			extractSiteObservations({ html, finalUrl, expectedDomain: "example.com" })
				.observations,
		).toEqual([]);
	});

	it("enforces document, block, graph and anchor caps", () => {
		const extract = (html: string) =>
			extractSiteObservations({ html, finalUrl, expectedDomain: "example.com" })
				.observations;
		expect(
			extract(
				`<meta property="og:site_name" content="No">${"a".repeat(SITE_EXTRACTION.documentBytes)}`,
			),
		).toEqual([]);
		expect(
			extract(
				`<script type="application/ld+json">${" ".repeat(SITE_EXTRACTION.jsonldBytes)}{"@type":"Organization","url":"https://example.com","name":"No"}</script>`,
			),
		).toEqual([]);
		const declared =
			'{"@type":"Organization","url":"https://example.com","name":"No"}';
		expect(
			extract(
				`${'<script type="application/ld+json">{}</script>'.repeat(SITE_EXTRACTION.jsonldBlocks)}<script type="application/ld+json">${declared}</script>`,
			),
		).toEqual([]);
		expect(
			extract(
				`<script type="application/ld+json">${"[".repeat(SITE_EXTRACTION.graphDepth + 1)}${declared}${"]".repeat(SITE_EXTRACTION.graphDepth + 1)}</script>`,
			),
		).toEqual([]);
		expect(
			extract(
				`${'<a href="/nothing">No</a>'.repeat(SITE_EXTRACTION.anchors)}<a href="/plans">No</a>`,
			),
		).toEqual([]);
	});

	it("returns the same source-bound result without fetch or clock access", () => {
		const forbidden = () => {
			throw new Error("Network forbidden");
		};
		const network = spyOn(globalThis, "fetch").mockImplementation(
			Object.assign(forbidden, { preconnect: forbidden }),
		);
		const clock = spyOn(Date, "now").mockImplementation(() => {
			throw new Error("Clock forbidden");
		});
		try {
			const input = {
				html: '<meta property="og:site_name" content="Company">',
				finalUrl,
				expectedDomain: "example.com",
			};
			expect(extractSiteObservations(input)).toEqual(
				extractSiteObservations(input),
			);
			expect(network).not.toHaveBeenCalled();
			expect(clock).not.toHaveBeenCalled();
		} finally {
			network.mockRestore();
			clock.mockRestore();
		}
	});

	it("selects the largest declared icon size across icon and apple links", () => {
		const html =
			'<link rel="icon" href="/icon.png" sizes="32x32"><link rel="apple-touch-icon" href="/apple.png" sizes="180x180">';
		const result = extractSiteObservations({
			html,
			finalUrl,
			expectedDomain: "example.com",
		});
		expect(
			result.observations.map(({ field, value }) => ({ field, value })),
		).toEqual([{ field: "iconUrl", value: "https://example.com/apple.png" }]);
		expect(result.conflicts).toEqual([]);
	});

	it("reads a qualified Organization type and an object graph", () => {
		const html =
			'<script type="application/ld+json">{"@graph":{"@type":"https://schema.org/Organization","@id":"https://example.com/#company","name":"Qualified Company"}}</script>';
		expect(
			extractSiteObservations({
				html,
				finalUrl,
				expectedDomain: "example.com",
			}).observations.map(({ field, value, locator }) => ({
				field,
				value,
				locator,
			})),
		).toEqual([
			{
				field: "name",
				value: "Qualified Company",
				locator: `html:0:${html.length};json:/@graph/name`,
			},
		]);
	});

	it("anchors contactPoint arrays and removes text controls without inferring fields", () => {
		const declared = {
			"@type": "Organization",
			url: finalUrl,
			name: "  Control\u0000 Company  ",
			description: "One  \n two",
			logo: { url: "/nested-logo.png" },
			contactPoint: [
				{ email: "support@example.com", telephone: "+14025550100" },
			],
			industry: "Not inferred",
			logoDarkUrl: "/dark.png",
		};
		const html = `<script type="application/ld+json">${JSON.stringify(declared)}</script>`;
		const result = extractSiteObservations({
			html,
			finalUrl,
			expectedDomain: "example.com",
		});
		expect(
			result.observations.map(({ field, value }) => ({ field, value })),
		).toEqual([
			{ field: "name", value: "Control Company" },
			{ field: "description", value: "One two" },
			{ field: "logoUrl", value: "https://example.com/nested-logo.png" },
			{ field: "phone", value: "+14025550100" },
			{ field: "email", value: "support@example.com" },
		]);
		expect(
			result.observations.find((item) => item.field === "phone")?.locator,
		).toBe(`html:0:${html.length};json:/contactPoint/0/telephone`);
	});

	it("extracts a bound organization with a source locator", () => {
		const html =
			'<script type="application/ld+json">{"@type":"Organization","url":"https://example.com","name":"Fixture Company"}</script>';
		expect(
			extractSiteObservations({
				html,
				finalUrl,
				expectedDomain: "example.com",
			}),
		).toEqual({
			observations: [
				{
					field: "name",
					value: "Fixture Company",
					kind: "site.jsonld",
					sourceUrl: finalUrl,
					locator: `html:0:${html.length};json:/name`,
				},
			],
			conflicts: [],
		});
	});
});
