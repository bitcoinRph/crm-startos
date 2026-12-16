import { expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

it("reads a framed worker result under a Node parent without Bun", async () => {
	const directory = mkdtempSync(join(tmpdir(), "static-node-parent-"));
	try {
		const entry = join(directory, "entry.ts");
		const output = join(directory, "parent.mjs");
		const preload = join(directory, "preload.mjs");
		writeFileSync(
			entry,
			`import { readStaticSite } from ${JSON.stringify(resolve("agent/lib/site-static-reader.ts"))};
import { siteStaticTransport } from ${JSON.stringify(resolve("agent/lib/site-static-transport.ts"))};
siteStaticTransport.lookup = async () => [{address: '93.184.216.34', family: 4}];
const result = await readStaticSite('https://acme.com/');
console.log(JSON.stringify({result, bun: typeof globalThis.Bun, calls: globalThis.workerCalls}));`,
		);
		const build = spawnSync(
			process.execPath,
			[resolve("test/site-static-budget-build-fixture.ts"), entry, output],
			{ env: {}, encoding: "utf8" },
		);
		expect(build.status).toBe(0);
		writeFileSync(
			preload,
			`import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
globalThis.workerCalls = [];
childProcess.spawn = (command, args, options) => {
 globalThis.workerCalls.push({command, args, options});
 const child = new EventEmitter();
 child.stdin = new PassThrough(); child.stdout = new PassThrough();
 child.kill = () => true;
 let input='';child.stdin.on('data',chunk=>{input+=chunk.toString();});
 child.stdin.on('finish', () => {
  const robots=JSON.parse(input).resource==='robots';
  const packet = JSON.stringify({version:1, kind:'response', status:robots?404:200, headers:{contentType:'text/html',contentEncoding:null,contentLength:null,location:null},body:robots?'':Buffer.from('isolated body').toString('base64')});
  child.stdout.end(packet.length.toString(16).padStart(8, '0') + packet);
  setImmediate(() => child.emit('close', 0, null));
 });
 return child;
};
syncBuiltinESMExports();`,
		);
		const child = spawnSync(
			Bun.which("node") ?? "node",
			["--import", preload, output],
			{
				cwd: resolve("."),
				env: {},
				encoding: "utf8",
				timeout: 10_000,
			},
		);
		expect(child.status).toBe(0);
		const observed = JSON.parse(child.stdout);
		expect(observed.result).toEqual({
			outcome: "read",
			html: "isolated body",
			finalUrl: "https://acme.com/",
			bytes: 13,
		});
		expect(observed.bun).toBe("undefined");
		expect(observed.calls).toHaveLength(2);
		expect(observed.calls[0].command).toBe("/usr/bin/prlimit");
		expect(observed.calls[0].options.env).toEqual({});
		expect(observed.calls[0].options.shell).not.toBe(true);
		expect(observed.calls[0].args).toContain("/usr/local/bin/node");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
