import { afterEach, beforeEach, expect, it } from "bun:test";
import { safeFetchTransport } from "@crm/db/safe-fetch";
import { SITE_LIVE_READ } from "../agent/lib/site-config";
import { siteReaderAccess } from "../agent/lib/site-live-read";
import { SITE_TARGET } from "../agent/lib/site-target-config";
import * as guard from "../agent/lib/site-target-guard";

const original = { ...safeFetchTransport };
let dnsCalls = 0;
let fetchCalls = 0;

beforeEach(() => {
	dnsCalls = 0;
	fetchCalls = 0;
	safeFetchTransport.lookup = async () => {
		dnsCalls++;
		throw new Error("UNEXPECTED_DNS");
	};
	safeFetchTransport.fetch = async () => {
		fetchCalls++;
		throw new Error("UNEXPECTED_FETCH");
	};
});

afterEach(() => {
	Object.assign(safeFetchTransport, original);
});

it.each([
	"http://acme.com/",
	"https://user@acme.com/",
	"https://acme.com:8443/",
	"https://acme.com/path",
	"https://acme.com/?q=x",
	"https://acme.com/#fragment",
	"https://127.1/",
	"https://2130706433/",
	"https://0x7f000001/",
	"https://[::1]/",
	"https://[2606:4700:4700::1111]/",
	"https://localhost/",
	"https://com/",
	"https://acme.com../",
	"https://-acme.com/",
	"https://ac_me.com/",
	" https://acme.com/",
	"https://acme.com\\evil/",
	"https://acme.com/%2e%2e/",
])("refuses a non-company origin: %s", (input) => {
	expect(guard.normalizeSiteTarget(input)).toBeNull();
});

it.each([
	["https://weibo.com/", false],
	["https://sub.weibo.com./", false],
	["https://ｗｅｉｂｏ.com/", false],
	["https://weibo.com.evil.com/", false],
	["https://acme.com.evil.com/", false],
	["https://other.com/", false],
	["https://127.0.0.1/", false],
	["https://acme.com:444/", false],
	["http://acme.com/", false],
	["https://user@acme.com/", false],
	["https://acme.com/robots.txt", true],
])("checks a connection before DNS: %s", (input, expected) => {
	expect(
		guard.siteConnectionAllowed?.(new URL(input), new URL("https://acme.com/")),
	).toBe(expected);
});

it.each([
	["93.184.216.34", true],
	["2606:4700:4700::1111", true],
	["0.0.0.0", false],
	["10.1.1.1", false],
	["127.0.0.1", false],
	["100.64.0.1", false],
	["169.254.169.254", false],
	["172.16.0.1", false],
	["192.0.0.1", false],
	["192.0.2.1", false],
	["192.168.1.1", false],
	["198.18.0.1", false],
	["198.51.100.1", false],
	["203.0.113.1", false],
	["224.0.0.1", false],
	["255.255.255.255", false],
	["::", false],
	["::1", false],
	["::ffff:8.8.8.8", false],
	["fc00::1", false],
	["fe80::1%eth0", false],
	["ff02::1", false],
	["2001:db8::1", false],
	["2002:808:808::1", false],
	["3fff::1", false],
	["invalid", false],
])("classifies a site address conservatively: %s", (address, expected) => {
	expect(guard.isPublicSiteAddress?.(address)).toBe(expected);
});

it.each([
	["bücher.de", "https://xn--bcher-kva.de/"],
	["xn--bcher-kva.de", "https://xn--bcher-kva.de/"],
	["acme.cn", "https://acme.cn/"],
	["weibo.com.evil.com", "https://weibo.com.evil.com/"],
])(
	"normalizes syntax without guessing source ownership: %s",
	(input, expected) => {
		expect(guard.normalizeSiteTarget(input)?.href).toBe(expected);
	},
);

it("reports the public-suffix blocker instead of claiming a passing self-check", () => {
	expect(guard.siteTargetGuardSelfCheck?.()).toEqual({
		status: "failed",
		blockers: ["public_suffix_validation_unavailable"],
	});
});

it.each(["com", "cn", "uk", "com.", "localhost"])(
	"reports invalid single-label platform configuration: %s",
	(host) => {
		expect(guard.siteTargetGuardSelfCheck([host])).toEqual({
			status: "failed",
			blockers: [
				"blocked_hosts_invalid",
				"public_suffix_validation_unavailable",
			],
		});
		expect(dnsCalls).toBe(0);
		expect(fetchCalls).toBe(0);
	},
);

it("refuses connections with invalid configured platform entries", () => {
	const blockedHosts = SITE_TARGET.blockedHosts;
	try {
		Object.defineProperty(SITE_TARGET, "blockedHosts", { value: ["cn"] });
		expect(
			guard.siteConnectionAllowed(
				new URL("https://acme.com/"),
				new URL("https://acme.com/"),
			),
		).toBe(false);
		expect(guard.siteTargetGuardSelfCheck().blockers).toContain(
			"blocked_hosts_invalid",
		);
	} finally {
		Object.defineProperty(SITE_TARGET, "blockedHosts", { value: blockedHosts });
	}
	expect(dnsCalls).toBe(0);
	expect(fetchCalls).toBe(0);
});

it("keeps full suffix validation unavailable after cheap platform validation", () => {
	expect(guard.siteTargetGuardSelfCheck(["weibo.com", "co.uk"])).toEqual({
		status: "failed",
		blockers: ["public_suffix_validation_unavailable"],
	});
});

it.each(["acme.com", "co.uk", "github.io"])(
	"refuses incomplete domain proof without DNS: %s",
	async (domain) => {
		expect(await guard.inspectSiteTarget?.(domain, 0)).toEqual({
			outcome: "refused",
			status: "PENDING",
			reason: "public_suffix_validation_unavailable",
			retryable: false,
		});
		expect(dnsCalls).toBe(0);
		expect(fetchCalls).toBe(0);
	},
);

it.each(["weibo.com", "sub.weibo.com.", "ｗｅｉｂｏ.com", "mp.weixin.qq.com"])(
	"refuses platform content before DNS: %s",
	async (domain) => {
		expect(await guard.inspectSiteTarget?.(domain, 0)).toMatchObject({
			outcome: "refused",
			status: "SKIPPED",
			reason: "host_blocked",
			retryable: false,
		});
		expect(dnsCalls).toBe(0);
		expect(fetchCalls).toBe(0);
	},
);

it("keeps an exhausted daily budget PENDING with no network", async () => {
	expect(
		await guard.inspectSiteTarget?.("acme.com", SITE_TARGET.dailyReadLimit),
	).toEqual({
		outcome: "refused",
		status: "PENDING",
		reason: "daily_limit",
		retryable: false,
	});
	expect(dnsCalls).toBe(0);
	expect(fetchCalls).toBe(0);
});

it("keeps invalid target syntax SKIPPED with no network", async () => {
	expect(await guard.inspectSiteTarget?.("https://127.1/", 0)).toEqual({
		outcome: "refused",
		status: "SKIPPED",
		reason: "hostname_invalid",
		retryable: false,
	});
	expect(dnsCalls).toBe(0);
	expect(fetchCalls).toBe(0);
});

it("keeps shipped source approvals empty and a non-fake reader inaccessible", async () => {
	let reads = 0;
	const reader = {
		id: "static",
		async read() {
			reads++;
			return { outcome: "refused" as const, reason: "forbidden" };
		},
	};
	expect(SITE_LIVE_READ.approvedReaders).toHaveLength(0);
	expect(
		(await siteReaderAccess(reader).read(new URL("https://acme.com/"))).outcome,
	).toBe("refused");
	expect(reads).toBe(0);
});

it("normalizes a company HTTPS origin without granting approval", () => {
	expect(guard.normalizeSiteTarget?.("https://ACME.com./")?.href).toBe(
		"https://acme.com/",
	);
});
