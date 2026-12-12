import { expect, it, setDefaultTimeout } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertStaticRuntimeSandbox } from "./site-static-runtime-preflight";

setDefaultTimeout(15_000);

if (process.env.S2C_REAL_RUNTIME === "1") assertStaticRuntimeSandbox();

function runtimeFixture(mode: string) {
	const node = assertStaticRuntimeSandbox();
	const directory = mkdtempSync(join(tmpdir(), "static-retry-runtime-"));
	try {
		const key = join(directory, "key.pem");
		const cert = join(directory, "cert.pem");
		const hostname =
			mode === "wrong-name"
				? "other-fixture.example.com"
				: "s2e-fixture.example.com";
		execFileSync(
			"openssl",
			[
				"req",
				"-x509",
				"-newkey",
				"rsa:2048",
				"-nodes",
				"-keyout",
				key,
				"-out",
				cert,
				"-days",
				"1",
				"-subj",
				`/CN=${hostname}`,
				"-addext",
				`subjectAltName=DNS:${hostname}`,
			],
			{ env: {}, stdio: "ignore" },
		);
		const trust = join(directory, "trust.mjs");
		writeFileSync(
			trust,
			`import https from 'node:https';
import assert from 'node:assert/strict';
const request = https.request;
https.request = (options, callback) => {
 assert.equal(options.rejectUnauthorized,true); assert.equal(options.minVersion,'TLSv1.2'); assert.equal(options.servername,'s2e-fixture.example.com');
 return request({...options, ${mode === "untrusted" ? "" : `ca:${JSON.stringify(readFileSync(cert, "utf8"))}`}}, callback);
};`,
		);
		const entry = join(directory, "entry.ts");
		const output = join(directory, "parent.mjs");
		writeFileSync(
			entry,
			`import https from 'node:https';
import cp from 'node:child_process';
import {readFileSync} from 'node:fs';
import {readStaticSite} from ${JSON.stringify(resolve("agent/lib/site-static-reader.ts"))};
import {siteStaticTransport} from ${JSON.stringify(resolve("agent/lib/site-static-transport.ts"))};
const mode = ${JSON.stringify(mode)}, attempts = [], received = [], sni = [];
const spawn = cp.spawn;
cp.spawn = (command, args, options) => {
 attempts.push({command, args, options});
 const forwarded = [...args]; forwarded[forwarded.indexOf('/usr/local/bin/node')] = ${JSON.stringify(node)};
 forwarded.splice(-1,0,${JSON.stringify(`--allow-fs-read=${trust}`)},${JSON.stringify(`--import=${trust}`)});
 return spawn(command, forwarded, options);
};
siteStaticTransport.lookup = async () => [{address:'93.184.216.34',family:4},{address:'1.1.1.1',family:4}];
const server = https.createServer({key:readFileSync(${JSON.stringify(key)}),cert:readFileSync(${JSON.stringify(cert)})}, (req,res) => {
 received.push({method:req.method,host:req.headers.host,ip:req.socket.localAddress});
 if(req.url==='/robots.txt'){res.writeHead(404);return res.end();}
 if (mode === 'get-reset') return req.socket.destroy();
 if (mode === 'body-reset') {res.writeHead(200,{'content-type':'text/html','content-length':'100'});res.write('fragment');return setImmediate(()=>req.socket.destroy());}
 if (mode === 'stall') return;
 res.writeHead(200,{'content-type':'text/html'});res.end('synthetic body');
});
server.on('secureConnection', socket => sni.push(socket.servername));
await new Promise(resolve => server.listen(443,mode === 'preconnect' ? '1.1.1.1' : '0.0.0.0',resolve));
try {
 const result = await readStaticSite('https://s2e-fixture.example.com/',{timeoutMs: mode === 'stall' ? 3000 : 5000});
 console.log(JSON.stringify({result,attempts,received,sni,node:process.versions.node,bun:typeof globalThis.Bun}));
} finally {server.closeAllConnections(); await new Promise(resolve => server.close(resolve));}`,
		);
		const build = spawnSync(
			process.execPath,
			[resolve("test/site-static-budget-build-fixture.ts"), entry, output],
			{ env: {}, encoding: "utf8" },
		);
		expect(build.status).toBe(0);
		const child = spawnSync(node, [output], {
			env: {},
			cwd: resolve("."),
			encoding: "utf8",
			timeout: 10_000,
		});
		expect(child.status).toBe(0);
		const observed = JSON.parse(child.stdout);
		console.log(JSON.stringify({ mode, ...observed }));
		expect(observed.node).toBe("24.21.0");
		expect(observed.bun).toBe("undefined");
		for (const attempt of observed.attempts) {
			expect(attempt.command).toBe("/usr/bin/prlimit");
			expect(attempt.options.env).toEqual({});
			expect(attempt.options.shell).toBe(false);
		}
		return observed;
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

it.skipIf(process.env.S2C_REAL_RUNTIME !== "1")(
	"never retries a second vetted address after the real Node24 server receives GET then resets",
	() => {
		const observed = runtimeFixture("get-reset");
		expect(observed.received).toEqual([
			{ method: "GET", host: "s2e-fixture.example.com", ip: "93.184.216.34" },
			{ method: "GET", host: "s2e-fixture.example.com", ip: "93.184.216.34" },
		]);
		expect(observed.attempts).toHaveLength(2);
		expect(observed.result).toEqual({
			outcome: "refused",
			reason: "request_uncertain",
			status: "SKIPPED",
			retryable: false,
		});
		expect(observed.sni).toEqual([
			"s2e-fixture.example.com",
			"s2e-fixture.example.com",
		]);
	},
);
it.skipIf(process.env.S2C_REAL_RUNTIME !== "1").each(["body-reset", "stall"])(
	"does not retry real Node24 %s after GET",
	(mode) => {
		const observed = runtimeFixture(mode);
		expect(observed.received).toHaveLength(2);
		expect(observed.attempts).toHaveLength(2);
		expect(observed.result).toEqual({
			outcome: "refused",
			reason: mode === "stall" ? "deadline_exceeded" : "request_uncertain",
			status: "SKIPPED",
			retryable: false,
		});
	},
);
it
	.skipIf(process.env.S2C_REAL_RUNTIME !== "1")
	.each(["wrong-name", "untrusted"])(
	"does not retry real Node24 %s certificate failure",
	(mode) => {
		const observed = runtimeFixture(mode);
		expect(observed.received).toHaveLength(0);
		expect(observed.attempts).toHaveLength(1);
		expect(observed.result).toEqual({
			outcome: "refused",
			reason: "certificate_invalid",
			status: "SKIPPED",
			retryable: false,
		});
	},
);
it.skipIf(process.env.S2C_REAL_RUNTIME !== "1").each(["success", "preconnect"])(
	"retains real Node24 %s pinned hostname-verified HTTPS",
	(mode) => {
		const observed = runtimeFixture(mode);
		expect(observed.received).toEqual([
			{
				method: "GET",
				host: "s2e-fixture.example.com",
				ip: mode === "preconnect" ? "1.1.1.1" : "93.184.216.34",
			},
			{
				method: "GET",
				host: "s2e-fixture.example.com",
				ip: mode === "preconnect" ? "1.1.1.1" : "93.184.216.34",
			},
		]);
		expect(observed.attempts).toHaveLength(mode === "preconnect" ? 4 : 2);
		expect(observed.result).toEqual({
			outcome: "read",
			html: "synthetic body",
			finalUrl: "https://s2e-fixture.example.com/",
			bytes: 14,
		});
		expect(observed.sni).toEqual([
			"s2e-fixture.example.com",
			"s2e-fixture.example.com",
		]);
	},
);
