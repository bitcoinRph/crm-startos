export const OBSERVED_EVIDENCE = {
	signature: { minimumValueLength: 3, messages: 20 },
	names: { messages: 20, attendees: 20 },
	profiles: { kept: 12 },
	quotes: {
		line: /^\s*>/,
		replyHeaders: [
			/^\s*On\b[^\n]*(?:\n[^\n]*)?\bwrote:\s*$/im,
			/^\s*-{2,}\s*Original Message\s*-{2,}/im,
			/^\s*From:[^\n]*\n\s*(?:Sent|Date):/im,
		],
	},
} as const;
