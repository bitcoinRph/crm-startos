import { afterEach, expect, it, mock } from "bun:test";
import { db } from "@crm/db";
import { claimCompanyResearchAttempt } from "../agent/lib/company-research-attempt";

const trackingCounter = db.trackingCounter;
const prefix = `boundary-${crypto.randomUUID()}`;

afterEach(async () => {
	Object.assign(db, { trackingCounter });
	mock.restore();
	await db.trackingCounter.deleteMany({
		where: { key: { startsWith: `research:attempt:${prefix}` } },
	});
});

it("admits one of twenty simultaneous attempts and retains the marker past the deadline by one day", async () => {
	const sessionId = `${prefix}-parallel`;
	const reservedAt = Date.now();
	const attempts = await Promise.all(
		Array.from({ length: 20 }, () =>
			claimCompanyResearchAttempt(sessionId, reservedAt),
		),
	);
	expect(attempts.filter(Boolean)).toHaveLength(1);
	const row = await db.trackingCounter.findUniqueOrThrow({
		where: { key: `research:attempt:${sessionId}` },
	});
	expect(row.value).toBe(1);
	expect(row.expiresAt.getTime()).toBe(
		reservedAt + 45_000 + 24 * 60 * 60 * 1000,
	);
	expect(await claimCompanyResearchAttempt(sessionId, reservedAt)).toBe(false);
});

it("refuses an ambiguous acknowledged-create failure without a second create", async () => {
	const sessionId = `${prefix}-ambiguous`;
	const create = mock(
		async (input: Parameters<typeof trackingCounter.create>[0]) => {
			await trackingCounter.create(input);
			throw new Error("synthetic acknowledgement loss after commit");
		},
	);
	Object.assign(db, { trackingCounter: { create } });
	expect(await claimCompanyResearchAttempt(sessionId, Date.now())).toBe(false);
	expect(create).toHaveBeenCalledTimes(1);
	const row = await trackingCounter.findUnique({
		where: { key: `research:attempt:${sessionId}` },
	});
	expect(row?.value).toBe(1);
});
