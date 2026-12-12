import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const LOOPBACK_LITERALS = new Set(["localhost", "127.0.0.1"]);
const HELPER =
	"@crm/db/local-database (isLocalDatabaseUrl or isDisposableLoopbackTestDatabase)";

function isIgnoredFile(filename: string): boolean {
	const path = filename.replaceAll("\\", "/");
	return path.endsWith("/packages/db/src/local-database.ts");
}

function inspectsDatabaseUrl(source: string): boolean {
	return (
		source.includes("DATABASE_URL") ||
		source.includes('endsWith("_test")') ||
		source.includes("endsWith('_test')")
	);
}

function stringLiteralValue(node: ESTree.Node): string | null {
	if (node.type === "Literal" && typeof node.value === "string") {
		return node.value;
	}
	return null;
}

function isLoopbackHostAllowlist(node: ESTree.ArrayExpression): boolean {
	const values = new Set(
		node.elements.flatMap((element) => {
			if (!element) return [];
			const value = stringLiteralValue(element);
			return value === null ? [] : [value];
		}),
	);
	return [...LOOPBACK_LITERALS].every((value) => values.has(value));
}

export const noHandRolledLocalDatabaseHostCheckRule = defineRule({
	meta: {
		type: "problem",
		docs: {
			description:
				"Require the shared @crm/db/local-database helpers instead of a hand-rolled database host allowlist.",
		},
		messages: {
			allowlist: `Use ${HELPER} instead of a hand-rolled database host allowlist.`,
		},
	},
	create(context) {
		if (isIgnoredFile(context.filename)) {
			return {};
		}
		if (!inspectsDatabaseUrl(context.sourceCode.getText())) {
			return {};
		}
		return {
			ArrayExpression(node) {
				if (isLoopbackHostAllowlist(node)) {
					context.report({ node, messageId: "allowlist" });
				}
			},
		};
	},
});
