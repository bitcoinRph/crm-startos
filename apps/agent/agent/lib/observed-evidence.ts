import { db } from "@crm/db";
import { defineState } from "eve/context";
import type { Evidence, EvidenceKind } from "./evidence";
import { type FactField, sameValue } from "./facts";
import { type IdentityVerdict, verdictFor } from "./identity";
import { domainOf, namesMatch } from "./names";
import { OBSERVED_EVIDENCE as LIMIT } from "./observed-evidence-config";
import type { Person } from "./people";

type ProfileKind = "profile.email-match" | "linkedin.employer-and-name";

type ProfileObservation = {
	email: string;
	kind: ProfileKind;
	sourceUrl: string;
	name: string | null;
	employers: string[];
	titles: string[];
	location: string | null;
};

export const observations = defineState("crm.observations", () => ({
	profiles: [] as ProfileObservation[],
}));

export type ClaimedEvidence = {
	kind: EvidenceKind;
	detail: string;
	sourceUrl?: string;
};

export async function observeProfile(input: {
	email: string;
	person: Person;
	sourceUrl: string;
}): Promise<IdentityVerdict | null> {
	const contact = await db.contact.findFirst({
		where: {
			email: { equals: input.email.trim(), mode: "insensitive" },
			archivedAt: null,
		},
		select: {
			email: true,
			company: { select: { name: true, domain: true } },
		},
	});
	if (!contact?.email) return null;

	const verdict = verdictFor(input.person, {
		email: contact.email,
		companyName: contact.company?.name ?? "",
		companyDomain: contact.company?.domain ?? domainOf(contact.email) ?? "",
	});

	const kind = profileKind(verdict);
	if (!kind) return verdict;

	const observation: ProfileObservation = {
		email: contact.email.trim().toLowerCase(),
		kind,
		sourceUrl: input.sourceUrl,
		name: input.person.fullName,
		employers: input.person.currentRoles.flatMap((role) =>
			role.organisation.name ? [role.organisation.name] : [],
		),
		titles: input.person.currentRoles.flatMap((role) =>
			role.title ? [role.title] : [],
		),
		location: input.person.location,
	};

	observations.update((current) => ({
		profiles: [...current.profiles, observation].slice(-LIMIT.profiles.kept),
	}));

	return verdict;
}

export async function withObservedEvidence(input: {
	contactId: string;
	field: FactField;
	value: string;
	claimed: ClaimedEvidence[];
}): Promise<Evidence[]> {
	const observed = await observedEvidence(input);
	const kinds = new Set(observed.map((item) => item.kind));

	const claimed = input.claimed
		.filter((item) => !kinds.has(item.kind))
		.map(
			(item): Evidence => ({
				kind: item.kind,
				detail: item.detail,
				sourceUrl: item.sourceUrl,
			}),
		);

	return [...observed, ...claimed];
}

async function observedEvidence(input: {
	contactId: string;
	field: FactField;
	value: string;
}): Promise<Evidence[]> {
	const value = input.value.trim();
	if (!value) return [];

	const contact = await db.contact.findUnique({
		where: { id: input.contactId },
		select: { email: true },
	});
	const email = contact?.email?.trim().toLowerCase();
	if (!email) return [];

	const [signature, reply, meeting] = await Promise.all([
		signatureEvidence(email, value),
		input.field === "name" ? replyEvidence(email, value) : null,
		input.field === "name" ? meetingEvidence(email, value) : null,
	]);

	const found = [
		...profileEvidence(email, input.field, value),
		...[reply, meeting].filter((item): item is Evidence => item !== null),
		...signature,
	];

	return found.filter(
		(item, index) =>
			found.findIndex((other) => other.kind === item.kind) === index,
	);
}

function profileEvidence(
	email: string,
	field: FactField,
	value: string,
): Evidence[] {
	const evidence: Evidence[] = [];

	for (const profile of sessionProfiles()) {
		if (profile.email !== email) continue;
		if (!profileStates(profile, field, value)) continue;
		if (evidence.some((item) => item.kind === profile.kind)) continue;

		evidence.push({
			kind: profile.kind,
			detail:
				profile.kind === "profile.email-match"
					? `the profile lists ${email} and states "${value}"`
					: `the profile's name and employer match ${email} and it states "${value}"`,
			sourceUrl: profile.sourceUrl,
			observed: true,
		});
	}

	return evidence;
}

function profileStates(
	profile: ProfileObservation,
	field: FactField,
	value: string,
): boolean {
	switch (field) {
		case "name":
			return namesMatch(profile.name, value);
		case "employer":
			return profile.employers.some((employer) => sameValue(employer, value));
		case "title":
			return profile.titles.some((title) => sameValue(title, value));
		case "linkedinUrl":
			return sameValue(profile.sourceUrl, value);
		case "location":
			return profile.location !== null && sameValue(profile.location, value);
		default:
			return false;
	}
}

function sessionProfiles(): ProfileObservation[] {
	try {
		return observations.get().profiles;
	} catch {
		return [];
	}
}

async function signatureEvidence(
	email: string,
	value: string,
): Promise<Evidence[]> {
	if (value.length < LIMIT.signature.minimumValueLength) return [];

	const messages = await db.emailMessage.findMany({
		where: {
			direction: "INBOUND",
			fromEmail: { equals: email, mode: "insensitive" },
			body: { contains: value, mode: "insensitive" },
		},
		orderBy: { sentAt: "desc" },
		take: LIMIT.signature.messages,
		select: { sentAt: true, body: true },
	});

	const needle = value.toLowerCase();
	const message = messages.find((candidate) =>
		ownText(candidate.body ?? "")
			.toLowerCase()
			.includes(needle),
	);
	if (!message) return [];

	const sent = message.sentAt.toISOString().slice(0, 10);

	return [
		{
			kind: "crm.signature-block",
			detail: `their own email of ${sent} reads "${value}"`,
			observed: true,
		},
		{
			kind: "crm.thread-reply",
			detail: `they wrote to us from ${email} on ${sent}`,
			observed: true,
		},
	];
}

function ownText(body: string): string {
	const cut = LIMIT.quotes.replyHeaders.reduce((end, header) => {
		const found = body.search(header);
		return found === -1 ? end : Math.min(end, found);
	}, body.length);

	return body
		.slice(0, cut)
		.split("\n")
		.filter((line) => !LIMIT.quotes.line.test(line))
		.join("\n");
}

async function replyEvidence(
	email: string,
	value: string,
): Promise<Evidence | null> {
	const messages = await db.emailMessage.findMany({
		where: {
			direction: "INBOUND",
			fromEmail: { equals: email, mode: "insensitive" },
			fromName: { not: null },
		},
		orderBy: { sentAt: "desc" },
		take: LIMIT.names.messages,
		select: { fromName: true },
	});

	const named = messages.find((message) => namesMatch(message.fromName, value));
	if (!named) return null;

	return {
		kind: "crm.thread-reply",
		detail: `they replied from ${email} as "${named.fromName}"`,
		observed: true,
	};
}

async function meetingEvidence(
	email: string,
	value: string,
): Promise<Evidence | null> {
	const attendees = await db.calendarAttendee.findMany({
		where: {
			email: { equals: email, mode: "insensitive" },
			responseStatus: "accepted",
			name: { not: null },
		},
		take: LIMIT.names.attendees,
		select: { name: true },
	});

	const named = attendees.find((attendee) => namesMatch(attendee.name, value));
	if (!named) return null;

	return {
		kind: "crm.meeting-attendance",
		detail: `they accepted a meeting invite sent to ${email} as "${named.name}"`,
		observed: true,
	};
}

function profileKind(verdict: IdentityVerdict): ProfileKind | null {
	if (verdict.emailMatches) return "profile.email-match";
	if (verdict.employerMatches && verdict.nameMatches) {
		return "linkedin.employer-and-name";
	}
	return null;
}
