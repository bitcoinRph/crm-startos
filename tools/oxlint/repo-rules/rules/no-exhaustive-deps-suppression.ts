import { defineRule } from "@oxlint/plugins";

const EXHAUSTIVE_DEPS_SUPPRESSION =
	/biome-ignore\s+lint\/correctness\/useExhaustiveDependencies/;

export const noExhaustiveDepsSuppressionRule = defineRule({
	meta: {
		type: "problem",
		docs: {
			description:
				"Disallow suppressing useExhaustiveDependencies outside the shared hooks in packages/ui/src/hooks.",
		},
		messages: {
			noSuppression:
				"Do not silence useExhaustiveDependencies in a component. Derive the state during render, pass a reset key to the hook that owns the state, or add one shared hook in packages/ui/src/hooks.",
		},
	},
	create(context) {
		return {
			Program() {
				for (const comment of context.sourceCode.getAllComments()) {
					if (EXHAUSTIVE_DEPS_SUPPRESSION.test(comment.value)) {
						context.report({ loc: comment.loc, messageId: "noSuppression" });
					}
				}
			},
		};
	},
});
