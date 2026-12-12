import { definePlugin } from "@oxlint/plugins";

import { noCodeCommentsRule } from "./rules/no-code-comments.ts";
import { noHandRolledLocalDatabaseHostCheckRule } from "./rules/no-hand-rolled-local-database-host-check.ts";

const repoRulesPlugin = definePlugin({
	meta: { name: "repo-rules" },
	rules: {
		"no-code-comments": noCodeCommentsRule,
		"no-hand-rolled-local-database-host-check":
			noHandRolledLocalDatabaseHostCheckRule,
	},
});

export default repoRulesPlugin;
