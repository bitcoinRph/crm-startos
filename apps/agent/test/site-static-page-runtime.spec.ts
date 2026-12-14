import { afterEach, expect, it } from "bun:test";
import { db } from "@crm/db";
import { staticBudgetRuntimeFixture } from "./site-static-budget-runtime-fixture";
import { assertStaticRuntimeSandbox } from "./site-static-runtime-preflight";

if (process.env.S2C_REAL_RUNTIME === "1") assertStaticRuntimeSandbox();

afterEach(async () => {
	if (process.env.S2C_REAL_RUNTIME !== "1") return;
	await db.trackingCounter.deleteMany({
		where: { key: { startsWith: "site:get:" } },
	});
});

it.skipIf(process.env.S2C_REAL_RUNTIME !== "1").each([
	["blocked-initial", "target_invalid", [], 0],
	["deny", "robots_disallowed", ["/robots.txt"], 1],
	["robots-error", "robots_unreachable", ["/robots.txt"], 1],
	["robots-unsupported", "robots_unsupported", ["/robots.txt"], 1],
	["robots-blocked-redirect", "redirect_refused", ["/robots.txt"], 1],
	["blocked-redirect", "redirect_refused", ["/robots.txt", "/"], 2],
	["offorigin-redirect", "redirect_refused", ["/robots.txt", "/"], 2],
	["private-redirect", "redirect_refused", ["/robots.txt", "/"], 2],
	["private-dns", "address_not_public", ["/robots.txt", "/"], 3],
	[
		"document-private-dns",
		"address_not_public",
		["/robots.txt", "/", "/robots.txt"],
		4,
	],
	["path-deny", "robots_disallowed", ["/robots.txt", "/", "/robots.txt"], 3],
	["fresh-deny", "robots_disallowed", ["/robots.txt", "/", "/robots.txt"], 3],
	["cancel-robots", "cancelled", ["/robots.txt"], 1],
	["cancel-document", "cancelled", ["/robots.txt", "/"], 2],
] as const)(
	"native page admission %s refuses without document output",
	(mode, reason, paths, dns) => {
		const observed = staticBudgetRuntimeFixture(mode, "document");
		expect(observed.result).toMatchObject({ outcome: "refused", reason });
		expect(observed.result).not.toHaveProperty("html");
		expect(observed.result).not.toHaveProperty("finalUrl");
		expect(observed.received.map((request) => request.path)).toEqual([
			...paths,
		]);
		expect(observed.lookups).toEqual(Array(dns).fill("budget.example.com"));
		expect(observed.count).toBe(paths.length);
		expect(observed.attempts).toBe(paths.length);
		expect(observed.connections).toBe(paths.length);
		expect(observed.environments).toEqual(paths.map(() => ({})));
		expect(observed.received.map((request) => request.count)).toEqual(
			paths.map((_, index) => index + 1),
		);
	},
);

it.skipIf(process.env.S2C_REAL_RUNTIME !== "1").each([
	["success", ["/robots.txt", "/"], "https://budget.example.com/"],
	[
		"robots-redirect",
		["/robots.txt", "/rules", "/"],
		"https://budget.example.com/",
	],
	[
		"path-allow",
		["/robots.txt", "/", "/robots.txt", "/private?public=1"],
		"https://budget.example.com/private?public=1",
	],
] as const)(
	"native page admission %s preserves the admitted final URL",
	(mode, paths, finalUrl) => {
		const observed = staticBudgetRuntimeFixture(mode, "document");
		expect(observed.result).toEqual({
			outcome: "read",
			html: "synthetic",
			finalUrl,
			bytes: 9,
		});
		expect(observed.received.map((request) => request.path)).toEqual([
			...paths,
		]);
		expect(observed.received.map((request) => request.method)).toEqual(
			paths.map(() => "GET"),
		);
		expect(observed.received.map((request) => request.count)).toEqual(
			paths.map((_, index) => index + 1),
		);
		expect(observed.lookups).toHaveLength(paths.length);
		expect(observed.count).toBe(paths.length);
		expect(observed.attempts).toBe(paths.length);
		expect(observed.sni).toEqual(paths.map(() => "budget.example.com"));
		expect(observed.environments).toEqual(paths.map(() => ({})));
		expect(observed.node).toBe("24.21.0");
		expect(observed.bun).toBe("undefined");
	},
	20_000,
);

it.skipIf(process.env.S2C_REAL_RUNTIME !== "1").each([0, 1, 2, 3])(
	"native page budget boundary %s stays pending without a false missing page",
	async (available) => {
		await db.$executeRaw`
			INSERT INTO "trackingCounter" ("key", "value", "expiresAt")
			SELECT 'site:get:' || to_char(instant, 'YYYY-MM-DD'), ${60 - available}::int,
				date_trunc('day', instant) + interval '1 day'
			FROM (SELECT statement_timestamp() AT TIME ZONE 'UTC' AS instant) AS clock
		`;
		const observed = staticBudgetRuntimeFixture("budget", "document");
		expect(observed.result).toEqual({
			outcome: "refused",
			reason: "site_get_refused",
			status: "PENDING",
			retryable: false,
		});
		expect(observed.result).not.toHaveProperty("html");
		expect(observed.count).toBe(60);
		expect(observed.attempts).toBe(available);
		expect(observed.connections).toBe(available);
		expect(observed.received.map((request) => request.path)).toEqual(
			["/robots.txt", "/", "/robots.txt"].slice(0, available),
		);
		expect(observed.received.map((request) => request.count)).toEqual(
			Array.from({ length: available }, (_, index) => 61 - available + index),
		);
	},
);
