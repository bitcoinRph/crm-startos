import { defineRule } from "@oxlint/plugins";

const SUPPRESSION_PREFIXES = [
	"biome-ignore",
	"oxlint-disable",
	"eslint-disable",
];

function isDirective(value: string): boolean {
	const text = value.trim();
	return (
		text.startsWith("/ <") ||
		text.startsWith("@ts-") ||
		SUPPRESSION_PREFIXES.some((prefix) => text.startsWith(prefix))
	);
}

export const noCodeCommentsRule = defineRule({
	meta: {
		type: "problem",
		docs: {
			description: "Disallow code comments, as AGENTS.md requires.",
		},
		messages: {
			noComment:
				"AGENTS.md: never add code comments. Delete this comment. Put the constraint in a type, a named constant, a function name, or a test. Put a rationale that cannot be encoded in docs/ or an ADR in adrs/.",
		},
	},
	create(context) {
		return {
			Program() {
				for (const comment of context.sourceCode.getAllComments()) {
					if (!isDirective(comment.value)) {
						context.report({ loc: comment.loc, messageId: "noComment" });
					}
				}
			},
		};
	},
});
