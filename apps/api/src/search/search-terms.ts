import type { Db } from "@crm/db";
import { z } from "zod";
import { SEARCH } from "./search-config";

const SEPARATORS = /[\s,;]+/;
const LIKE_SPECIAL = /[\\%_]/g;
const COMBINING_MARKS = /\p{M}/gu;

const foldedTerms = z.array(z.object({ term: z.string(), folded: z.string() }));

export function searchTerms(q: string): string[] {
	return q
		.split(SEPARATORS)
		.filter((term) => term.length > 0)
		.slice(0, SEARCH.terms.max);
}

export function likeLiteral(term: string): string {
	return term.replace(LIKE_SPECIAL, (character) => `\\${character}`);
}

function foldAccents(text: string): string {
	return text.normalize("NFD").replace(COMBINING_MARKS, "").toLowerCase();
}

export type SearchTerm = { literal: string; folded: string };

export async function foldTerms(db: Db, q: string): Promise<SearchTerm[]> {
	const terms = searchTerms(q);
	if (terms.length === 0) return [];
	const rows = foldedTerms.parse(
		await db.$queryRaw`
			SELECT term, crm_search_fold(term) AS folded
			FROM unnest(${terms}::text[]) WITH ORDINALITY AS input(term, position)
			ORDER BY position
		`,
	);
	return rows.map((row) => ({
		literal: likeLiteral(row.term),
		folded: likeLiteral(row.folded),
	}));
}

export type EveryTerm<TWhere> = { AND: { OR: TWhere[] }[] };

export function everyTerm<TWhere>(
	terms: SearchTerm[],
	columns: (term: SearchTerm) => TWhere[],
): EveryTerm<TWhere> {
	return {
		AND: terms.map((term) => ({ OR: columns(term) })),
	};
}

export function matchRank(label: string, q: string): number {
	const text = foldAccents(label);
	const query = foldAccents(searchTerms(q).join(" "));
	if (text === query) return 0;
	if (text.startsWith(query)) return 1;
	const words = text.split(SEPARATORS);
	const prefixes = searchTerms(query).every((term) =>
		words.some((word) => word.startsWith(term)),
	);
	return prefixes ? 2 : 3;
}

export function rankByMatch<TRow>(
	rows: TRow[],
	q: string,
	label: (row: TRow) => string,
	limit: number,
): TRow[] {
	return rows
		.map((row, index) => ({ row, index, rank: matchRank(label(row), q) }))
		.sort((a, b) => a.rank - b.rank || a.index - b.index)
		.slice(0, limit)
		.map((entry) => entry.row);
}
