import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	mock,
	spyOn,
} from "bun:test";
import { db } from "@crm/db";
import { recordFact } from "../agent/lib/facts";
import { focus } from "../agent/lib/focus";
import { observations } from "../agent/lib/observed-evidence";
import identifyContact from "../agent/tools/identify_contact";
import recordFactTool from "../agent/tools/record_fact";

const suffix = process.env.TEST_RUN_ID ?? "claimed-evidence-spec";
const local = `pmarchetti${suffix.replace(/[^a-z0-9]/gi, "")}`;
const email = `${local}@example.test`;
const rootMessageId = `<claimed.${suffix}@example.test>`;

const ctx = {
	session: { auth: { current: { attributes: {} }, initiator: null } },
} as unknown as Parameters<typeof recordFactTool.execute>[1];

let contactId: string;

beforeEach(async () => {
	spyOn(focus, "update").mockImplementation(() => undefined);
	await db.contact.deleteMany({ where: { email } });
	const contact = await db.contact.create({
		data: { firstName: local, lastName: null, email },
		select: { id: true },
	});
	contactId = contact.id;

	await recordFact({
		contactId,
		field: "employer",
		value: "Fernhill",
		evidence: [{ kind: "web.cited-claim", detail: "a page said so" }],
		method: "web",
	});
});

afterEach(async () => {
	mock.restore();
	await db.emailThread.deleteMany({ where: { rootMessageId } });
});

afterAll(async () => {
	await db.contact.deleteMany({ where: { email } });
});

function liveValue(field: string) {
	return db.contactFact
		.findFirst({
			where: { contactId, field, status: "APPLIED" },
			select: { value: true },
		})
		.then((fact) => fact?.value);
}

describe("evidence the model asserts", () => {
	it("does not verify an employer on a made-up email match", async () => {
		const result = await recordFactTool.execute(
			{
				contactId,
				field: "employer",
				value: "Brightwater Group",
				evidence: [
					{
						kind: "profile.email-match",
						detail: "their email address is on the profile",
					},
				],
				method: "linkedin.profile",
			},
			ctx,
		);

		expect(result.band).not.toBe("VERIFIED");
		expect(result.applied).toBe(false);

		const live = await db.contactFact.findFirst({
			where: { contactId, field: "employer", status: "APPLIED" },
			select: { value: true },
		});
		expect(live?.value).toBe("Fernhill");
	});

	it("does not verify a name on a made-up thread reply", async () => {
		await recordFact({
			contactId,
			field: "name",
			value: "Paula Marchetti",
			evidence: [{ kind: "web.cited-claim", detail: "a page said so" }],
			method: "web",
		});

		const result = await identifyContact.execute(
			{
				contactId,
				fullName: "Antonio Fontana",
				evidence: [
					{ kind: "crm.thread-reply", detail: "they replied on a thread" },
				],
				sourceUrl: "https://www.linkedin.com/in/antonio-fontana",
			},
			ctx,
		);

		expect(result.band).not.toBe("VERIFIED");
		expect(result.applied).toBe(false);
	});
});

describe("evidence the code observed", () => {
	it("verifies an employer the matched profile states", async () => {
		spyOn(observations, "get").mockReturnValue({
			profiles: [
				{
					email,
					kind: "profile.email-match",
					sourceUrl: "https://www.linkedin.com/in/claimed",
					name: "Paula Marchetti",
					employers: ["Brightwater Group"],
					titles: ["Head of Revenue"],
					location: null,
				},
			],
		});

		const result = await recordFactTool.execute(
			{
				contactId,
				field: "employer",
				value: "Brightwater Group",
				evidence: [{ kind: "web.cited-claim", detail: "the profile says so" }],
				method: "linkedin.profile",
			},
			ctx,
		);

		expect(result.band).toBe("VERIFIED");
		expect(result.applied).toBe(true);
		expect(await liveValue("employer")).toBe("Brightwater Group");
	});

	it("does not verify an employer the matched profile does not state", async () => {
		spyOn(observations, "get").mockReturnValue({
			profiles: [
				{
					email,
					kind: "profile.email-match",
					sourceUrl: "https://www.linkedin.com/in/claimed",
					name: "Paula Marchetti",
					employers: ["Brightwater Group"],
					titles: [],
					location: null,
				},
			],
		});

		const result = await recordFactTool.execute(
			{
				contactId,
				field: "employer",
				value: "Comp AI",
				evidence: [
					{ kind: "profile.email-match", detail: "the profile lists them" },
				],
				method: "linkedin.profile",
			},
			ctx,
		);

		expect(result.band).not.toBe("VERIFIED");
		expect(await liveValue("employer")).toBe("Fernhill");
	});

	it("does not use a profile matched to another address", async () => {
		spyOn(observations, "get").mockReturnValue({
			profiles: [
				{
					email: `someone.else.${suffix}@example.test`,
					kind: "profile.email-match",
					sourceUrl: "https://www.linkedin.com/in/someone-else",
					name: "Someone Else",
					employers: ["Brightwater Group"],
					titles: [],
					location: null,
				},
			],
		});

		const result = await recordFactTool.execute(
			{
				contactId,
				field: "employer",
				value: "Brightwater Group",
				evidence: [
					{ kind: "profile.email-match", detail: "the profile lists them" },
				],
				method: "linkedin.profile",
			},
			ctx,
		);

		expect(result.band).not.toBe("VERIFIED");
		expect(await liveValue("employer")).toBe("Fernhill");
	});

	it("verifies a title their own email states", async () => {
		await recordFact({
			contactId,
			field: "title",
			value: "Account Executive",
			evidence: [{ kind: "web.cited-claim", detail: "a page said so" }],
			method: "web",
		});

		const sentAt = new Date("2026-07-14T10:00:00Z");
		await db.emailThread.create({
			data: {
				rootMessageId,
				subject: "Re: pricing",
				contactId,
				firstMessageAt: sentAt,
				lastMessageAt: sentAt,
				messageCount: 1,
				messages: {
					create: {
						rfcMessageId: rootMessageId,
						direction: "INBOUND",
						fromEmail: email,
						fromName: "Paula Marchetti",
						recipients: [],
						body: "Thanks, talk soon.\n\nPaula Marchetti\nHead of Security, Fernhill",
						sentAt,
					},
				},
			},
		});

		const result = await recordFactTool.execute(
			{
				contactId,
				field: "title",
				value: "Head of Security",
				evidence: [
					{ kind: "crm.signature-block", detail: "their signature says so" },
				],
				method: "crm.thread",
			},
			ctx,
		);

		expect(result.band).toBe("VERIFIED");
		expect(result.applied).toBe(true);
		expect(await liveValue("title")).toBe("Head of Security");
	});

	it("verifies a name they reply under", async () => {
		const sentAt = new Date("2026-07-14T10:00:00Z");
		await db.emailThread.create({
			data: {
				rootMessageId,
				subject: "Re: pricing",
				contactId,
				firstMessageAt: sentAt,
				lastMessageAt: sentAt,
				messageCount: 1,
				messages: {
					create: {
						rfcMessageId: rootMessageId,
						direction: "INBOUND",
						fromEmail: email,
						fromName: "Paula Marchetti",
						recipients: [],
						body: "Thanks, talk soon.",
						sentAt,
					},
				},
			},
		});

		const result = await identifyContact.execute(
			{
				contactId,
				fullName: "Paula Marchetti",
				evidence: [{ kind: "crm.thread-reply", detail: "they replied" }],
				sourceUrl: "https://www.linkedin.com/in/paula-marchetti",
			},
			ctx,
		);

		expect(result.band).toBe("VERIFIED");
		expect(result.applied).toBe(true);
	});
});
