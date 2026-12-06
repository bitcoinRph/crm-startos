import { z } from "zod";
import { RESEARCH_EVIDENCE as LIMIT } from "./research-evidence-config";

const citation = z.strictObject({
	page: z.string().regex(/^P[1-8]$/),
	url: z.string().max(2048),
	quote: z.string().min(1).max(LIMIT.quoteLength),
});
const prose = z.strictObject({
	text: z.string().trim().min(1).max(LIMIT.textLength),
	quotes: z.array(citation).min(1).max(LIMIT.quotes),
});
const listItem = z.strictObject({
	name: z.string().trim().min(1).max(LIMIT.textLength),
	quote: citation,
});
const newsItem = z.strictObject({
	text: z.string().trim().min(1).max(LIMIT.textLength),
	quote: citation,
});

export const researchClaims = z.strictObject({
	positioning: z.unknown().optional(),
	pricingModel: z.unknown().optional(),
	targetCustomer: z.unknown().optional(),
	notableCustomers: z.unknown().optional(),
	recentNews: z.unknown().optional(),
});
const pageSchema = z.strictObject({
	id: z.string().regex(/^P[1-8]$/),
	url: z.url({ protocol: /^https$/ }).max(2048),
	markdown: z.string(),
});
type Page = z.infer<typeof pageSchema>;
type Citation = z.infer<typeof citation>;

const connectors = new Set([
	"a",
	"an",
	"the",
	"and",
	"or",
	"to",
	"for",
	"in",
	"of",
	"on",
	"at",
	"by",
	"with",
	"from",
	"its",
	"their",
	"it",
	"is",
	"are",
	"was",
	"were",
	"does",
	"do",
	"sells",
	"builds",
	"serves",
	"offers",
	"helps",
	"uses",
	"provides",
	"pay",
	"pays",
]);
const negations = /\b(?:no|not|never|without|cannot|can't|won't)\b/iu;
const tokenPattern =
	/\b(?:bearer|api[_-]?key|secret|access[_-]?token)\b|\b[a-z\d_-]{32,}\b/iu;
const normalized = (value: string) =>
	value.normalize("NFC").replace(/\s+/gu, " ").trim();
const words = (value: string) => value.match(/[\p{L}\p{N}]+/gu) ?? [];

function safeCitation(
	source: Map<string, Page>,
	item: Citation,
): string | null {
	const page = source.get(item.page);
	const quote = normalized(item.quote);
	if (
		!page ||
		page.url !== item.url ||
		quote.length < LIMIT.minimumQuoteLength ||
		words(quote).length < LIMIT.minimumQuoteWords ||
		!normalized(page.markdown).includes(quote) ||
		tokenPattern.test(quote)
	)
		return null;
	return quote;
}

function grounded(
	text: string,
	quote: string,
	oppositePolarity = false,
): boolean {
	const claim = normalized(text);
	if (!claim || tokenPattern.test(claim)) return false;
	const meaningful = words(claim).filter(
		(word) =>
			!connectors.has(word.toLowerCase()) &&
			!(oppositePolarity && negations.test(word)),
	);
	const literals =
		claim.match(/(?:https?:\/\/\S+|[$€£]\s*\d[\d.,]*|\d[\d.,]*%)/gu) ?? [];
	return quote.split(/(?<=[.!?])\s+/u).some((sentence) => {
		const available = new Set(
			words(sentence).map((word) => word.toLowerCase()),
		);
		return (
			(negations.test(claim) === negations.test(sentence)) !==
				oppositePolarity &&
			meaningful.every((word) => available.has(word.toLowerCase())) &&
			literals.every((literal) => sentence.includes(literal))
		);
	});
}

export function researchPagesForModel(pages: Page[]): Page[] | null {
	const parsed = z.array(pageSchema).min(1).max(LIMIT.pages).safeParse(pages);
	if (!parsed.success || !parsed.data[0]) return null;
	const origin = new URL(parsed.data[0].url).origin;
	const ids = new Set<string>();
	const urls = new Set<string>();
	let total = 0;
	for (const page of parsed.data) {
		const url = new URL(page.url);
		total += Buffer.byteLength(page.markdown);
		if (
			url.origin !== origin ||
			ids.has(page.id) ||
			urls.has(page.url) ||
			url.username ||
			url.password ||
			url.hash ||
			url.href !== page.url ||
			!page.markdown.trim() ||
			Buffer.byteLength(page.markdown) > LIMIT.pageBytes ||
			total > LIMIT.totalBytes ||
			tokenPattern.test(page.markdown)
		)
			return null;
		ids.add(page.id);
		urls.add(page.url);
	}
	return parsed.data;
}

export function verifyResearchEvidence(
	pages: Page[],
	claims: z.input<typeof researchClaims>,
) {
	const brief = {
		positioning: null as string | null,
		pricingModel: null as string | null,
		targetCustomer: null as string | null,
		notableCustomers: [] as string[],
		recentNews: [] as string[],
	};
	const sources = z.array(pageSchema).min(1).max(LIMIT.pages).safeParse(pages);
	const candidate = researchClaims.safeParse(claims);
	if (!sources.success || !candidate.success) return { brief };
	const pageMap = new Map<string, Page>();
	const urls = new Set<string>();
	let total = 0;
	const first = sources.data[0];
	if (!first) return { brief };
	const origin = new URL(first.url).origin;
	for (const page of sources.data) {
		const url = new URL(page.url);
		total += Buffer.byteLength(page.markdown);
		if (
			url.origin !== origin ||
			pageMap.has(page.id) ||
			urls.has(page.url) ||
			url.username ||
			url.password ||
			url.hash ||
			url.href !== page.url ||
			page.markdown.length === 0 ||
			Buffer.byteLength(page.markdown) > LIMIT.pageBytes ||
			total > LIMIT.totalBytes ||
			tokenPattern.test(page.markdown)
		)
			return { brief };
		pageMap.set(page.id, page);
		urls.add(page.url);
	}
	for (const field of [
		"positioning",
		"pricingModel",
		"targetCustomer",
	] as const) {
		const parsed = prose.safeParse(candidate.data[field]);
		if (!parsed.success) continue;
		const value = parsed.data;
		const quotes = value.quotes.map((item) => safeCitation(pageMap, item));
		if (
			quotes.every((item) => item !== null) &&
			quotes.some((item) => grounded(value.text, item ?? "")) &&
			// A conservative lexical conflict check, not proof of semantic truth.
			!sources.data.some((page) => grounded(value.text, page.markdown, true))
		) {
			brief[field] = value.text;
		}
	}
	const customers = z
		.array(z.unknown())
		.max(LIMIT.listItems)
		.safeParse(candidate.data.notableCustomers ?? []);
	if (customers.success)
		for (const raw of customers.data) {
			const item = listItem.safeParse(raw);
			if (!item.success) continue;
			const quote = safeCitation(pageMap, item.data.quote);
			if (
				quote?.includes(normalized(item.data.name)) &&
				grounded(item.data.name, quote) &&
				!sources.data.some((page) =>
					grounded(item.data.name, page.markdown, true),
				)
			)
				brief.notableCustomers.push(item.data.name);
		}
	const news = z
		.array(z.unknown())
		.max(LIMIT.listItems)
		.safeParse(candidate.data.recentNews ?? []);
	if (news.success)
		for (const raw of news.data) {
			const item = newsItem.safeParse(raw);
			if (!item.success) continue;
			const quote = safeCitation(pageMap, item.data.quote);
			if (
				quote &&
				grounded(item.data.text, quote) &&
				!sources.data.some((page) =>
					grounded(item.data.text, page.markdown, true),
				)
			)
				brief.recentNews.push(item.data.text);
		}
	return { brief };
}
