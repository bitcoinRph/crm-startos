import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

registerHooks({
	resolve(specifier, context, nextResolve) {
		try {
			return nextResolve(specifier, context);
		} catch (error) {
			if (!specifier.startsWith(".") || error.code !== "ERR_MODULE_NOT_FOUND")
				throw error;
			for (const suffix of [".ts", "/index.ts"]) {
				try {
					return nextResolve(`${specifier}${suffix}`, context);
				} catch {}
			}
			throw error;
		}
	},
	load(url, context, nextLoad) {
		if (!url.startsWith("file:") || !url.endsWith(".ts"))
			return nextLoad(url, context);
		return {
			format: "module",
			shortCircuit: true,
			source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
				fileName: fileURLToPath(url),
				compilerOptions: {
					module: ts.ModuleKind.ESNext,
					target: ts.ScriptTarget.ES2022,
					experimentalDecorators: true,
					emitDecoratorMetadata: true,
				},
			}).outputText,
		};
	},
});
