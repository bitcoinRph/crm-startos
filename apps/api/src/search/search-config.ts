export const SEARCH = {
	resolve: {
		maxMatches: 25,
		maxEmailLength: 320,
		maxDomainLength: 2048,
	},
	quick: {
		minLength: 2,
		perKind: 5,
		candidates: 50,
	},
	terms: {
		max: 8,
	},
} as const;
