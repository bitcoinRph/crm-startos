import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertStaticRuntimeSandbox } from "./site-static-runtime-preflight";

// Synthetic trust is injected only by this test fixture, never a product option.
// Run in the loopback-only namespace with unprivileged port 443 enabled.
export async function workerFixture(
	body: Uint8Array | "stall",
	encoding?: string,
) {
	const node = assertStaticRuntimeSandbox();
	const dir = mkdtempSync(join(tmpdir(), "s2c-tls-"));
	let server: ReturnType<typeof Bun.serve> | undefined;
	let child: ReturnType<typeof Bun.spawn> | undefined;
	try {
		const key = join(dir, "key.pem");
		const cert = join(dir, "cert.pem");
		const preload = join(dir, "trust.mjs");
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
				"/CN=acme.com",
				"-addext",
				"subjectAltName=DNS:acme.com",
			],
			{ stdio: "ignore", env: {} },
		);
		writeFileSync(
			preload,
			`import https from 'node:https';
const request = https.request;
let bodyReaders = 0, destroyed = 0, requests = 0, contentLength = null;
https.request = (options, callback) => {requests++; return request({...options, ca: ${JSON.stringify(readFileSync(cert, "utf8"))}}, response => {
 contentLength = response.headers['content-length'] ?? null;
 const on = response.on, destroy = response.destroy;
 response.on = function(event, ...args) { if (event === 'data') bodyReaders++; return on.call(this, event, ...args); };
 response.destroy = function(...args) { destroyed++; return destroy.apply(this, args); };
 callback(response);
});};
process.on('exit', () => process.stderr.write(JSON.stringify({bodyReaders, destroyed, requests, contentLength, env: Object.keys(process.env)})));`,
		);
		const worker = fileURLToPath(
			new URL("../runtime/site-static-worker.mjs", import.meta.url),
		);
		const headers = new Headers({ "content-type": "text/html" });
		if (encoding) headers.set("content-encoding", encoding);
		server = Bun.serve({
			hostname: "127.0.0.1",
			port: 443,
			tls: { key: readFileSync(key), cert: readFileSync(cert) },
			fetch: () =>
				new Response(
					new ReadableStream({
						start(stream) {
							stream.enqueue(body === "stall" ? new Uint8Array([97]) : body);
							if (body !== "stall") stream.close();
						},
					}),
					{ headers },
				),
		});
		const started = performance.now();
		const process = Bun.spawn(
			[
				node,
				"--permission",
				`--allow-fs-read=${worker}`,
				`--allow-fs-read=${preload}`,
				`--import=${preload}`,
				worker,
			],
			{ env: {}, stdin: "pipe", stdout: "pipe", stderr: "pipe" },
		);
		child = process;
		process.stdin.write(
			JSON.stringify({
				version: 1,
				url: "https://acme.com/",
				address: "127.0.0.1",
				family: 4,
				timeoutMs: body === "stall" ? 50 : 1000,
			}),
		);
		process.stdin.end();
		const bytes = Buffer.from(await new Response(process.stdout).arrayBuffer());
		const stderr = await new Response(process.stderr).text();
		if ((await process.exited) !== 0)
			throw new Error(`worker fixture failed: ${stderr}`);
		if (
			bytes.length < 8 ||
			Number.parseInt(bytes.subarray(0, 8).toString(), 16) !== bytes.length - 8
		)
			throw new Error("fixture frame invalid");
		return {
			elapsed: performance.now() - started,
			packet: JSON.parse(bytes.subarray(8).toString()) as {
				version: number;
				kind: string;
				code?: string;
				body?: string;
			},
			telemetry: JSON.parse(stderr) as {
				bodyReaders: number;
				destroyed: number;
				requests: number;
				contentLength: string | null;
				env: string[];
			},
		};
	} finally {
		child?.kill("SIGKILL");
		await child?.exited;
		await server?.stop(true);
		rmSync(dir, { recursive: true, force: true });
	}
}
