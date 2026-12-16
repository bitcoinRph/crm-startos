import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { db, RateSource } from "@crm/db";
import { SETTINGS_ID, writeReportingCurrency } from "@crm/db/settings";
import type { AgentTriggerService } from "../src/agent/agent-trigger.service";
import type { CompaniesService } from "../src/companies/companies.service";
import type { ContactsService } from "../src/contacts/contacts.service";
import { ActivityStampService } from "../src/crm/activity-stamp.service";
import { ConversionService } from "../src/currency/conversion.service";
import { DealsService } from "../src/deals/deals.service";
import { FieldsService } from "../src/fields/fields.service";
import { RecordChangesService } from "../src/record-changes/record-changes.service";
import { withDiscardedCrmEvents } from "./agent-trigger.stub";

const suffix = process.env.TEST_RUN_ID ?? "record-changes-spec";
const userId = `user-${suffix}`;
const domain = `ledger-${suffix}.test`;

const agent = {
	withCrmEvents: withDiscardedCrmEvents,
} as unknown as AgentTriggerService;

const conversion = new ConversionService(db);
const deals = new DealsService(
	db,
	agent,
	new ActivityStampService(db),
	conversion,
	new FieldsService(db, { fieldBackfill: async () => undefined } as never),
);
const changes = new RecordChangesService(
	db,
	{} as ContactsService,
	{} as CompaniesService,
	deals,
);

let companyId: string;
let previousReportingCurrency: string | null = null;

async function rate(value: string, source: RateSource) {
	await db.exchangeRate.upsert({
		where: {
			baseCurrency_quoteCurrency_source: {
				baseCurrency: "USD",
				quoteCurrency: "EUR",
				source,
			},
		},
		create: {
			baseCurrency: "USD",
			quoteCurrency: "EUR",
			rate: value,
			asOf: new Date("2026-08-01T00:00:00.000Z"),
			source,
		},
		update: { rate: value },
	});
}

async function clearRates() {
	await db.exchangeRate.deleteMany({
		where: { baseCurrency: "USD", quoteCurrency: "EUR" },
	});
}

async function newDeal(name: string) {
	const created = await deals.create({
		name: `${name} ${suffix}`,
		companyId,
		ownerId: userId,
		amountCents: 100_000,
		currency: "EUR",
	});
	return created.id;
}

function lastChange(dealId: string, column: string) {
	return db.recordChange.findFirstOrThrow({
		where: {
			entity: "DEAL",
			recordId: dealId,
			operation: "UPDATE",
			before: { path: [column], not: "null" },
		},
		orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
	});
}

async function stored(dealId: string) {
	const row = await db.deal.findUniqueOrThrow({ where: { id: dealId } });
	return {
		amount: row.amount?.toFixed(2),
		currency: row.currency,
		baseAmount: row.baseAmount?.toFixed(2),
		fxRate: row.fxRate?.toFixed(2),
	};
}

beforeAll(async () => {
	const existing = await db.appSetting.findUnique({
		where: { id: SETTINGS_ID },
		select: { reportingCurrency: true },
	});
	previousReportingCurrency = existing?.reportingCurrency ?? null;
	await writeReportingCurrency(db, "USD");
	await clearRates();

	await db.user.upsert({
		where: { id: userId },
		create: {
			id: userId,
			name: "Ledger Tester",
			email: `ledger@${domain}`,
			emailVerified: true,
		},
		update: {},
	});
	const company = await db.company.upsert({
		where: { domain },
		create: { name: `Ledger Co ${suffix}`, domain },
		update: {},
		select: { id: true },
	});
	companyId = company.id;
});

afterAll(async () => {
	await db.deal.deleteMany({ where: { companyId } });
	await db.company.deleteMany({ where: { domain } });
	await db.user.deleteMany({ where: { id: userId } });
	await clearRates();
	if (previousReportingCurrency) {
		await writeReportingCurrency(db, previousReportingCurrency);
	} else {
		await db.appSetting.updateMany({ data: { reportingCurrency: null } });
	}
	await conversion.rerateAll();
});

describe("undoing a deal amount edit", () => {
	it("restores the rate the deal was frozen at, not today's rate", async () => {
		await rate("1.10", RateSource.MANUAL);
		const dealId = await newDeal("Amount");
		expect(await stored(dealId)).toMatchObject({
			amount: "1000.00",
			baseAmount: "1100.00",
			fxRate: "1.10",
		});

		await rate("1.30", RateSource.MANUAL);
		await deals.update(dealId, { amountCents: 200_000 });
		expect(await stored(dealId)).toMatchObject({
			amount: "2000.00",
			baseAmount: "2600.00",
			fxRate: "1.30",
		});

		const change = await lastChange(dealId, "amount");
		await changes.revert(change.id, userId);

		expect(await stored(dealId)).toEqual({
			amount: "1000.00",
			currency: "EUR",
			baseAmount: "1100.00",
			fxRate: "1.10",
		});
	});

	it("restores the frozen rate when a currency edit is undone", async () => {
		await rate("1.10", RateSource.MANUAL);
		const dealId = await newDeal("Currency");

		await rate("1.30", RateSource.MANUAL);
		await deals.update(dealId, { currency: "USD" });
		expect(await stored(dealId)).toMatchObject({
			currency: "USD",
			baseAmount: "1000.00",
		});

		const change = await lastChange(dealId, "currency");
		await changes.revert(change.id, userId);

		expect(await stored(dealId)).toEqual({
			amount: "1000.00",
			currency: "EUR",
			baseAmount: "1100.00",
			fxRate: "1.10",
		});
	});

	it("still refuses when the amount changed again", async () => {
		await rate("1.10", RateSource.MANUAL);
		const dealId = await newDeal("Conflict");
		await deals.update(dealId, { amountCents: 200_000 });
		const change = await lastChange(dealId, "amount");
		await deals.update(dealId, { amountCents: 300_000 });

		await expect(changes.revert(change.id, userId)).rejects.toMatchObject({
			code: "CONFLICT",
		});
		expect((await stored(dealId)).amount).toBe("3000.00");
	});
});
