import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const APP_ROOT = resolve(import.meta.dir, "..");
const UI_ROOT = resolve(APP_ROOT, "../../packages/ui/src");
const EXTENSIONS = [".tsx", ".ts", "/index.tsx", "/index.ts"];
const transpiler = new Bun.Transpiler({ loader: "tsx" });

function resolveLocal(from: string, specifier: string): string | null {
	const base = specifier.startsWith(".")
		? join(dirname(from), specifier)
		: specifier.startsWith("@/")
			? join(APP_ROOT, specifier.slice(2))
			: specifier.startsWith("@crm/ui/")
				? join(UI_ROOT, specifier.slice("@crm/ui/".length))
				: null;
	if (!base) return null;
	if (existsSync(base) && statSync(base).isFile()) return base;
	return EXTENSIONS.map((ext) => base + ext).find(existsSync) ?? null;
}

function staticPackages(entry: string): Set<string> {
	const packages = new Set<string>();
	const seen = new Set<string>();
	const queue = [resolve(APP_ROOT, entry)];
	while (queue.length > 0) {
		const file = queue.pop();
		if (!file || seen.has(file)) continue;
		seen.add(file);
		const imports = transpiler.scanImports(readFileSync(file, "utf8"));
		for (const { path, kind } of imports) {
			if (kind === "dynamic-import") continue;
			const local = resolveLocal(file, path);
			if (local) queue.push(local);
			else packages.add(path);
		}
	}
	return packages;
}

function reachesDndKit(entry: string): boolean {
	return [...staticPackages(entry)].some((name) =>
		name.startsWith("@dnd-kit/"),
	);
}

describe("drag and drop stays out of the shared first load", () => {
	it("is reached by the fields list, which reorders fields", () => {
		expect(reachesDndKit("components/crm/fields/fields-list.tsx")).toBe(true);
	});

	it("is not imported statically by the workspace layout", () => {
		expect(reachesDndKit("app/(app)/[slug]/layout.tsx")).toBe(false);
	});

	it("is not imported statically by the deals board", () => {
		expect(reachesDndKit("app/(app)/[slug]/deals/page.tsx")).toBe(false);
	});
});
