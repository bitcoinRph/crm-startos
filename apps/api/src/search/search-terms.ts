import { SEARCH } from "./search-config";

const SEPARATORS = /[\s,;]+/;
const LIKE_SPECIAL = /[\\%_]/g;

export function searchTerms(q: string): string[] {
	return q
		.split(SEPARATORS)
		.filter((term) => term.length > 0)
		.slice(0, SEARCH.terms.max);
}

export function likeLiteral(term: string): string {
	return term.replace(LIKE_SPECIAL, (character) => `\\${character}`);
}

export type EveryTerm<TWhere> = { AND: { OR: TWhere[] }[] };

export function everyTerm<TWhere>(
	q: string,
	columns: (literal: string) => TWhere[],
): EveryTerm<TWhere> {
	return {
		AND: searchTerms(q).map((term) => ({ OR: columns(likeLiteral(term)) })),
	};
}

export function matchRank(label: string, q: string): number {
	const text = label.toLowerCase();
	const query = searchTerms(q).join(" ").toLowerCase();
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
