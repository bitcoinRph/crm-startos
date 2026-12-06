import { afterEach, describe, expect, it } from "bun:test";
import { type Db, db, Prisma } from "@crm/db";
import { reserveSiteGet } from "../agent/lib/site-read-budget";

const prefix = "site:get:";

async function rows(database: Pick<Db, "$queryRaw"> = db) {
	return database.$queryRaw<
		{
			key: string;
			value: string | null;
			expiresAt: Date | null;
			xmin: string;
			ctid: string;
		}[]
	>`
		SELECT "key", "value"::text, "expiresAt", xmin::text, ctid::text
		FROM "trackingCounter" WHERE "key" LIKE ${`${prefix}%`} ORDER BY "key"
	`;
}

function databaseClock(database: Pick<Db, "$queryRaw">): Pick<Db, "$queryRaw"> {
	return {
		$queryRaw<T>(
			query: TemplateStringsArray | Prisma.Sql,
			...values: unknown[]
		) {
			const sql = "sql" in query ? query : new Prisma.Sql(query, values);
			expect(
				sql.text.match(/pg_catalog\.statement_timestamp\(\)/g),
			).toHaveLength(1);
			return database.$queryRaw<T>(
				new Prisma.Sql(
					sql.strings.map((part) =>
						part.replace(
							"pg_catalog.statement_timestamp()",
							"current_setting('site_budget_test.instant')::timestamptz",
						),
					),
					sql.values,
				),
			);
		},
	};
}

afterEach(async () => {
	await db.trackingCounter.deleteMany({
		where: { key: { startsWith: prefix } },
	});
});

describe("install-wide site GET reservations", () => {
	it("admits exactly 60 of 120 concurrent attempts on an absent row", async () => {
		const results = await Promise.all(
			Array.from({ length: 120 }, () => reserveSiteGet()),
		);
		expect(results.filter(Boolean)).toHaveLength(60);
		expect(results.filter((result) => !result)).toHaveLength(60);
		expect(
			await db.trackingCounter.findMany({
				where: { key: { startsWith: prefix } },
			}),
		).toMatchObject([{ value: 60 }]);
		const before = await rows();
		expect(
			await Promise.all(Array.from({ length: 20 }, () => reserveSiteGet())),
		).toEqual(Array(20).fill(false));
		expect(await rows()).toEqual(before);
	});

	it.each(["Pacific/Honolulu", "Asia/Tokyo"])(
		"changes the shared day exactly at UTC midnight in %s",
		async (timezone) => {
			await db.$transaction(async (tx) => {
				await tx.$queryRaw`SELECT set_config('TimeZone', ${timezone}, true)`;
				await tx.$executeRaw`
					INSERT INTO "trackingCounter" ("key", "value", "expiresAt")
					VALUES ('site:get:2026-12-31', 59, TIMESTAMP '2027-01-01 00:00:00')
				`;
				const clock = databaseClock(tx);
				await tx.$queryRaw`SELECT set_config('site_budget_test.instant', '2026-12-31T23:59:59.999999Z', true)`;
				expect(await reserveSiteGet(clock)).toBe(true);
				expect(await reserveSiteGet(clock)).toBe(false);
				await tx.$queryRaw`SELECT set_config('site_budget_test.instant', '2027-01-01T00:00:00Z', true)`;
				expect(await reserveSiteGet(clock)).toBe(true);
				await tx.$queryRaw`SELECT set_config('site_budget_test.instant', '2027-01-01T00:00:00.000001Z', true)`;
				expect(await reserveSiteGet(clock)).toBe(true);
				expect(
					await tx.trackingCounter.findMany({ orderBy: { key: "asc" } }),
				).toEqual([
					{
						key: "site:get:2026-12-31",
						value: 60,
						expiresAt: new Date("2027-01-01T00:00:00Z"),
					},
					{
						key: "site:get:2027-01-01",
						value: 2,
						expiresAt: new Date("2027-01-02T00:00:00Z"),
					},
				]);
			});
		},
	);

	it.each([0, 60, 61, 2147483647, -2147483648])(
		"handles stored integer %i without resetting or overflowing",
		async (value) => {
			await db.$executeRaw`
				INSERT INTO "trackingCounter" ("key", "value", "expiresAt")
				SELECT ${prefix} || to_char(instant AT TIME ZONE 'UTC', 'YYYY-MM-DD'), ${value}::int,
					date_trunc('day', instant AT TIME ZONE 'UTC') + interval '1 day'
				FROM (SELECT pg_catalog.statement_timestamp() AS instant) AS clock
			`;
			const before = await rows();
			expect(await reserveSiteGet()).toBe(value === 0);
			if (value !== 0) expect(await rows()).toEqual(before);
			else
				expect(await db.trackingCounter.findMany()).toMatchObject([
					{ value: 1 },
				]);
		},
	);

	it.each(["value", "expiresAt"])(
		"refuses a null %s in a corrupt table without writing",
		async (field) => {
			await db.$transaction(async (tx) => {
				await tx.$executeRaw`
					CREATE TEMP TABLE "trackingCounter" (
						"key" text PRIMARY KEY, "value" integer, "expiresAt" timestamp(3)
					) ON COMMIT DROP
				`;
				await tx.$executeRaw`
					INSERT INTO "trackingCounter" ("key", "value", "expiresAt")
					SELECT ${prefix} || to_char(instant AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
						CASE WHEN ${field}::text = 'value' THEN NULL ELSE 1 END,
						CASE WHEN ${field}::text = 'expiresAt' THEN NULL
							ELSE date_trunc('day', instant AT TIME ZONE 'UTC') + interval '1 day' END
					FROM (SELECT pg_catalog.statement_timestamp() AS instant) AS clock
				`;
				const before = await rows(tx);
				expect(await reserveSiteGet(tx)).toBe(false);
				expect(await rows(tx)).toEqual(before);
			});
		},
	);

	it("refuses a fractional counter in a corrupt table without writing", async () => {
		await db.$transaction(async (tx) => {
			await tx.$executeRaw`
				CREATE TEMP TABLE "trackingCounter" (
					"key" text PRIMARY KEY, "value" numeric, "expiresAt" timestamp(3)
				) ON COMMIT DROP
			`;
			await tx.$executeRaw`
				INSERT INTO "trackingCounter" ("key", "value", "expiresAt")
				SELECT ${prefix} || to_char(instant AT TIME ZONE 'UTC', 'YYYY-MM-DD'), 0.5,
					date_trunc('day', instant AT TIME ZONE 'UTC') + interval '1 day'
				FROM (SELECT pg_catalog.statement_timestamp() AS instant) AS clock
			`;
			const before = await rows(tx);
			expect(await reserveSiteGet(tx)).toBe(false);
			expect(await rows(tx)).toEqual(before);
		});
	});

	it("fails closed on a database write error with zero counter writes", async () => {
		const before = await rows();
		const result = await db.$transaction(async (tx) => {
			await tx.$executeRaw`SET TRANSACTION READ ONLY`;
			return reserveSiteGet(tx);
		});
		expect(result).toBe(false);
		expect(await rows()).toEqual(before);
	});

	it.each(["0 days", "1 hour", "2 days"])(
		"refuses a corrupt expiry at day start plus %s without writing",
		async (offset) => {
			await db.$executeRaw`
				INSERT INTO "trackingCounter" ("key", "value", "expiresAt")
				SELECT ${prefix} || to_char(instant AT TIME ZONE 'UTC', 'YYYY-MM-DD'), 1,
					date_trunc('day', instant AT TIME ZONE 'UTC') + ${offset}::interval
				FROM (SELECT pg_catalog.statement_timestamp() AS instant) AS clock
			`;
			const before = await rows();
			expect(await reserveSiteGet()).toBe(false);
			expect(await rows()).toEqual(before);
		},
	);

	it("refuses a negative stored count without writing", async () => {
		await db.$executeRaw`
			INSERT INTO "trackingCounter" ("key", "value", "expiresAt")
			SELECT ${prefix} || to_char(instant AT TIME ZONE 'UTC', 'YYYY-MM-DD'), -1,
				date_trunc('day', instant AT TIME ZONE 'UTC') + interval '1 day'
			FROM (SELECT pg_catalog.statement_timestamp() AS instant) AS clock
		`;
		const before = await rows();
		expect(await reserveSiteGet()).toBe(false);
		expect(await rows()).toEqual(before);
	});

	it("reserves 59 to 60 and refuses the next attempt without writing", async () => {
		await db.$executeRaw`
			INSERT INTO "trackingCounter" ("key", "value", "expiresAt")
			SELECT ${prefix} || to_char(instant AT TIME ZONE 'UTC', 'YYYY-MM-DD'), 59,
				date_trunc('day', instant AT TIME ZONE 'UTC') + interval '1 day'
			FROM (SELECT pg_catalog.statement_timestamp() AS instant) AS clock
		`;
		expect(await reserveSiteGet()).toBe(true);
		expect(await db.trackingCounter.findMany()).toMatchObject([{ value: 60 }]);
		const before = await rows();
		expect(await reserveSiteGet()).toBe(false);
		expect(await rows()).toEqual(before);
	});
});
