import net from "node:net";
import { SITE_TARGET } from "./site-target-config";

const deniedAddresses = new net.BlockList();
for (const [network, prefix] of SITE_TARGET.ipv4Denied)
	deniedAddresses.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of SITE_TARGET.ipv6Denied)
	deniedAddresses.addSubnet(network, prefix, "ipv6");
const publicIPv6 = new net.BlockList();
publicIPv6.addSubnet(
	SITE_TARGET.ipv6Public.network,
	SITE_TARGET.ipv6Public.prefix,
	"ipv6",
);

export function isPublicSiteAddress(address: string): boolean {
	if (address.includes("%")) return false;
	if (net.isIPv4(address)) return !deniedAddresses.check(address, "ipv4");
	return (
		net.isIPv6(address) &&
		publicIPv6.check(address, "ipv6") &&
		!deniedAddresses.check(address, "ipv6")
	);
}

export function siteConnectionAllowed(target: URL, company: URL): boolean {
	const origin = normalizeSiteTarget(target.origin);
	const companyOrigin = normalizeSiteTarget(company.origin);
	return (
		validBlockedHosts(SITE_TARGET.blockedHosts) &&
		!!origin &&
		!!companyOrigin &&
		!target.username &&
		!target.password &&
		origin.origin === companyOrigin.origin &&
		!SITE_TARGET.blockedHosts.some(
			(host) =>
				origin.hostname === host || origin.hostname.endsWith(`.${host}`),
		)
	);
}

function validBlockedHosts(hosts: readonly string[]): boolean {
	return hosts.every((host) => normalizeSiteTarget(host)?.hostname === host);
}

export function siteTargetGuardSelfCheck(
	blockedHosts: readonly string[] = SITE_TARGET.blockedHosts,
) {
	return {
		status: "failed",
		blockers: validBlockedHosts(blockedHosts)
			? ["public_suffix_validation_unavailable"]
			: ["blocked_hosts_invalid", "public_suffix_validation_unavailable"],
	} as const;
}

export function inspectSiteTarget(input: string, readsToday: number) {
	const target = normalizeSiteTarget(input);
	if (!target)
		return {
			outcome: "refused",
			status: "SKIPPED",
			reason: "hostname_invalid",
			retryable: false,
		} as const;
	if (!siteConnectionAllowed(target, target))
		return {
			outcome: "refused",
			status: "SKIPPED",
			reason: "host_blocked",
			retryable: false,
		} as const;
	if (
		!Number.isSafeInteger(readsToday) ||
		readsToday < 0 ||
		readsToday >= SITE_TARGET.dailyReadLimit
	)
		return {
			outcome: "refused",
			status: "PENDING",
			reason: "daily_limit",
			retryable: false,
		} as const;
	return {
		outcome: "refused",
		status: "PENDING",
		reason: siteTargetGuardSelfCheck().blockers[0],
		retryable: false,
	} as const;
}

export function normalizeSiteTarget(input: string): URL | null {
	try {
		if (/[\s\\%]/u.test(input)) return null;
		const url = new URL(input.includes("://") ? input : `https://${input}`);
		if (
			url.protocol !== "https:" ||
			url.username ||
			url.password ||
			url.port ||
			url.pathname !== "/" ||
			url.search ||
			url.hash
		)
			return null;
		url.hostname = url.hostname.replace(/\.$/, "");
		const labels = url.hostname.split(".");
		if (
			net.isIP(url.hostname.replace(/^\[|\]$/g, "")) ||
			url.hostname.length > SITE_TARGET.hostBytes ||
			labels.length < 2 ||
			labels.some(
				(label) =>
					label.length > SITE_TARGET.labelBytes ||
					!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
			)
		)
			return null;
		return url;
	} catch {
		return null;
	}
}
