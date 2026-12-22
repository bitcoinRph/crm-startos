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
import * as capabilities from "../agent/lib/capabilities";
import { recordFact } from "../agent/lib/facts";
import * as focusModule from "../agent/lib/focus";
import { focus } from "../agent/lib/focus";
import { observations } from "../agent/lib/observed-evidence";
import type { Person } from "../agent/lib/people";
import * as people from "../agent/lib/people";
import getLinkedinProfile from "../agent/tools/get_linkedin_profile";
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

async function inboundEmail(body: string) {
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
					fromName: null,
					recipients: [],
					body,
					sentAt,
				},
			},
		},
	});
}

describe("quoted text in their emails", () => {
	it.each([
		[
			"a quoted line",
			"Sounds good.\n\n> Bob Smith\n> Head of Security, Fernhill",
		],
		[
			"a reply header",
			"Sounds good.\n\nOn Mon, Jul 13, 2026 at 9:00 AM Bob Smith <bob@fernhill.test>\nwrote:\nBob Smith\nHead of Security, Fernhill",
		],
		[
			"an original message block",
			"Sounds good.\n\n-----Original Message-----\nBob Smith\nHead of Security, Fernhill",
		],
		[
			"an Outlook header",
			"Sounds good.\n\nFrom: Bob Smith <bob@fernhill.test>\nSent: Monday, July 13, 2026 9:00 AM\nBob Smith\nHead of Security, Fernhill",
		],
	])("does not verify a title only %s states", async (_name, body) => {
		await recordFact({
			contactId,
			field: "title",
			value: "Account Executive",
			evidence: [{ kind: "web.cited-claim", detail: "a page said so" }],
			method: "web",
		});
		await inboundEmail(body);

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

		expect(result.band).not.toBe("VERIFIED");
		expect(await liveValue("title")).toBe("Account Executive");
	});
});

describe("the company a LinkedIn verdict checks", () => {
	const slug = suffix.replace(/[^a-z0-9]/gi, "").toLowerCase();
	const crmDomain = `fernhill${slug}.test`;
	const crmEmail = `pmarchetti@${crmDomain}`;
	let crmContactId: string;

	const stranger: Person = {
		firstName: "Paula",
		lastName: "Marchetti",
		fullName: "Paula Marchetti",
		bio: null,
		location: null,
		email: null,
		photoUrl: null,
		profileUrl: "https://www.linkedin.com/in/paula-marchetti-brightwater",
		socialUrls: [],
		websiteUrls: [],
		skills: [],
		currentRoles: [
			{
				title: "Head of Revenue",
				organisation: {
					name: "Brightwater Group",
					domain: "brightwater.example",
				},
				startDate: null,
				endDate: null,
				location: null,
				description: null,
				isCurrent: true,
			},
		],
		experience: [],
		education: [],
	};

	beforeEach(async () => {
		await db.contact.deleteMany({ where: { email: crmEmail } });
		await db.company.deleteMany({ where: { domain: crmDomain } });
		const company = await db.company.create({
			data: { name: "Fernhill", domain: crmDomain },
			select: { id: true },
		});
		const contact = await db.contact.create({
			data: {
				firstName: "Pmarchetti",
				lastName: null,
				email: crmEmail,
				companyId: company.id,
			},
			select: { id: true },
		});
		crmContactId = contact.id;
	});

	afterAll(async () => {
		await db.contact.deleteMany({ where: { email: crmEmail } });
		await db.company.deleteMany({ where: { domain: crmDomain } });
	});

	it("ignores the stranger's company the model passes", async () => {
		const saved: ReturnType<typeof observations.get>[] = [];
		spyOn(observations, "update").mockImplementation((next) => {
			saved.push(next(saved.at(-1) ?? { profiles: [] }));
		});
		spyOn(observations, "get").mockImplementation(
			() => saved.at(-1) ?? { profiles: [] },
		);
		spyOn(capabilities, "enabled").mockResolvedValue(true);
		spyOn(focusModule, "spend").mockReturnValue({ ok: true });
		spyOn(people, "personByProfileUrl").mockResolvedValue({
			outcome: "found",
			person: stranger,
		});

		const lookup = await getLinkedinProfile.execute(
			{
				slug: "paula-marchetti-brightwater",
				email: crmEmail,
				companyName: "Brightwater Group",
				companyDomain: "brightwater.example",
			},
			ctx,
		);

		expect(lookup.found && lookup.verdict.employerMatches).toBe(false);
		expect(saved.at(-1)?.profiles ?? []).toHaveLength(0);

		const result = await recordFactTool.execute(
			{
				contactId: crmContactId,
				field: "employer",
				value: "Brightwater Group",
				evidence: [
					{
						kind: "linkedin.employer-and-name",
						detail: "employer and name match",
					},
				],
				method: "linkedin.profile",
			},
			ctx,
		);

		expect(result.band).not.toBe("VERIFIED");
	});
});
