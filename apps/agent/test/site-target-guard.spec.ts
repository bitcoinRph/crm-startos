import { afterEach, beforeEach, expect, it } from "bun:test";
import { safeFetchTransport } from "@crm/db/safe-fetch";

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

it.each([
	"acme.com?",
	"acme.com#",
	"https://ACME.com./?",
	"https://ACME.com./#",
	"https://acme.com/?#",
])("returns a canonical origin root for empty delimiters: %s", (input) => {
	expect(guard.normalizeSiteTarget(input)?.href).toBe("https://acme.com/");
	expect(guard.inspectSiteTarget(input, 0)).toEqual({
		outcome: "admitted",
		target: new URL("https://acme.com/"),
		registrableDomain: "acme.com",
	});
	expect(dnsCalls).toBe(0);
	expect(fetchCalls).toBe(0);
});

it("passes its offline behavior probes with valid platform configuration", () => {
	expect(guard.siteTargetGuardSelfCheck()).toEqual({
		status: "passed",
		blockers: [],
	});
	expect(dnsCalls).toBe(0);
	expect(fetchCalls).toBe(0);
});

it("fails closed when the platform exclusion list is empty", () => {
	expect(guard.siteTargetGuardSelfCheck([])).toEqual({
		status: "failed",
		blockers: ["blocked_hosts_invalid"],
	});
	const blockedHosts = SITE_TARGET.blockedHosts;
	try {
		Object.defineProperty(SITE_TARGET, "blockedHosts", { value: [] });
		expect(guard.inspectSiteTarget("acme.com", 0)).toEqual({
			outcome: "refused",
			status: "PENDING",
			reason: "blocked_hosts_invalid",
			retryable: false,
		});
		expect(
			guard.siteConnectionAllowed(
				new URL("https://weibo.com/"),
				new URL("https://weibo.com/"),
			),
		).toBe(false);
	} finally {
		Object.defineProperty(SITE_TARGET, "blockedHosts", { value: blockedHosts });
	}
	expect(dnsCalls).toBe(0);
	expect(fetchCalls).toBe(0);
});

it("fails closed when the configured self-check probes are absent", () => {
	const probes = SITE_TARGET.selfCheckDomains;
	try {
		Object.defineProperty(SITE_TARGET, "selfCheckDomains", { value: [] });
		expect(guard.siteTargetGuardSelfCheck()).toEqual({
			status: "failed",
			blockers: ["public_suffix_self_check_failed"],
		});
	} finally {
		Object.defineProperty(SITE_TARGET, "selfCheckDomains", { value: probes });
	}
});

it("detects disabled private-suffix validation instead of returning a constant pass", () => {
	const options = SITE_TARGET.publicSuffix;
	try {
		Object.defineProperty(SITE_TARGET, "publicSuffix", {
			value: { allowPrivateDomains: false },
		});
		expect(guard.siteTargetGuardSelfCheck()).toEqual({
			status: "failed",
			blockers: ["public_suffix_self_check_failed"],
		});
	} finally {
		Object.defineProperty(SITE_TARGET, "publicSuffix", { value: options });
	}
	expect(guard.siteTargetGuardSelfCheck().status).toBe("passed");
	expect(dnsCalls).toBe(0);
	expect(fetchCalls).toBe(0);
});

it.each(["com", "cn", "uk", "com.", "localhost"])(
	"reports invalid single-label platform configuration: %s",
	(host) => {
		expect(guard.siteTargetGuardSelfCheck([host])).toEqual({
			status: "failed",
			blockers: ["blocked_hosts_invalid"],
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

it.each([
	"co.uk",
	"github.io",
	"blogspot.com",
	"a.ck",
	"foo.kawasaki.jp",
	"foo.invalid",
])("rejects a nonregistrable configured platform host: %s", (host) => {
	expect(guard.siteTargetGuardSelfCheck([host])).toEqual({
		status: "failed",
		blockers: ["blocked_hosts_invalid"],
	});
	expect(dnsCalls).toBe(0);
	expect(fetchCalls).toBe(0);
});

it.each([
	"co.uk",
	"github.io",
	"blogspot.com",
	"a.ck",
	"foo.kawasaki.jp",
	"acme.invalid",
])("refuses a nonregistrable target without DNS: %s", (domain) => {
	expect(guard.inspectSiteTarget(domain, 0)).toEqual({
		outcome: "refused",
		status: "SKIPPED",
		reason: "hostname_not_registrable",
		retryable: false,
	});
	expect(dnsCalls).toBe(0);
	expect(fetchCalls).toBe(0);
});

it.each([
	["ACME.com.", "https://acme.com/", "acme.com"],
	["www.acme.co.uk", "https://www.acme.co.uk/", "acme.co.uk"],
	["tenant.github.io", "https://tenant.github.io/", "tenant.github.io"],
	[
		"tenant.blogspot.com",
		"https://tenant.blogspot.com/",
		"tenant.blogspot.com",
	],
	["b.a.ck", "https://b.a.ck/", "b.a.ck"],
	["www.ck", "https://www.ck/", "www.ck"],
	["sub.www.ck", "https://sub.www.ck/", "www.ck"],
	["city.kawasaki.jp", "https://city.kawasaki.jp/", "city.kawasaki.jp"],
	["bücher.de", "https://xn--bcher-kva.de/", "xn--bcher-kva.de"],
	["acme.cn", "https://acme.cn/", "acme.cn"],
	["weibo.com.evil.com", "https://weibo.com.evil.com/", "evil.com"],
])(
	"admits only local domain proof without authorizing transport: %s",
	(input, href, domain) => {
		expect(guard.inspectSiteTarget(input, 0)).toEqual({
			outcome: "admitted",
			target: new URL(href),
			registrableDomain: domain,
		});
		expect(dnsCalls).toBe(0);
		expect(fetchCalls).toBe(0);
	},
);

it.each(["co.uk", "github.io", "a.ck", "foo.kawasaki.jp", "acme.invalid"])(
	"rejects nonregistrable connection origins before DNS: %s",
	(host) => {
		const url = new URL(`https://${host}/robots.txt`);
		expect(guard.siteConnectionAllowed(url, url)).toBe(false);
		expect(dnsCalls).toBe(0);
		expect(fetchCalls).toBe(0);
	},
);

it.each([
	[
		"publicSuffix",
		{ allowPrivateDomains: false },
		"public_suffix_self_check_failed",
	],
	["blockedHosts", ["github.io"], "blocked_hosts_invalid"],
] as const)(
	"keeps target admission pending after a failed %s self-check",
	(key, value, reason) => {
		const previous = SITE_TARGET[key];
		try {
			Object.defineProperty(SITE_TARGET, key, { value });
			expect(guard.inspectSiteTarget("acme.com", 0)).toEqual({
				outcome: "refused",
				status: "PENDING",
				reason,
				retryable: false,
			});
		} finally {
			Object.defineProperty(SITE_TARGET, key, { value: previous });
		}
		expect(dnsCalls).toBe(0);
		expect(fetchCalls).toBe(0);
	},
);

it.each(["weixin.qq.com", "tenant.github.io", "www.ck", "city.kawasaki.jp"])(
	"accepts canonical registrable platform configuration: %s",
	(host) => {
		expect(guard.siteTargetGuardSelfCheck([host])).toEqual({
			status: "passed",
			blockers: [],
		});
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
