import { definePlugin } from "@oxlint/plugins";

import { noCodeCommentsRule } from "./rules/no-code-comments.ts";

const repoRulesPlugin = definePlugin({
	meta: { name: "repo-rules" },
	rules: {
		"no-code-comments": noCodeCommentsRule,
	},
});

export default repoRulesPlugin;
