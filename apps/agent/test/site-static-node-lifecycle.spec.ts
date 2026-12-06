import { expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

it.each([
	"valid",
	"oversize",
	"flood",
	"bad-prefix",
	"nonzero",
	"stall",
	"eof-stall",
	"abort",
	"spawn-error",
	"stdin-error",
])("settles and reaps a real Node IPC child: %s", async (mode) => {
	const directory = mkdtempSync(join(tmpdir(), "static-node-lifecycle-"));
	try {
		const entry = join(directory, "entry.ts");
		const output = join(directory, "parent.mjs");
		const fixture = join(directory, "fixture.mjs");
		const preload = join(directory, "preload.mjs");
		const node = Bun.which("node");
		expect(node).not.toBeNull();
		writeFileSync(
			entry,
			`import {fetchStaticDocument,siteStaticTransport} from ${JSON.stringify(resolve("agent/lib/site-static-transport.ts"))};
siteStaticTransport.lookup = async () => [{address:'93.184.216.34',family:4}];
const controller = new AbortController();
if (${JSON.stringify(mode)} === 'abort') setTimeout(() => controller.abort(), 100);
let result;
try { const fetched = await fetchStaticDocument(new URL('https://acme.com/'), controller.signal, 300); result = await fetched?.response.text(); }
catch { result = 'refused'; }
console.log(JSON.stringify({result,calls:globalThis.workerCalls}));`,
		);
		const build = spawnSync(
			process.execPath,
			[resolve("test/site-static-budget-build-fixture.ts"), entry, output],
			{ env: {}, encoding: "utf8" },
		);
		expect(build.status).toBe(0);
		writeFileSync(
			fixture,
			`const mode = ${JSON.stringify(mode)};
if (mode === 'stdin-error') { process.stdin.destroy(); setInterval(()=>{},1000); }
else process.stdin.resume().on('end', () => {
 if (mode === 'stall' || mode === 'abort') { setInterval(()=>{},1000); return; }
 if (mode === 'eof-stall') { process.stdout.end(); setInterval(()=>{},1000); return; }
 if (mode === 'bad-prefix') { process.stdout.write('zzzzzzzz'); setInterval(()=>{},1000); return; }
 if (mode === 'oversize') { process.stdout.write('ffffffff'); setInterval(()=>{},1000); return; }
 if (mode === 'flood') { const limit = Math.ceil(2*1024*1024/3)*4+32768; process.stdout.write(limit.toString(16).padStart(8,'0')); process.stdout.write(Buffer.alloc(4*1024*1024,97)); setInterval(()=>{},1000); return; }
 const p = JSON.stringify({version:1,kind:'response',status:200,headers:{contentType:'text/html',contentEncoding:null,contentLength:null,location:null},body:Buffer.from(JSON.stringify(process.env)).toString('base64')});
 process.stdout.end(p.length.toString(16).padStart(8,'0')+p);
 process.exitCode = mode === 'nonzero' ? 1 : 0;
});`,
		);
		writeFileSync(
			preload,
			`import cp from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
const spawn = cp.spawn; globalThis.workerCalls=[];
cp.spawn = (command,args,options) => {
 const child = spawn(${JSON.stringify(mode === "spawn-error" ? "/does-not-exist-node" : node)}, [${JSON.stringify(fixture)}],options);
 const call = {command,args,options,pid:child.pid,closed:false};globalThis.workerCalls.push(call);
 if (${JSON.stringify(mode)} === 'stdin-error') setImmediate(() => child.stdin.emit('error',new Error('synthetic stdin failure')));
 child.once('close', () => {call.closed=true;}); return child;
};syncBuiltinESMExports();`,
		);
		const started = performance.now();
		const child = spawnSync(node ?? "node", ["--import", preload, output], {
			cwd: resolve("."),
			env: { PARENT_ONLY_SENTINEL: "not-for-worker" },
			encoding: "utf8",
			timeout: 5000,
		});
		expect(child.status).toBe(0);
		const observed = JSON.parse(child.stdout);
		expect(observed.result).toBe(mode === "valid" ? "{}" : "refused");
		expect(observed.calls).toHaveLength(1);
		expect(observed.calls[0].closed).toBe(true);
		expect(observed.calls[0].options.env).toEqual({});
		expect(performance.now() - started).toBeLessThan(3000);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
