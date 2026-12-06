import { expect, it } from "bun:test";
import { fileURLToPath } from "node:url";

const worker = fileURLToPath(
	new URL("../runtime/site-static-worker.mjs", import.meta.url),
);
// Portable protocol controls: native HTTPS is replaced, no network is possible.
async function fixture(
	input: string,
	media: string | null = "text/plain",
	size = 20,
	encoding: string | null = null,
	status = 200,
) {
	const child = Bun.spawn(
		[
			Bun.which("node") ?? "node",
			"--input-type=module",
			"-e",
			`
import https from 'node:https';import {EventEmitter} from 'node:events';
let requests=0,readers=0,accept;
https.request=(options,callback)=>{requests++;accept=options.headers.accept;const req=new EventEmitter();req.destroy=()=>{};req.end=()=>setImmediate(()=>{
const incoming=new EventEmitter();incoming.statusCode=${status};incoming.headers={};if(${JSON.stringify(media)}!==null)incoming.headers['content-type']=${JSON.stringify(media)};if(${JSON.stringify(encoding)}!==null)incoming.headers['content-encoding']=${JSON.stringify(encoding)};incoming.complete=true;incoming.destroy=()=>{};
const on=incoming.on;incoming.on=function(event,...args){if(event==='data')readers++;return on.call(this,event,...args);};
callback(incoming);incoming.emit('data',Buffer.alloc(${size},35));incoming.emit('end');});return req;};
Object.defineProperty(process.versions,'node',{value:'24.21.0'});process.on('exit',()=>process.stderr.write(JSON.stringify({requests,readers,accept})));await import(${JSON.stringify(worker)});`,
		],
		{ env: {}, stdin: "pipe", stdout: "pipe", stderr: "pipe" },
	);
	try {
		child.stdin.write(input);
		child.stdin.end();
		const bytes = Buffer.from(await new Response(child.stdout).arrayBuffer());
		const audit = JSON.parse(await new Response(child.stderr).text());
		expect(await child.exited).toBe(0);
		expect(Number.parseInt(bytes.subarray(0, 8).toString(), 16)).toBe(
			bytes.length - 8,
		);
		return { packet: JSON.parse(bytes.subarray(8).toString()), audit };
	} finally {
		child.kill("SIGKILL");
		await child.exited;
	}
}
const valid = {
	version: 1,
	resource: "robots",
	url: "https://acme.com/robots.txt",
	address: "93.184.216.34",
	family: 4,
	timeoutMs: 1000,
};
for (const status of [204, 205]) {
	for (const media of [null, "text/html"]) {
		it(`robots worker returns bodyless ${status} with unused media ${media ?? "absent"} and zero data readers`, async () => {
			const result = await fixture(
				JSON.stringify(valid),
				media,
				20,
				null,
				status,
			);
			expect(result.packet).toEqual({
				version: 1,
				kind: "response",
				status,
				headers: {
					contentType: media,
					contentEncoding: null,
					contentLength: null,
					location: null,
				},
				body: "",
			});
			expect(result.audit).toEqual({
				requests: 1,
				readers: 0,
				accept: "text/plain",
			});
		});
	}
}
it("worker reads successful non-200 robots rules instead of silently allowing", async () => {
	const result = await fixture(
		JSON.stringify(valid),
		"text/plain",
		20,
		null,
		201,
	);
	expect(result.packet).toMatchObject({
		kind: "response",
		status: 201,
		body: Buffer.alloc(20, 35).toString("base64"),
	});
});
it.each(["gzip", "br", "deflate", "identity, identity"])(
	"robots worker refuses encoding %s before installing a reader",
	async (encoding) => {
		const r = await fixture(JSON.stringify(valid), "text/plain", 20, encoding);
		expect(r.packet.code).toBe("CONTENT_ENCODING_REFUSED");
		expect(r.audit.readers).toBe(0);
	},
);
it.each([
	"text/html",
	"text/plain, text/html",
	"text/plain; charset=latin1",
	"",
])(
	"robots worker refuses media %s before installing a reader",
	async (media) => {
		const r = await fixture(JSON.stringify(valid), media);
		expect(r.packet.code).toBe("MEDIA_REFUSED");
		expect(r.audit.readers).toBe(0);
	},
);
it.each([512 * 1024, 512 * 1024 + 1])(
	"robots worker counts raw bytes at boundary %s",
	async (size) => {
		const r = await fixture(JSON.stringify(valid), "text/plain", size);
		expect(r.packet.kind).toBe(size === 512 * 1024 ? "response" : "error");
		if (size > 512 * 1024) expect(r.packet.code).toBe("BODY_TOO_LARGE");
		else expect(Buffer.from(r.packet.body, "base64").length).toBe(size);
	},
);
it.each(
	[null, 1, false, "html", "document", {}, []].map(
		(resource) => [resource] as const,
	),
)(
	"robots worker refuses malformed resource %j before HTTPS",
	async (resource) => {
		const r = await fixture(JSON.stringify({ ...valid, resource }));
		expect(r.packet.code).toBe("REQUEST_INVALID");
		expect(r.audit.requests).toBe(0);
	},
);
it.each([
	[
		"duplicate resource",
		JSON.stringify(valid).replace(
			'"resource":"robots"',
			'"resource":"document","resource":"robots"',
		),
	],
	["BOM", `\uFEFF${JSON.stringify(valid)}`],
	["extra cap", JSON.stringify({ ...valid, bodyBytes: 1024 * 1024 })],
	["extra CA", JSON.stringify({ ...valid, ca: "unsafe" })],
] as const)(
	"robots worker refuses %s request schema",
	async (_label, input) => {
		const r = await fixture(input);
		expect(r.packet.code).toBe("REQUEST_INVALID");
		expect(r.audit.requests).toBe(0);
	},
);
it("document mode still refuses text/plain", async () => {
	const { resource: _resource, ...document } = valid;
	const r = await fixture(JSON.stringify(document));
	expect(r.packet.code).toBe("MEDIA_REFUSED");
	expect(r.audit.readers).toBe(0);
});
it("worker accepts a strict robots text resource packet", async () => {
	const result = await fixture(JSON.stringify(valid));
	expect(result.packet).toMatchObject({
		version: 1,
		kind: "response",
		status: 200,
		body: Buffer.alloc(20, 35).toString("base64"),
	});
	expect(result.audit).toEqual({
		requests: 1,
		readers: 1,
		accept: "text/plain",
	});
});
