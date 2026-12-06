import { expect, it, setDefaultTimeout } from "bun:test";
import { robotsRuntimeFixture } from "./site-robots-runtime-fixture";
import { assertStaticRuntimeSandbox } from "./site-static-runtime-preflight";

setDefaultTimeout(20_000);

if (process.env.S2C_REAL_RUNTIME === "1") assertStaticRuntimeSandbox();
const native = it.skipIf(process.env.S2C_REAL_RUNTIME !== "1");
const refused = (reason: string, retryable = false) => ({
	outcome: "refused",
	reason,
	status: retryable ? "FAILED" : "SKIPPED",
	retryable,
});

native.each([
	"gzip",
	"tiny-gzip",
	"br",
	"deflate",
	"wrong-media",
	"duplicate-content-type",
])("native robots rejects unsafe %s without a body reader", (mode) => {
	const r = robotsRuntimeFixture(mode);
	expect(r.result).toEqual(refused("robots_unsupported"));
	expect(r.received).toHaveLength(1);
	expect(r.attempts).toHaveLength(1);
	expect(r.telemetry[0].readers).toBe(0);
	expect(r.telemetry[0].bytes).toBe(0);
	expect(r.telemetry[0].destroyed).toBeGreaterThan(0);
});
native.each(["invalid-utf8", "incomplete-utf8"])(
	"native robots rejects %s instead of allowing replacement-decoded rules",
	(mode) => {
		const r = robotsRuntimeFixture(mode);
		expect(r.result).toEqual(refused("robots_unsupported"));
		expect(r.received).toHaveLength(1);
		expect(r.attempts).toHaveLength(1);
		expect(r.telemetry[0].readers).toBe(1);
		expect(r.telemetry[0].bytes).toBe(
			Buffer.byteLength("User-agent: *\nAllow: /\n#") +
				(mode === "invalid-utf8" ? 1 : 2),
		);
		expect(r.telemetry[0].destroyed).toBeGreaterThan(0);
		expect(r.workers.every((w: { reaped: boolean }) => w.reaped)).toBe(true);
		expect(r.node).toBe("24.21.0");
		expect(r.globalFetches).toBe(0);
	},
);

native.each(["length-cap", "raw-overflow", "stalled-raw"])(
	"native robots enforces 512 KiB cap for %s",
	(mode) => {
		const r = robotsRuntimeFixture(mode);
		expect(r.result).toEqual(refused("robots_limit"));
		expect(r.attempts).toHaveLength(1);
		if (mode === "length-cap") expect(r.telemetry[0].readers).toBe(0);
		else {
			expect(r.telemetry[0].bytes).toBeGreaterThan(512 * 1024);
			expect(r.telemetry[0].bytes).toBeLessThanOrEqual(512 * 1024 + 65536);
			expect(r.telemetry[0].firstChunk).toBeLessThanOrEqual(65536);
		}
		expect(r.workers[0].peakKiB * 1024 - r.telemetry[0].started).toBeLessThan(
			24 * 1024 * 1024,
		);
	},
);
native.each(["get-reset", "body-reset", "body-stall", "wedged"])(
	"native robots never retries possible GET after %s",
	(mode) => {
		const r = robotsRuntimeFixture(mode);
		expect(r.received).toHaveLength(1);
		expect(r.attempts).toHaveLength(1);
		expect(r.result).toEqual(refused("robots_unreachable"));
		expect(r.elapsed).toBeLessThan(1500);
		expect(r.workers.every((w: { reaped: boolean }) => w.reaped)).toBe(true);
	},
);
native.each(["wrong-name", "untrusted"])(
	"native robots refuses %s TLS before GET",
	(mode) => {
		const r = robotsRuntimeFixture(mode);
		expect(r.result).toEqual(refused("certificate_invalid"));
		expect(r.received).toHaveLength(0);
		expect(r.attempts).toHaveLength(1);
	},
);
native.each(["success", "preconnect", "cap-exact"])(
	"native robots preserves %s pin Host SNI TLS and limits",
	(mode) => {
		const r = robotsRuntimeFixture(mode);
		expect(r.result).toEqual(
			mode === "cap-exact"
				? { outcome: "allowed" }
				: refused("robots_disallowed"),
		);
		expect(r.received).toHaveLength(1);
		expect(r.attempts).toHaveLength(mode === "preconnect" ? 2 : 1);
		expect(r.node).toBe("24.21.0");
		expect(r.bun).toBe("undefined");
		expect(r.globalFetches).toBe(0);
		expect(r.sni).toEqual(["s3-fixture.example.com"]);
		expect(r.received[0]).toMatchObject({
			host: "s3-fixture.example.com",
			method: "GET",
			encoding: "identity",
			accept: "text/plain",
			ip: mode === "preconnect" ? "1.1.1.1" : "93.184.216.34",
		});
		for (const a of r.attempts) {
			expect(a.command).toBe("/usr/bin/prlimit");
			expect(a.options.env).toEqual({});
			expect(a.options.shell).toBe(false);
			expect(a.args).toContain("--permission");
		}
	},
);
native.each(["redirect-good", "redirect-blocked", "redirect-rebind"])(
	"native robots rechecks each %s hop without automatic follow",
	(mode) => {
		const r = robotsRuntimeFixture(mode);
		expect(r.result).toEqual(
			refused(
				mode === "redirect-good"
					? "robots_disallowed"
					: mode === "redirect-rebind"
						? "address_not_public"
						: "redirect_refused",
			),
		);
		expect(r.received.map((v: { path: string }) => v.path)).toEqual(
			mode === "redirect-good" ? ["/robots.txt", "/policy"] : ["/robots.txt"],
		);
		expect(r.lookups).toEqual(
			Array(mode === "redirect-blocked" ? 1 : 2).fill("s3-fixture.example.com"),
		);
	},
);
native.each(["404", "503"])(
	"native robots retains HTTP %s semantics",
	(mode) => {
		const r = robotsRuntimeFixture(mode);
		expect(r.result).toEqual(
			mode === "404"
				? { outcome: "allowed" }
				: refused("robots_unreachable", true),
		);
		expect(r.telemetry[0].readers).toBe(0);
	},
);
native(
	"native robots RSS sampler detects deliberate 64 MiB buffering control",
	() => {
		const r = robotsRuntimeFixture("buffer-control");
		expect(r.result).toEqual(refused("robots_disallowed"));
		expect(
			r.workers[0].peakKiB * 1024 - r.telemetry[0].started,
		).toBeGreaterThan(48 * 1024 * 1024);
	},
);
