import { definePlugin } from "@oxlint/plugins";

import { noCodeCommentsRule } from "./rules/no-code-comments.ts";
import { noExhaustiveDepsSuppressionRule } from "./rules/no-exhaustive-deps-suppression.ts";

const repoRulesPlugin = definePlugin({
	meta: { name: "repo-rules" },
	rules: {
		"no-code-comments": noCodeCommentsRule,
		"no-exhaustive-deps-suppression": noExhaustiveDepsSuppressionRule,
	},
});

export default repoRulesPlugin;
