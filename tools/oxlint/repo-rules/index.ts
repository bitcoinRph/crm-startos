import { definePlugin } from "@oxlint/plugins";

import { noHandRolledLocalDatabaseHostCheckRule } from "./rules/no-hand-rolled-local-database-host-check.ts";

const repoRulesPlugin = definePlugin({
	meta: { name: "repo-rules" },
	rules: {
		"no-hand-rolled-local-database-host-check":
			noHandRolledLocalDatabaseHostCheckRule,
	},
});

export default repoRulesPlugin;
