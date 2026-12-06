import { expect, it } from "bun:test";
import { fileURLToPath } from "node:url";
import { assertStaticRuntimeSandbox } from "./site-static-runtime-preflight";

if (process.env.S2C_REAL_RUNTIME === "1") assertStaticRuntimeSandbox();

const worker = fileURLToPath(
	new URL("../runtime/site-static-worker.mjs", import.meta.url),
);
const valid = {
	version: 1,
	url: "https://acme.com/",
	address: "127.0.0.1",
	family: 4,
	timeoutMs: 100,
};
it.each([
	["extra keys", JSON.stringify({ ...valid, headers: {} })],
	["wrong version", JSON.stringify({ ...valid, version: 2 })],
	["numeric URL", JSON.stringify({ ...valid, url: 1 })],
	["HTTP", JSON.stringify({ ...valid, url: "http://acme.com/" })],
	["IP hostname", JSON.stringify({ ...valid, url: "https://1.1.1.1/" })],
	["credentials", JSON.stringify({ ...valid, url: "https://u:p@acme.com/" })],
	["port", JSON.stringify({ ...valid, url: "https://acme.com:8443/" })],
	["wrong family", JSON.stringify({ ...valid, family: 6 })],
	["string family", JSON.stringify({ ...valid, family: "4" })],
	["bad IP", JSON.stringify({ ...valid, address: "acme.com" })],
	["zero deadline", JSON.stringify({ ...valid, timeoutMs: 0 })],
	["excess deadline", JSON.stringify({ ...valid, timeoutMs: 5001 })],
	[
		"duplicate keys",
		JSON.stringify(valid).replace('"version":1', '"version":2,"version":1'),
	],
	["BOM-prefixed JSON", `\uFEFF${JSON.stringify(valid)}`],
	["oversized input", "x".repeat(16_385)],
])("rejects worker input %s before any transport", async (_label, input) => {
	const child = Bun.spawn(
		process.env.S2C_REAL_RUNTIME === "1"
			? [
					assertStaticRuntimeSandbox(),
					"--permission",
					`--allow-fs-read=${worker}`,
					worker,
				]
			: [
					Bun.which("node") ?? "node",
					"--input-type=module",
					"-e",
					`import https from 'node:https'; let requests=0; https.request=()=>{requests++; throw new Error('offline fixture');}; process.on('exit',()=>process.stderr.write(JSON.stringify({requests}))); Object.defineProperty(process.versions, 'node', {value:'24.21.0'}); await import(${JSON.stringify(worker)});`,
				],
		{ env: {}, stdin: "pipe", stdout: "pipe", stderr: "pipe" },
	);
	try {
		child.stdin.write(input);
		child.stdin.end();
		const bytes = Buffer.from(await new Response(child.stdout).arrayBuffer());
		expect(await child.exited).toBe(0);
		const stderr = await new Response(child.stderr).text();
		if (process.env.S2C_REAL_RUNTIME !== "1")
			expect(JSON.parse(stderr)).toEqual({ requests: 0 });
		expect(Number.parseInt(bytes.subarray(0, 8).toString(), 16)).toBe(
			bytes.length - 8,
		);
		expect(JSON.parse(bytes.subarray(8).toString())).toEqual({
			version: 1,
			kind: "error",
			code: "REQUEST_INVALID",
		});
	} finally {
		child.kill("SIGKILL");
		await child.exited;
	}
});

// Portable stage-contract fixture: no TLS, network, or real-version proof.
it.each([
	["ECONNRESET", "before"],
	["ECONNRESET", "after"],
	["EPIPE", "before"],
	["EPIPE", "after"],
	["ECONNREFUSED", "before"],
	["ECONNREFUSED", "after"],
	["UNKNOWN_CODE", "before"],
	["UNKNOWN_CODE", "after"],
] as const)("worker classifies %s %s secureConnect", async (code, stage) => {
	const child = Bun.spawn(
		[
			Bun.which("node") ?? "node",
			"--input-type=module",
			"-e",
			`
import https from 'node:https';
import {EventEmitter} from 'node:events';
let requests = 0;
https.request = () => {
 requests++;
 const request = new EventEmitter(); request.destroy = () => {};
 request.end = () => setImmediate(() => {
  const socket = new EventEmitter(); Object.assign(socket,{authorized:true,remoteAddress:'127.0.0.1',remotePort:443});
  request.emit('socket', socket);
  if (${stage === "after"}) socket.emit('secureConnect');
  request.emit('error',Object.assign(new Error('synthetic failure'),{code:${JSON.stringify(code)}}));
 }); return request;
};
Object.defineProperty(process.versions,'node',{value:'24.21.0'});
process.on('exit',()=>process.stderr.write(JSON.stringify({requests})));
await import(${JSON.stringify(worker)});`,
		],
		{ env: {}, stdin: "pipe", stdout: "pipe", stderr: "pipe" },
	);
	try {
		child.stdin.write(JSON.stringify(valid));
		child.stdin.end();
		const bytes = Buffer.from(await new Response(child.stdout).arrayBuffer());
		expect(await child.exited).toBe(0);
		expect(JSON.parse(await new Response(child.stderr).text())).toEqual({
			requests: 1,
		});
		expect(Number.parseInt(bytes.subarray(0, 8).toString(), 16)).toBe(
			bytes.length - 8,
		);
		expect(JSON.parse(bytes.subarray(8).toString())).toEqual({
			version: 1,
			kind: "error",
			code: stage === "after" ? "REQUEST_UNCERTAIN" : code,
		});
	} finally {
		child.kill("SIGKILL");
		await child.exited;
	}
});
