import { DOMAIN } from "./domain-config";

export function normalizeDomain(
	input: string | null | undefined,
): string | null {
	const trimmed = input?.trim().toLowerCase();
	if (!trimmed) return null;

	const withScheme = /^[a-z][a-z0-9+.-]*:\/\//.test(trimmed)
		? trimmed
		: `https://${trimmed}`;

	let host: string;
	try {
		host = new URL(withScheme).hostname;
	} catch {
		return null;
	}

	const bare = host.replace(/^www\./, "");

	return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(bare) ? bare : null;
}

export function companyDomain(input: string | null | undefined): string | null {
	const domain = normalizeDomain(input);
	if (!domain) return null;
	return isFreeEmailDomain(domain) || isMachineDomain(domain) ? null : domain;
}

export function registrableDomain(domain: string): string {
	const labels = domain.split(".");
	const suffix = labels.slice(-2).join(".");
	const length = MULTI_LABEL_SUFFIXES.has(suffix) ? 3 : 2;
	return labels.slice(-length).join(".");
}

export function closestByDomain<Row extends { domain: string | null }>(
	domain: string,
	rows: readonly Row[],
): Row | undefined {
	for (const candidate of domainAndParents(domain)) {
		const row = rows.find((entry) => entry.domain === candidate);
		if (row) return row;
	}
	return undefined;
}

export function domainAndParents(domain: string): string[] {
	const labels = domain.split(".");
	const rootLength = registrableDomain(domain).split(".").length;
	return labels
		.slice(0, Math.max(labels.length - rootLength, 0) + 1)
		.map((_, index) => labels.slice(index).join("."));
}

function isFreeEmailDomain(domain: string): boolean {
	const root = registrableDomain(domain);
	return (
		FREE_EMAIL_DOMAINS.has(domain) ||
		FREE_EMAIL_DOMAINS.has(root) ||
		FREE_MAIL_PROVIDERS.has(root.split(".")[0] ?? "")
	);
}

export function domainFromEmail(
	email: string | null | undefined,
): string | null {
	const at = email?.trim().toLowerCase().lastIndexOf("@") ?? -1;
	if (at < 1) return null;
	return companyDomain(email?.slice(at + 1));
}

export function isMachineDomain(input: string | null | undefined): boolean {
	const domain = normalizeDomain(input);
	if (!domain) return false;

	return (
		MACHINE_DOMAINS.has(domain) ||
		MACHINE_SUFFIXES.some((suffix) => domain.endsWith(suffix))
	);
}

const MULTI_LABEL_SUFFIXES: ReadonlySet<string> = new Set(
	DOMAIN.multiLabelPublicSuffixes,
);

const FREE_MAIL_PROVIDERS: ReadonlySet<string> = new Set(
	DOMAIN.freeMailProviders,
);

const FREE_EMAIL_DOMAINS = new Set([
	"gmail.com",
	"googlemail.com",
	"yahoo.com",
	"yahoo.co.uk",
	"hotmail.com",
	"hotmail.co.uk",
	"outlook.com",
	"live.com",
	"msn.com",
	"icloud.com",
	"me.com",
	"mac.com",
	"aol.com",
	"proton.me",
	"protonmail.com",
	"gmx.com",
	"gmx.de",
	"mail.com",
	"yandex.ru",
	"qq.com",
	"163.com",
]);

const MACHINE_DOMAINS = new Set([
	"calendar.google.com",
	"googlegroups.com",
	"docs.google.com",
	"drive.google.com",
	"appspotmail.com",
	"amazonses.com",
	"sendgrid.net",
	"zoomcrc.com",
]);

const MACHINE_SUFFIXES = [
	".calendar.google.com",
	".bounces.google.com",
	".appspotmail.com",
	".amazonses.com",
	".sendgrid.net",
	".invalid",
	".local",
	".localhost",
];
