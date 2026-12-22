import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	it,
	setSystemTime,
} from "bun:test";
import { DealStage, db } from "@crm/db";
import {
	SETTINGS_ID,
	writeReportingCurrency,
	writeWorkspaceTimeZone,
} from "@crm/db/settings";
import { ActivitiesService } from "../src/activities/activities.service";
import type { AgentTriggerService } from "../src/agent/agent-trigger.service";
import { ActivityStampService } from "../src/crm/activity-stamp.service";
import { ConversionService } from "../src/currency/conversion.service";
import { DashboardService } from "../src/dashboard/dashboard.service";
import { DealsService } from "../src/deals/deals.service";
import { FieldsService } from "../src/fields/fields.service";
import { withDiscardedCrmEvents } from "./agent-trigger.stub";

const suffix = process.env.TEST_RUN_ID ?? "time-zone-spec";
const userId = `user-${suffix}`;
const domain = `time-zone-${suffix}.test`;
const LOS_ANGELES = "America/Los_Angeles";

const conversion = new ConversionService(db);
const activities = new ActivitiesService(db, new ActivityStampService(db));
const dashboard = new DashboardService(db, conversion);
const deals = new DealsService(
	db,
	{ withCrmEvents: withDiscardedCrmEvents } as unknown as AgentTriggerService,
	new ActivityStampService(db),
	conversion,
	new FieldsService(db, { fieldBackfill: async () => undefined } as never),
);

let companyId: string;
let previousReportingCurrency: string | null = null;
let previousTimeZone: string | null = null;

const listInput = {
	q: "",
	page: 1,
	pageSize: 25,
	sort: "",
	dir: "desc" as const,
	status: "open",
	owner: [userId],
	stage: [],
	closing: ["overdue"],
	fields: {},
	archived: false,
};

async function seed(
	name: string,
	data: {
		stage: DealStage;
		closedAt?: Date;
		expectedCloseDate?: Date;
	},
) {
	await db.deal.create({
		data: {
			name: `${name} ${suffix}`,
			companyId,
			ownerId: userId,
			amount: 100,
			currency: "USD",
			baseAmount: 100,
			baseCurrency: "USD",
			...data,
		},
	});
}

async function seedTask(subject: string, dueAt: string) {
	await db.activity.create({
		data: {
			type: "TASK",
			subject: `${subject} ${suffix}`,
			dueAt: new Date(dueAt),
			companyId,
			createdById: userId,
		},
	});
}

async function overdueTaskNames(timeZone?: string) {
	const summary = await dashboard.summary(userId, { scope: "me", timeZone });
	return summary.overdueTasks
		.map((task) => (task.subject ?? "").replace(` ${suffix}`, ""))
		.sort();
}

async function overdueNames(timeZone?: string) {
	const result = await deals.list({ ...listInput, timeZone });
	return result.rows.map((row) => row.name.replace(` ${suffix}`, "")).sort();
}

beforeAll(async () => {
	const existing = await db.appSetting.findUnique({
		where: { id: SETTINGS_ID },
		select: { reportingCurrency: true, timeZone: true },
	});
	previousReportingCurrency = existing?.reportingCurrency ?? null;
	previousTimeZone = existing?.timeZone ?? null;
	await writeReportingCurrency(db, "USD");

	await db.user.upsert({
		where: { id: userId },
		create: {
			id: userId,
			name: "Time Zone Tester",
			email: `owner@${domain}`,
			emailVerified: true,
		},
		update: {},
	});
	const company = await db.company.upsert({
		where: { domain },
		create: { name: `Time Zone Co ${suffix}`, domain },
		update: {},
		select: { id: true },
	});
	companyId = company.id;

	await seed("Won at December start", {
		stage: DealStage.CLOSED_WON,
		closedAt: new Date("2026-12-01T03:00:00Z"),
	});
	await seed("Due today", {
		stage: DealStage.CONTRACT_SENT,
		expectedCloseDate: new Date("2026-12-16T00:00:00Z"),
	});
	await seed("Due yesterday", {
		stage: DealStage.CONTRACT_SENT,
		expectedCloseDate: new Date("2026-12-15T00:00:00Z"),
	});
});

afterEach(async () => {
	setSystemTime();
	await writeWorkspaceTimeZone(db, null);
});

afterAll(async () => {
	await db.activity.deleteMany({ where: { companyId } });
	await db.deal.deleteMany({ where: { companyId } });
	await db.company.deleteMany({ where: { domain } });
	await db.user.deleteMany({ where: { id: userId } });
	if (previousReportingCurrency) {
		await writeReportingCurrency(db, previousReportingCurrency);
	} else {
		await db.appSetting.updateMany({ data: { reportingCurrency: null } });
	}
	await writeWorkspaceTimeZone(db, previousTimeZone);
});

describe("the dashboard months", () => {
	it("counts a deal closed at 03:00Z on 1 December in December for UTC", async () => {
		setSystemTime(new Date("2026-12-15T12:00:00Z"));
		const summary = await dashboard.summary(userId, { scope: "me" });

		expect(summary.wonThisMonth.count).toBe(1);
		expect(summary.wonPrevMonth.count).toBe(0);
		expect(summary.trend.at(-1)?.month).toBe("Dec");
		expect(summary.trend.at(-1)?.won).toBe(100_00);
	});

	it("counts the same deal in November for Los Angeles", async () => {
		setSystemTime(new Date("2026-12-15T12:00:00Z"));
		const summary = await dashboard.summary(userId, {
			scope: "me",
			timeZone: LOS_ANGELES,
		});

		expect(summary.wonThisMonth.count).toBe(0);
		expect(summary.wonPrevMonth.count).toBe(1);
		expect(summary.trend.at(-1)?.won).toBe(0);
		expect(summary.trend.at(-2)?.month).toBe("Nov");
		expect(summary.trend.at(-2)?.won).toBe(100_00);
	});
});

describe("a deal due today", () => {
	it("is not overdue at 00:30Z in UTC", async () => {
		setSystemTime(new Date("2026-12-16T00:30:00Z"));

		expect(await overdueNames()).toEqual(["Due yesterday"]);
	});

	it("is not overdue at 00:30Z in Los Angeles", async () => {
		setSystemTime(new Date("2026-12-16T00:30:00Z"));

		expect(await overdueNames(LOS_ANGELES)).toEqual([]);
	});

	it("is overdue the next local day", async () => {
		setSystemTime(new Date("2026-12-17T08:30:00Z"));

		expect(await overdueNames(LOS_ANGELES)).toEqual([
			"Due today",
			"Due yesterday",
		]);
	});
});

describe("a task due today", () => {
	beforeAll(async () => {
		await seedTask("Task due at midnight in UTC", "2026-12-16T00:00:00Z");
		await seedTask(
			"Task due at midnight in Los Angeles",
			"2026-12-16T08:00:00Z",
		);
		await seedTask("Task due yesterday in Los Angeles", "2026-12-15T08:00:00Z");
	});

	it("is not overdue on the dashboard later that day in UTC", async () => {
		setSystemTime(new Date("2026-12-16T20:00:00Z"));

		expect(await overdueTaskNames("UTC")).toEqual([
			"Task due yesterday in Los Angeles",
		]);
	});

	it("is not overdue on the dashboard later that day in the workspace zone", async () => {
		setSystemTime(new Date("2026-12-16T20:00:00Z"));
		await writeWorkspaceTimeZone(db, LOS_ANGELES);

		expect(await overdueTaskNames()).toEqual([
			"Task due at midnight in UTC",
			"Task due yesterday in Los Angeles",
		]);
	});

	it("is overdue on the dashboard the next local day", async () => {
		setSystemTime(new Date("2026-12-17T08:30:00Z"));
		await writeWorkspaceTimeZone(db, LOS_ANGELES);

		expect(await overdueTaskNames()).toEqual([
			"Task due at midnight in Los Angeles",
			"Task due at midnight in UTC",
			"Task due yesterday in Los Angeles",
		]);
	});

	it("is upcoming, not overdue, in my tasks later that day", async () => {
		setSystemTime(new Date("2026-12-16T20:00:00Z"));
		await writeWorkspaceTimeZone(db, LOS_ANGELES);

		const names = async (window: "overdue" | "upcoming") =>
			(await activities.myTasks({ window, limit: 25 }, userId))
				.map((task) => (task.subject ?? "").replace(` ${suffix}`, ""))
				.sort();

		expect(await names("overdue")).toEqual([
			"Task due at midnight in UTC",
			"Task due yesterday in Los Angeles",
		]);
		expect(await names("upcoming")).toEqual([
			"Task due at midnight in Los Angeles",
		]);
	});

	it("gives the timeline the start of today in the workspace zone", async () => {
		setSystemTime(new Date("2026-12-16T20:00:00Z"));
		await writeWorkspaceTimeZone(db, LOS_ANGELES);

		const timeline = await activities.timeline({
			companyId,
			filter: "upcoming",
			limit: 30,
		});

		expect(timeline.todayStart).toBe("2026-12-16T08:00:00.000Z");
	});

	it("gives the timeline the start of today in UTC when no zone is stored", async () => {
		setSystemTime(new Date("2026-12-16T20:00:00Z"));

		const timeline = await activities.timeline({
			companyId,
			filter: "upcoming",
			limit: 30,
		});

		expect(timeline.todayStart).toBe("2026-12-16T00:00:00.000Z");
	});
});

describe("the workspace time zone", () => {
	it("moves the month boundary when the caller sends no time zone", async () => {
		setSystemTime(new Date("2026-12-15T12:00:00Z"));
		await writeWorkspaceTimeZone(db, LOS_ANGELES);

		const summary = await dashboard.summary(userId, { scope: "me" });

		expect(summary.wonThisMonth.count).toBe(0);
		expect(summary.wonPrevMonth.count).toBe(1);
		expect(summary.trend.at(-2)?.month).toBe("Nov");
		expect(summary.trend.at(-2)?.won).toBe(100_00);
	});

	it("lets an explicit time zone override it", async () => {
		setSystemTime(new Date("2026-12-15T12:00:00Z"));
		await writeWorkspaceTimeZone(db, LOS_ANGELES);

		const summary = await dashboard.summary(userId, {
			scope: "me",
			timeZone: "UTC",
		});

		expect(summary.wonThisMonth.count).toBe(1);
	});

	it("falls back to UTC when none is stored", async () => {
		setSystemTime(new Date("2026-12-15T12:00:00Z"));

		const summary = await dashboard.summary(userId, { scope: "me" });

		expect(summary.wonThisMonth.count).toBe(1);
	});

	it("decides what is overdue on the deals list", async () => {
		setSystemTime(new Date("2026-12-16T00:30:00Z"));
		await writeWorkspaceTimeZone(db, LOS_ANGELES);

		expect(await overdueNames()).toEqual([]);
		expect(await overdueNames("UTC")).toEqual(["Due yesterday"]);
	});

	it("decides what is overdue in the stage values", async () => {
		setSystemTime(new Date("2026-12-16T00:30:00Z"));
		await writeWorkspaceTimeZone(db, LOS_ANGELES);

		const own = await deals.stageValues(listInput);
		const utc = await deals.stageValues({ ...listInput, timeZone: "UTC" });
		const total = (result: typeof own) =>
			result.stages.reduce((sum, stage) => sum + stage.valueCents, 0);

		expect(total(own)).toBe(0);
		expect(total(utc)).toBe(100_00);
	});
});
