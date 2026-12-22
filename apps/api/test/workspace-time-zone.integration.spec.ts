import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { DEFAULT_WORKSPACE_NAME, WORKSPACE_ID } from "@crm/auth";
import { db } from "@crm/db";
import { SETTINGS_ID, writeWorkspaceTimeZone } from "@crm/db/settings";
import { workspaceSlug } from "@crm/db/workspace";
import { setWorkspaceTimeZoneInput } from "../src/settings/settings.contracts";
import { SettingsRouter } from "../src/settings/settings.router";
import { SettingsService } from "../src/settings/settings.service";
import type { AuthedTrpcContext } from "../src/trpc/context.types";

const suffix = crypto.randomUUID();
const ownerId = `zone-owner-${suffix}`;
const adminId = `zone-admin-${suffix}`;
const memberId = `zone-member-${suffix}`;
const strangerId = `zone-stranger-${suffix}`;
const roles = [
	[ownerId, "owner"],
	[adminId, "admin"],
	[memberId, "member"],
] as const;

const router = new SettingsRouter(
	new SettingsService(db, {} as never, {} as never, {} as never),
);

let previousTimeZone: string | null = null;

function ctxOf(id: string) {
	return { user: { id } } as unknown as AuthedTrpcContext;
}

beforeAll(async () => {
	const existing = await db.appSetting.findUnique({
		where: { id: SETTINGS_ID },
		select: { timeZone: true },
	});
	previousTimeZone = existing?.timeZone ?? null;
	await writeWorkspaceTimeZone(db, null);

	await db.organization.upsert({
		where: { id: WORKSPACE_ID },
		update: {},
		create: {
			id: WORKSPACE_ID,
			name: DEFAULT_WORKSPACE_NAME,
			slug: workspaceSlug(DEFAULT_WORKSPACE_NAME),
			createdAt: new Date(),
		},
	});
	await db.user.createMany({
		data: [...roles.map(([id]) => id), strangerId].map((id) => ({
			id,
			name: id,
			email: `${id}@example.test`,
		})),
	});
	await db.member.createMany({
		data: roles.map(([userId, role]) => ({
			id: `m-${userId}`,
			organizationId: WORKSPACE_ID,
			userId,
			role,
			createdAt: new Date(),
		})),
	});
});

afterAll(async () => {
	await writeWorkspaceTimeZone(db, previousTimeZone);
	await db.member.deleteMany({
		where: { id: { in: roles.map(([userId]) => `m-${userId}`) } },
	});
	await db.user.deleteMany({
		where: { id: { in: [...roles.map(([id]) => id), strangerId] } },
	});
});

describe("the workspace time zone input", () => {
	it("accepts an IANA zone", () => {
		expect(
			setWorkspaceTimeZoneInput.safeParse({ timeZone: "Europe/Berlin" })
				.success,
		).toBe(true);
	});

	it("rejects a zone that does not exist", () => {
		expect(
			setWorkspaceTimeZoneInput.safeParse({ timeZone: "Mars/Olympus" }).success,
		).toBe(false);
	});

	it("rejects an offset and an empty string", () => {
		expect(
			setWorkspaceTimeZoneInput.safeParse({ timeZone: "+02:00" }).success,
		).toBe(false);
		expect(setWorkspaceTimeZoneInput.safeParse({ timeZone: "" }).success).toBe(
			false,
		);
	});
});

describe("who can set the workspace time zone", () => {
	it("reads null before anyone sets it, and UTC as the effective zone", async () => {
		const read = await router.workspaceTimeZone(ctxOf(memberId));

		expect(read).toEqual({
			timeZone: null,
			effective: "UTC",
			canManage: false,
		});
	});

	it("reads a stored zone that does not exist as null, and UTC as the effective zone", async () => {
		await db.appSetting.update({
			where: { id: SETTINGS_ID },
			data: { timeZone: "Mars/Olympus_Mons" },
		});

		const read = await router.workspaceTimeZone(ctxOf(memberId));

		expect(read).toEqual({
			timeZone: null,
			effective: "UTC",
			canManage: false,
		});
		await writeWorkspaceTimeZone(db, null);
	});

	it("refuses a member and a stranger", async () => {
		await expect(
			router.setWorkspaceTimeZone(ctxOf(memberId), {
				timeZone: "Europe/Berlin",
			}),
		).rejects.toMatchObject({
			status: 403,
			message: expect.stringMatching(/owner or an admin/),
		});
		await expect(
			router.setWorkspaceTimeZone(ctxOf(strangerId), {
				timeZone: "Europe/Berlin",
			}),
		).rejects.toMatchObject({ status: 403 });

		const read = await router.workspaceTimeZone(ctxOf(ownerId));
		expect(read.timeZone).toBeNull();
	});

	it("lets an admin and an owner set it", async () => {
		const first = await router.setWorkspaceTimeZone(ctxOf(adminId), {
			timeZone: "Europe/Berlin",
		});
		expect(first).toEqual({
			timeZone: "Europe/Berlin",
			effective: "Europe/Berlin",
			canManage: true,
		});

		const second = await router.setWorkspaceTimeZone(ctxOf(ownerId), {
			timeZone: "America/Los_Angeles",
		});
		expect(second.timeZone).toBe("America/Los_Angeles");

		const asMember = await router.workspaceTimeZone(ctxOf(memberId));
		expect(asMember).toEqual({
			timeZone: "America/Los_Angeles",
			effective: "America/Los_Angeles",
			canManage: false,
		});
	});
});
