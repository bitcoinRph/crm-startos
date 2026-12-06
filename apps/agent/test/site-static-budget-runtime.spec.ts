import { afterEach, expect, it } from "bun:test";
import { db } from "@crm/db";
import { staticBudgetRuntimeFixture } from "./site-static-budget-runtime-fixture";
import { assertStaticRuntimeSandbox } from "./site-static-runtime-preflight";

if (process.env.S2C_REAL_RUNTIME === "1") assertStaticRuntimeSandbox();

afterEach(async () => {
	if (process.env.S2C_REAL_RUNTIME !== "1") return;
	await db.$executeRaw`ALTER ROLE surgical RESET default_transaction_read_only`;
	await db.trackingCounter.deleteMany({
		where: { key: { startsWith: "site:get:" } },
	});
});

async function seed(value: number) {
	await db.$executeRaw`
		INSERT INTO "trackingCounter" ("key", "value", "expiresAt")
		SELECT 'site:get:' || to_char(instant, 'YYYY-MM-DD'), ${value}::int,
			date_trunc('day', instant) + interval '1 day'
		FROM (SELECT statement_timestamp() AT TIME ZONE 'UTC' AS instant) AS clock
	`;
}

for (const resource of ["document", "robots"] as const) {
	it.skipIf(process.env.S2C_REAL_RUNTIME !== "1").each([
		[
			"success",
			resource === "document" ? 2 : 1,
			resource === "document" ? 2 : 1,
			resource === "document" ? [1, 2] : [1],
		],
		[
			"preconnect",
			resource === "document" ? 4 : 2,
			resource === "document" ? 2 : 1,
			resource === "document" ? [2, 4] : [2],
		],
		[
			"redirect",
			resource === "document" ? 4 : 2,
			resource === "document" ? 4 : 2,
			resource === "document" ? [1, 2, 3, 4] : [1, 2],
		],
		[
			"get-reset",
			resource === "document" ? 2 : 1,
			resource === "document" ? 2 : 1,
			resource === "document" ? [1, 2] : [1],
		],
	] as const)(
		`charges each native ${resource} %s GET attempt before packets`,
		async (mode, attempts, gets, counts) => {
			const observed = staticBudgetRuntimeFixture(mode, resource);
			expect(observed.count).toBe(attempts);
			expect(observed.attempts).toBe(attempts);
			expect(observed.received).toHaveLength(gets);
			expect(observed.received.map((request) => request.count)).toEqual([
				...counts,
			]);
			for (const request of observed.received) {
				expect(request.method).toBe("GET");
				expect(request.host).toBe("budget.example.com");
			}
			expect(observed.environments).toEqual(
				Array.from({ length: attempts }, () => ({})),
			);
			expect(observed.node).toBe("24.21.0");
			expect(observed.bun).toBe("undefined");
			expect(observed.result.outcome).toBe(
				mode === "get-reset"
					? "refused"
					: resource === "robots"
						? "allowed"
						: "read",
			);
			if (mode === "get-reset") expect(observed.result.retryable).toBe(false);
			if (mode === "redirect")
				expect(observed.received.map((request) => request.path)).toEqual(
					resource === "robots"
						? ["/robots.txt", "/rules"]
						: ["/robots.txt", "/", "/robots.txt", "/page"],
				);
		},
	);

	it.skipIf(process.env.S2C_REAL_RUNTIME !== "1")(
		`exhausted native ${resource} budget sends zero packets`,
		async () => {
			await seed(60);
			const observed = staticBudgetRuntimeFixture("exhausted", resource);
			expect(observed.attempts).toBe(0);
			expect(observed.connections).toBe(0);
			expect(observed.received).toEqual([]);
			expect(observed.count).toBe(60);
			expect(observed.result).toMatchObject({
				outcome: "refused",
				retryable: false,
			});
		},
	);

	it.skipIf(process.env.S2C_REAL_RUNTIME !== "1")(
		`native ${resource} database write error sends zero packets`,
		async () => {
			await seed(0);
			await db.$executeRaw`ALTER ROLE surgical SET default_transaction_read_only = on`;
			const observed = staticBudgetRuntimeFixture("db-error", resource);
			expect(observed.attempts).toBe(0);
			expect(observed.connections).toBe(0);
			expect(observed.received).toEqual([]);
			expect(observed.count).toBe(0);
			expect(observed.result).toMatchObject({
				outcome: "refused",
				retryable: false,
			});
		},
	);

	it
		.skipIf(process.env.S2C_REAL_RUNTIME !== "1")
		.each(["preconnect-near-cap", "redirect-near-cap"])(
		`native ${resource} %s refuses the next attempt at 60`,
		async (mode) => {
			await seed(59);
			const observed = staticBudgetRuntimeFixture(mode, resource);
			expect(observed.count).toBe(60);
			expect(observed.attempts).toBe(1);
			expect(observed.received).toHaveLength(
				mode === "preconnect-near-cap" ? 0 : 1,
			);
			expect(observed.connections).toBe(mode === "preconnect-near-cap" ? 0 : 1);
			expect(observed.result).toMatchObject({
				outcome: "refused",
				retryable: false,
			});
		},
	);
}
