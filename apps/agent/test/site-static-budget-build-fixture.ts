import { build } from "bun";

const [entry, output] = process.argv.slice(2);
if (!entry || !output) throw new Error("fixture_build_paths_missing");
const result = await build({
	entrypoints: [entry],
	target: "node",
	format: "esm",
	plugins: [
		{
			name: "static-transport-fixture-budget",
			setup(builder) {
				builder.onLoad({ filter: /\/site-read-budget\.ts$/ }, () => ({
					contents: "export async function reserveSiteGet() { return true; }",
					loader: "ts",
				}));
			},
		},
	],
});
const artifact = result.outputs[0];
if (!result.success || result.outputs.length !== 1 || !artifact)
	throw new Error(`fixture_build_failed: ${result.logs.join("\n")}`);
await Bun.write(output, artifact);
