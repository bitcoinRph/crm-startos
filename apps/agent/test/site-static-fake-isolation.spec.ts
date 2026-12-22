import { expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

it.each(["before fixture import", "after fixture import"])(
	"detects a leaked reservation fake %s before another file can use it",
	(mode) => {
		const directory = mkdtempSync(join(tmpdir(), "static-fake-isolation-"));
		try {
			const transport = JSON.stringify(
				resolve("agent/lib/site-static-transport.ts"),
			);
			const fixture = JSON.stringify(
				resolve("test/site-static-budget-fixture.ts"),
			);
			const first = join(directory, "a.spec.ts");
			const second = join(directory, "b.spec.ts");
			writeFileSync(
				first,
				`import {it,expect} from 'bun:test';
${mode === "after fixture import" ? `import ${fixture};` : ""}
import {siteStaticTransport} from ${transport};
it('leaks a fake deliberately',()=>{siteStaticTransport.reserve=async function leaked(){return true;};expect(true).toBe(true);});`,
			);
			writeFileSync(
				second,
				`import {it,expect} from 'bun:test';
import {fakeStaticBudget} from ${fixture};
fakeStaticBudget();
it('must not execute after a leaked fake',()=>{console.log('CONTAMINATED_TEST_EXECUTED');expect(true).toBe(true);});`,
			);
			const child = spawnSync(
				process.execPath,
				["--no-env-file", "test", first, second],
				{
					env: { NODE_ENV: "test", BUN_INSTALL_AUTO: "disable" },
					encoding: "utf8",
					timeout: 5000,
				},
			);
			expect(child.status).toBe(1);
			expect(child.stderr).toContain("leaked");
			expect(child.stderr).toContain("1 pass");
			expect(child.stderr).not.toContain("error outside tests");
			expect(child.stdout).not.toContain("CONTAMINATED_TEST_EXECUTED");
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	},
);
