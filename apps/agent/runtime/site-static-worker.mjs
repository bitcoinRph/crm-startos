// One request, no redirects, no browser, no environment configuration.
import assert from "node:assert/strict";
import https from "node:https";
import net from "node:net";

let bodyBytes = 2 * 1024 * 1024;
const inputBytes = 16_384;
let frameBytes = Math.ceil(bodyBytes / 3) * 4 + 32_768;
let media = /^text\/html\s*(?:;\s*charset\s*=\s*(?:utf-?8|"utf-?8")\s*)?$/iu;
let sent = false;
let secureConnected = false;
let request;
let response;
let agent;
let timer = setTimeout(
	() => finish({ version: 1, kind: "error", code: "DEADLINE_EXCEEDED" }),
	5_000,
);

function finish(packet) {
	if (sent) return;
	sent = true;
	clearTimeout(timer);
	response?.destroy();
	request?.destroy();
	agent?.destroy();
	process.stdin.destroy();
	const data = Buffer.from(JSON.stringify(packet));
	if (data.length > frameBytes) {
		process.exitCode = 1;
		return;
	}
	process.stdout.end(
		Buffer.concat([
			Buffer.from(data.length.toString(16).padStart(8, "0")),
			data,
		]),
	);
}
const fail = (code) => finish({ version: 1, kind: "error", code });
function exact(value, names) {
	return (
		Object.getPrototypeOf(value) === Object.prototype &&
		Object.keys(value).sort().join(",") === [...names].sort().join(",")
	);
}
function start(text) {
	try {
		if (
			process.versions.node !== "24.21.0" ||
			Object.keys(process.env).length !== 0
		)
			return fail("REQUEST_INVALID");
		const p = JSON.parse(text);
		const robots = p.resource === "robots";
		if (
			!exact(p, [
				"version",
				"url",
				"address",
				"family",
				"timeoutMs",
				...(robots ? ["resource"] : []),
			])
		)
			return fail("REQUEST_INVALID");
		if (robots) {
			bodyBytes = 512 * 1024;
			frameBytes = Math.ceil(bodyBytes / 3) * 4 + 32_768;
			media = /^text\/plain\s*(?:;\s*charset\s*=\s*(?:utf-?8|"utf-?8")\s*)?$/iu;
		}
		assert.match(p.url, /./u);
		assert.match(p.address, /./u);
		if (
			JSON.stringify(p) !== text ||
			p.version !== 1 ||
			![4, 6].includes(p.family) ||
			net.isIP(p.address) !== p.family ||
			!Number.isSafeInteger(p.timeoutMs) ||
			p.timeoutMs < 1 ||
			p.timeoutMs > 5_000
		)
			return fail("REQUEST_INVALID");
		const url = new URL(p.url);
		if (
			url.href !== p.url ||
			url.protocol !== "https:" ||
			url.username ||
			url.password ||
			url.port ||
			url.hash ||
			net.isIP(url.hostname) ||
			!/^[a-z0-9.-]+$/u.test(url.hostname) ||
			url.hostname.endsWith(".")
		)
			return fail("REQUEST_INVALID");
		clearTimeout(timer);
		timer = setTimeout(
			() => fail(secureConnected ? "REQUEST_UNCERTAIN" : "DEADLINE_EXCEEDED"),
			p.timeoutMs,
		);
		agent = new https.Agent({
			keepAlive: false,
			maxSockets: 1,
			maxCachedSessions: 0,
		});
		request = https.request(
			{
				protocol: "https:",
				hostname: url.hostname,
				port: 443,
				path: url.pathname + url.search,
				method: "GET",
				servername: url.hostname,
				rejectUnauthorized: true,
				minVersion: "TLSv1.2",
				agent,
				maxHeaderSize: 16_384,
				insecureHTTPParser: false,
				joinDuplicateHeaders: true,
				autoSelectFamily: false,
				highWaterMark: 16_384,
				lookup(host, options, callback) {
					if (host !== url.hostname)
						return callback(
							Object.assign(new Error("pin_refused"), { code: "ENOTFOUND" }),
						);
					callback(
						null,
						options.all
							? [{ address: p.address, family: p.family }]
							: p.address,
						p.family,
					);
				},
				headers: {
					host: url.host,
					"user-agent": "CRM/1.0",
					accept: robots ? "text/plain" : "text/html",
					"accept-encoding": "identity",
					connection: "close",
				},
			},
			(incoming) => {
				response = incoming;
				const get = (name) => {
					const value = incoming.headers[name];
					return value === undefined
						? null
						: Array.isArray(value)
							? value.join(", ")
							: value;
				};
				const headers = {
					contentType: get("content-type"),
					contentEncoding: get("content-encoding"),
					contentLength: get("content-length"),
					location: get("location"),
				};
				const status = incoming.statusCode;
				if (!Number.isInteger(status) || status < 200 || status > 599)
					return fail("PROTOCOL_INVALID");
				if (
					headers.contentEncoding !== null &&
					headers.contentEncoding.trim().toLowerCase() !== "identity"
				)
					return fail("CONTENT_ENCODING_REFUSED");
				if (
					robots
						? status >= 300 || status === 204 || status === 205
						: status !== 200
				)
					return finish({
						version: 1,
						kind: "response",
						status,
						headers,
						body: "",
					});
				if (!media.test(headers.contentType ?? ""))
					return fail("MEDIA_REFUSED");
				if (
					headers.contentLength !== null &&
					(!/^\d+$/u.test(headers.contentLength) ||
						Number(headers.contentLength) > bodyBytes)
				)
					return fail("BODY_TOO_LARGE");
				const chunks = [];
				const decoder = new TextDecoder("utf-8", {
					fatal: true,
					ignoreBOM: true,
				});
				let bytes = 0;
				incoming.on("data", (chunk) => {
					bytes += chunk.length;
					if (bytes > bodyBytes) return fail("BODY_TOO_LARGE");
					try {
						decoder.decode(chunk, { stream: true });
					} catch {
						return fail("ENCODING_INVALID");
					}
					chunks.push(chunk);
				});
				incoming.on("end", () => {
					if (!incoming.complete) return fail("PROTOCOL_INVALID");
					try {
						decoder.decode();
					} catch {
						return fail("ENCODING_INVALID");
					}
					finish({
						version: 1,
						kind: "response",
						status,
						headers,
						body: Buffer.concat(chunks, bytes).toString("base64"),
					});
				});
				incoming.on("error", () => fail("REQUEST_UNCERTAIN"));
			},
		);
		request.on("socket", (socket) =>
			socket.once("secureConnect", () => {
				// From this point Node may have flushed GET; never advertise a retry.
				secureConnected = true;
				if (
					!socket.authorized ||
					socket.remoteAddress !== p.address ||
					socket.remotePort !== 443
				)
					fail("PIN_REFUSED");
			}),
		);
		request.on("error", (error) => {
			if (secureConnected) return fail("REQUEST_UNCERTAIN");
			try {
				assert.match(error.code, /^[A-Z_0-9]{1,80}$/u);
			} catch {
				return fail("TRANSPORT_FAILED");
			}
			fail(error.code);
		});
		request.end();
	} catch {
		fail("REQUEST_INVALID");
	}
}
let size = 0;
const chunks = [];
process.stdin.on("data", (chunk) => {
	size += chunk.length;
	if (size > inputBytes) return fail("REQUEST_INVALID");
	chunks.push(chunk);
});
process.stdin.on("end", () => {
	if (sent) return;
	try {
		start(
			new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
				Buffer.concat(chunks),
			),
		);
	} catch {
		fail("REQUEST_INVALID");
	}
});
process.stdin.on("error", () => fail("REQUEST_INVALID"));
