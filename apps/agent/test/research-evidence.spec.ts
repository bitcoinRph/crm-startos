import { describe, expect, it } from "bun:test";
import { verifyResearchEvidence } from "../agent/lib/research-evidence";
import { RESEARCH_EVIDENCE as LIMIT } from "../agent/lib/research-evidence-config";

const page = {
	id: "P1",
	url: "https://aster.test/",
	markdown: "# Aster\nAster builds software for banks.",
};
const pages = [page];
const quote = {
	page: "P1",
	url: page.url,
	quote: "Aster builds software for banks.",
};
const empty = {
	positioning: null,
	pricingModel: null,
	targetCustomer: null,
	notableCustomers: [],
	recentNews: [],
};

describe("offline research evidence", () => {
	it("keeps a source-quoted paraphrase in the existing brief shape", () => {
		const result = verifyResearchEvidence(pages, {
			positioning: { text: "Aster sells software to banks.", quotes: [quote] },
		});
		expect(result.brief).toEqual({
			...empty,
			positioning: "Aster sells software to banks.",
		});
	});
	it.each(["separate citations", "one citation", "uncited captured sentence"])(
		"drops an affirmative claim with an explicit opposing sentence: %s",
		(mode) => {
			const negative = "Aster does not build software for banks.";
			const markdown = `${quote.quote} ${negative}`;
			const quotes =
				mode === "one citation"
					? [{ ...quote, quote: markdown }]
					: mode === "separate citations"
						? [quote, { ...quote, quote: negative }]
						: [quote];
			const result = verifyResearchEvidence([{ ...page, markdown }], {
				positioning: { text: "Aster sells software to banks.", quotes },
			});
			expect(result.brief.positioning).toBeNull();
		},
	);
	it("drops a negative claim when the captured source also explicitly affirms it", () => {
		const negative = "Aster does not build software for banks.";
		const result = verifyResearchEvidence(
			[
				{
					...page,
					markdown: `${negative} Aster does build software for banks.`,
				},
			],
			{
				positioning: {
					text: negative,
					quotes: [{ ...quote, quote: negative }],
				},
			},
		);
		expect(result.brief.positioning).toBeNull();
	});
	it("requires the exact quote on its cited page and matching source URL", () => {
		const other = {
			id: "P2",
			url: "https://aster.test/pricing",
			markdown: "Aster offers plans for small banks.",
		};
		for (const bad of [
			{ ...quote, page: "P9" },
			{ ...quote, page: "P2" },
			{ ...quote, url: other.url },
			{ ...quote, quote: "Aster builds flying cars for banks." },
		]) {
			const result = verifyResearchEvidence([...pages, other], {
				positioning: { text: "Aster sells software to banks.", quotes: [bad] },
			});
			expect(result.brief.positioning).toBeNull();
		}
	});
	it("rejects token-like text and oversized page or claim", () => {
		for (const poisoned of [
			[
				{
					...page,
					markdown: `${page.markdown} synthetic-private-token-not-a-real-credential`,
				},
			],
			[{ ...page, markdown: "x".repeat(65537) + page.markdown }],
			Array.from({ length: 9 }, (_, i) => ({ ...page, id: `P${i + 1}` })),
		]) {
			const result = verifyResearchEvidence(poisoned, {
				positioning: {
					text: "Aster sells software to banks.",
					quotes: [quote],
				},
			});
			expect(result.brief.positioning).toBeNull();
		}
		const result = verifyResearchEvidence(pages, {
			positioning: {
				text: `Aster sells software to banks. ${"x".repeat(1100)}`,
				quotes: [quote],
			},
		});
		expect(result.brief.positioning).toBeNull();
	});
	it("drops unrelated adjacent text and unsupported names, numbers, and negation", () => {
		const mixedPage = {
			...page,
			markdown: "Aster builds software for banks. Nimbus serves hospitals.",
		};
		const mixed = [mixedPage];
		for (const text of [
			"Aster serves hospitals.",
			"Aster sells software to Vega banks.",
			"Aster sells software to 500 banks.",
			"Aster does not build software for banks.",
		]) {
			const result = verifyResearchEvidence(mixed, {
				positioning: {
					text,
					quotes: [{ ...quote, quote: mixedPage.markdown }],
				},
			});
			expect(result.brief.positioning).toBeNull();
		}
	});
	it("checks each of the five existing fields and drops invalid list items independently", () => {
		const source = [
			{
				...page,
				markdown:
					"Aster builds software for banks. Banks pay $40 per seat. Aster serves banks. Orion uses Aster software. Aster launched a new banking tool in 2026.",
			},
		];
		const result = verifyResearchEvidence(source, {
			positioning: {
				text: "Aster sells software to banks.",
				quotes: [{ ...quote, quote: "Aster builds software for banks." }],
			},
			pricingModel: {
				text: "Banks pay $40 per seat.",
				quotes: [{ ...quote, quote: "Banks pay $40 per seat." }],
			},
			targetCustomer: {
				text: "Aster serves banks.",
				quotes: [{ ...quote, quote: "Aster serves banks." }],
			},
			notableCustomers: [
				{
					name: "Orion",
					quote: { ...quote, quote: "Orion uses Aster software." },
				},
				{
					name: "Vega",
					quote: { ...quote, quote: "Orion uses Aster software." },
				},
			],
			recentNews: [
				{
					text: "Aster launched a new banking tool in 2026.",
					quote: {
						...quote,
						quote: "Aster launched a new banking tool in 2026.",
					},
				},
				{
					text: "Aster launched a new banking tool in 2027.",
					quote: {
						...quote,
						quote: "Aster launched a new banking tool in 2026.",
					},
				},
			],
		});
		expect(result.brief).toEqual({
			positioning: "Aster sells software to banks.",
			pricingModel: "Banks pay $40 per seat.",
			targetCustomer: "Aster serves banks.",
			notableCustomers: ["Orion"],
			recentNews: ["Aster launched a new banking tool in 2026."],
		});
	});
	it("drops malformed list items without discarding independent evidence", () => {
		const source = [
			{
				...page,
				markdown: "Orion uses Aster software. Aster builds software for banks.",
			},
		];
		const result = verifyResearchEvidence(source, {
			positioning: { text: "Aster sells software to banks.", quotes: [quote] },
			notableCustomers: [
				{
					name: "Orion",
					quote: { ...quote, quote: "Orion uses Aster software." },
				},
				{ name: 123, quote: { ...quote, quote: "Orion uses Aster software." } },
			],
		} as never);
		expect(result.brief.positioning).toBe("Aster sells software to banks.");
		expect(result.brief.notableCustomers).toEqual(["Orion"]);
	});
	it("drops a customer name when a captured sentence explicitly negates it", () => {
		const positive = "Orion uses Aster software.";
		const result = verifyResearchEvidence(
			[{ ...page, markdown: `${positive} Orion does not use Aster software.` }],
			{
				notableCustomers: [
					{ name: "Orion", quote: { ...quote, quote: positive } },
				],
			},
		);
		expect(result.brief.notableCustomers).toEqual([]);
	});
	it("drops news when a captured sentence explicitly negates the same claim", () => {
		const positive = "Aster launched a new banking tool in 2026.";
		const result = verifyResearchEvidence(
			[
				{
					...page,
					markdown: `${positive} Aster never launched a new banking tool in 2026.`,
				},
			],
			{
				recentNews: [{ text: positive, quote: { ...quote, quote: positive } }],
			},
		);
		expect(result.brief.recentNews).toEqual([]);
	});
	it("requires each customer name as a contiguous quoted name", () => {
		const source = [{ ...page, markdown: "Orion uses Aster software." }];
		const citation = { ...quote, quote: source[0]?.markdown ?? "" };
		const result = verifyResearchEvidence(source, {
			notableCustomers: [
				{ name: "Aster Orion", quote: citation },
				{ name: "Orion", quote: citation },
			],
		});
		expect(result.brief.notableCustomers).toEqual(["Orion"]);
	});
	it.each(["absent quote", "wrong page"])(
		"rejects lexical matches without exact page membership: %s",
		(mode) => {
			const other = {
				id: "P2",
				url: "https://aster.test/other",
				markdown: "Nimbus builds software for banks.",
			};
			const evidence =
				mode === "wrong page"
					? { ...quote, page: other.id, url: other.url }
					: { ...quote, quote: "Aster sells software to banks." };
			const result = verifyResearchEvidence([...pages, other], {
				positioning: {
					text: "Aster sells software to banks.",
					quotes: [evidence],
				},
			});
			expect(result.brief.positioning).toBeNull();
		},
	);
	it("rejects an affirmative claim from a negative source sentence", () => {
		const markdown = "Aster does not build software for banks.";
		const result = verifyResearchEvidence([{ ...page, markdown }], {
			positioning: {
				text: "Aster sells software to banks.",
				quotes: [{ ...quote, quote: markdown }],
			},
		});
		expect(result.brief.positioning).toBeNull();
	});
	it("requires an exact currency literal despite matching words and digits", () => {
		const markdown = "Banks pay €40 per seat.";
		const result = verifyResearchEvidence([{ ...page, markdown }], {
			pricingModel: {
				text: "Banks pay $40 per seat.",
				quotes: [{ ...quote, quote: markdown }],
			},
		});
		expect(result.brief.pricingModel).toBeNull();
	});
	it.each(["A B C", "Aster Corporation"])(
		"requires both minimum quote bounds: %s",
		(markdown) => {
			const result = verifyResearchEvidence([{ ...page, markdown }], {
				positioning: {
					text: markdown,
					quotes: [{ ...quote, quote: markdown }],
				},
			});
			expect(result.brief.positioning).toBeNull();
		},
	);
	it.each([0, 1])("enforces the UTF-8 page boundary plus %s byte", (extra) => {
		const base = `${page.markdown}\n`;
		const remaining = LIMIT.pageBytes - Buffer.byteLength(base);
		const markdown =
			base +
			"é ".repeat(Math.floor(remaining / 3)) +
			" ".repeat((remaining % 3) + extra);
		expect(Buffer.byteLength(markdown)).toBe(LIMIT.pageBytes + extra);
		const result = verifyResearchEvidence([{ ...page, markdown }], {
			positioning: { text: "Aster sells software to banks.", quotes: [quote] },
		});
		expect(result.brief.positioning).toBe(
			extra ? null : "Aster sells software to banks.",
		);
	});
	it.each([0, 1])("enforces the aggregate boundary plus %s byte", (extra) => {
		const first = {
			...page,
			markdown:
				page.markdown +
				" ".repeat(LIMIT.pageBytes - Buffer.byteLength(page.markdown)),
		};
		const second = {
			id: "P2",
			url: "https://aster.test/second",
			markdown: " ".repeat(LIMIT.totalBytes - LIMIT.pageBytes),
		};
		const sources = [first, second];
		if (extra)
			sources.push({
				id: "P3",
				url: "https://aster.test/third",
				markdown: "a",
			});
		expect(
			sources.every(
				(source) => Buffer.byteLength(source.markdown) <= LIMIT.pageBytes,
			),
		).toBe(true);
		expect(
			sources.reduce(
				(sum, source) => sum + Buffer.byteLength(source.markdown),
				0,
			),
		).toBe(LIMIT.totalBytes + extra);
		const result = verifyResearchEvidence(sources, {
			positioning: { text: "Aster sells software to banks.", quotes: [quote] },
		});
		expect(result.brief.positioning).toBe(
			extra ? null : "Aster sells software to banks.",
		);
	});
	it.each(["bearer", "api_key", "secret", "access-token", "a".repeat(32)])(
		"drops sources containing a token marker outside the quote: %s",
		(marker) => {
			const result = verifyResearchEvidence(
				[{ ...page, markdown: `${page.markdown}\n${marker}` }],
				{
					positioning: {
						text: "Aster sells software to banks.",
						quotes: [quote],
					},
				},
			);
			expect(result.brief).toEqual(empty);
		},
	);
	it("normalizes NFC and whitespace without folding case or punctuation", () => {
		const markdown = "Cafe\u0301   builds\nsoftware for banks.";
		const result = verifyResearchEvidence([{ ...page, markdown }], {
			positioning: {
				text: "Café sells software to banks.",
				quotes: [{ ...quote, quote: "Café builds software for banks." }],
			},
		});
		expect(result.brief.positioning).toBe("Café sells software to banks.");
		for (const altered of [
			"CAFÉ builds software for banks.",
			"Café builds software for banks!",
		]) {
			expect(
				verifyResearchEvidence([{ ...page, markdown }], {
					positioning: {
						text: "Café sells software to banks.",
						quotes: [{ ...quote, quote: altered }],
					},
				}).brief.positioning,
			).toBeNull();
		}
	});
	it("rejects a page list with unrelated origin or duplicate source identity", () => {
		const second = {
			id: "P2",
			url: "https://other.test/",
			markdown: "Orion serves hospitals.",
		};
		for (const sources of [
			[...pages, second],
			[...pages, { ...page, markdown: "Other text." }],
		]) {
			const result = verifyResearchEvidence(sources, {
				positioning: {
					text: "Aster sells software to banks.",
					quotes: [quote],
				},
			});
			expect(result.brief.positioning).toBeNull();
		}
	});
});
