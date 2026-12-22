import { type Db, db } from "@crm/db";
import { SITE_TARGET } from "./site-target-config";

export async function reserveSiteGet(
	database: Pick<Db, "$queryRaw"> = db,
): Promise<boolean> {
	try {
		const charged = await database.$queryRaw<{ value: number }[]>`
		WITH clock AS MATERIALIZED (
			SELECT pg_catalog.statement_timestamp() AT TIME ZONE 'UTC' AS instant
		), day_budget AS MATERIALIZED (
			SELECT 'site:get:' || to_char(instant, 'YYYY-MM-DD') AS key,
				date_trunc('day', instant) + interval '1 day' AS expiry
			FROM clock
		)
		INSERT INTO "trackingCounter" ("key", "value", "expiresAt")
		SELECT key, 1, expiry FROM day_budget
		ON CONFLICT ("key") DO UPDATE
			SET "value" = "trackingCounter"."value" + 1
			WHERE pg_typeof("trackingCounter"."value") = 'integer'::regtype
				AND "trackingCounter"."value" >= 0
				AND "trackingCounter"."value" < ${SITE_TARGET.dailyReadLimit}::int
				AND "trackingCounter"."expiresAt" = EXCLUDED."expiresAt"
		RETURNING "value"
		`;
		return charged.length === 1;
	} catch {
		return false;
	}
}
