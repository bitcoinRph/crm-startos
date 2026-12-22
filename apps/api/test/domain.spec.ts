import { describe, expect, it } from "bun:test";
import {
	closestByDomain,
	domainFromEmail,
	isMachineDomain,
	normalizeDomain,
	registrableDomain,
} from "../src/companies/domain";

describe("normalizeDomain", () => {
	it("reduces anything a human might type to the bare host", () => {
		for (const input of [
			"stripe.com",
			"STRIPE.com",
			"  stripe.com  ",
			"www.stripe.com",
			"https://stripe.com",
			"https://www.Stripe.com/pricing?ref=x",
			"http://stripe.com/",
		]) {
			expect(normalizeDomain(input)).toBe("stripe.com");
		}
	});

	it("rejects things that are not hostnames", () => {
		for (const input of [
			"",
			"   ",
			"localhost",
			"my company",
			"not a domain",
		]) {
			expect(normalizeDomain(input)).toBeNull();
		}
		expect(normalizeDomain(null)).toBeNull();
		expect(normalizeDomain(undefined)).toBeNull();
	});
});

describe("domainFromEmail", () => {
	it("takes the domain off a work address", () => {
		expect(domainFromEmail("ada@stripe.com")).toBe("stripe.com");
		expect(domainFromEmail("  Ada@WWW.Stripe.com ")).toBe("stripe.com");
	});

	it("ignores free and malformed addresses", () => {
		for (const email of [
			"ada@gmail.com",
			"ada@outlook.com",
			"ada@proton.me",
			"@stripe.com",
			"not-an-email",
			"",
		]) {
			expect(domainFromEmail(email)).toBeNull();
		}
	});

	it("ignores free mail on a subdomain or a regional suffix", () => {
		for (const email of [
			"ada@sub.gmail.com",
			"ada@gmail.co.uk",
			"ada@mail.yahoo.co.uk",
			"ada@hotmail.com.au",
		]) {
			expect(domainFromEmail(email)).toBeNull();
		}
	});

	it("keeps the full host of a work subdomain", () => {
		expect(domainFromEmail("bob@mail.acme.com")).toBe("mail.acme.com");
		expect(domainFromEmail("bob@acme.co.uk")).toBe("acme.co.uk");
	});

	it("never derives a company from infrastructure", () => {
		for (const email of [
			"c_f5ecd6a22aea945a2d5c6ac9b8b2b16b@group.calendar.google.com",
			"list@googlegroups.com",
			"reply@em1234.amazonses.com",
		]) {
			expect(domainFromEmail(email)).toBeNull();
		}
	});
});

describe("isMachineDomain", () => {
	it("is false for a real host and for nothing", () => {
		expect(isMachineDomain("stripe.com")).toBe(false);
		expect(isMachineDomain("calendar.acme.com")).toBe(false);
		expect(isMachineDomain(null)).toBe(false);
		expect(isMachineDomain("")).toBe(false);
	});
});

describe("registrableDomain", () => {
	it("reduces a host to the domain somebody registered", () => {
		expect(registrableDomain("acme.com")).toBe("acme.com");
		expect(registrableDomain("mail.acme.com")).toBe("acme.com");
		expect(registrableDomain("a.b.acme.com")).toBe("acme.com");
		expect(registrableDomain("acme.co.uk")).toBe("acme.co.uk");
		expect(registrableDomain("eng.bigcorp.co.uk")).toBe("bigcorp.co.uk");
		expect(registrableDomain("shop.acme.com.au")).toBe("acme.com.au");
	});
});

describe("closestByDomain", () => {
	const rows = [
		{ id: "parent", domain: "acme.com" },
		{ id: "eu", domain: "eu.acme.com" },
		{ id: "none", domain: null },
	];

	it("prefers the most specific company that owns the host", () => {
		expect(closestByDomain("mail.eu.acme.com", rows)?.id).toBe("eu");
		expect(closestByDomain("mail.acme.com", rows)?.id).toBe("parent");
		expect(closestByDomain("acme.com", rows)?.id).toBe("parent");
	});

	it("never climbs past the registrable domain", () => {
		expect(
			closestByDomain("acme.co.uk", [{ id: "suffix", domain: "co.uk" }]),
		).toBeUndefined();
		expect(
			closestByDomain("other.com", [{ id: "tld", domain: "com" }]),
		).toBeUndefined();
		expect(closestByDomain("notacme.com", rows)).toBeUndefined();
	});
});
