import { describe, expect, it } from "bun:test";

import {
	looksLikeSameCompany,
	nameMatchesLocalPart,
	sameDomain,
	searchTerms,
} from "../agent/lib/names";

describe("searchTerms", () => {
	it("strips the initial off a run-together handle", () => {
		expect(searchTerms("pmarchetti")).toContain("marchetti");
		expect(searchTerms("tokonkwo")).toContain("okonkwo");
	});

	it("trusts an explicit separator over any guess", () => {
		const terms = searchTerms("jane.doe");
		expect(terms[0]).toBe("jane doe");
		expect(terms).toContain("doe");
	});

	it("tries the whole handle before decomposing it", () => {
		expect(searchTerms("nathan").indexOf("nathan")).toBe(0);
	});

	it("never emits a fragment too short to search usefully", () => {
		expect(searchTerms("abc").every((term) => term.length >= 3)).toBe(true);
		expect(searchTerms("jo")).toEqual([]);
	});
});

describe("looksLikeSameCompany", () => {
	it("matches an employer with the same name the CRM holds", () => {
		expect(looksLikeSameCompany("fernhill", "Fernhill", "fernhill.com")).toBe(
			true,
		);
		expect(looksLikeSameCompany("Fernhill", "Fernhill", "fernhill.com")).toBe(
			true,
		);
	});

	it("matches the same name behind a legal suffix or the domain", () => {
		expect(
			looksLikeSameCompany("Fernhill, Inc.", "Fernhill", "fernhill.com"),
		).toBe(true);
		expect(looksLikeSameCompany("Fernhill Ltd", "", "fernhill.co.uk")).toBe(
			true,
		);
		expect(looksLikeSameCompany("@fernhill", "Fernhill", "fernhill.com")).toBe(
			true,
		);
	});

	it("rejects a company whose name only contains the employer", () => {
		expect(
			looksLikeSameCompany("Acme Holdings Group", "Acme", "acme.com"),
		).toBe(false);
		expect(looksLikeSameCompany("Novartis", "Nova", "nova.com")).toBe(false);
		expect(looksLikeSameCompany("Lion Capital", "Ion", "ion.io")).toBe(false);
		expect(looksLikeSameCompany("Meta", "Metabase", "metabase.com")).toBe(
			false,
		);
		expect(
			looksLikeSameCompany("Northwind Bank", "Northwind", "northwind.com"),
		).toBe(false);
	});

	it("rejects an unrelated employer", () => {
		expect(
			looksLikeSameCompany("Brightwater Group", "Fernhill", "fernhill.com"),
		).toBe(false);
		expect(looksLikeSameCompany("", "Fernhill", "fernhill.com")).toBe(false);
	});
});

describe("nameMatchesLocalPart", () => {
	const person = (firstName: string, lastName: string) => ({
		firstName,
		lastName,
	});

	it("accepts the initial-plus-surname form", () => {
		expect(
			nameMatchesLocalPart(person("Paula", "Marchetti"), "pmarchetti"),
		).toBe(true);
		expect(nameMatchesLocalPart(person("Tomi", "Okonkwo"), "tokonkwo")).toBe(
			true,
		);
	});

	it("accepts first-name-only and run-together forms", () => {
		expect(nameMatchesLocalPart(person("Nathan", "Owen"), "nathan")).toBe(true);
		expect(nameMatchesLocalPart(person("Jane", "Doe"), "janedoe")).toBe(true);
	});

	it("accepts a separated handle and a name with accents", () => {
		expect(nameMatchesLocalPart(person("Jane", "Doe"), "jane.doe")).toBe(true);
		expect(nameMatchesLocalPart(person("José", "Núñez"), "jose.nunez")).toBe(
			true,
		);
		expect(nameMatchesLocalPart(person("José", "Núñez"), "jose")).toBe(true);
		expect(nameMatchesLocalPart(person("Zoë", "Ali"), "zali")).toBe(true);
	});

	it("rejects a handle that only starts with a name", () => {
		expect(nameMatchesLocalPart(person("Al", "Brennan"), "alexandra")).toBe(
			false,
		);
		expect(nameMatchesLocalPart(person("Jo", "Brown"), "jonathan")).toBe(false);
		expect(
			nameMatchesLocalPart(person("Paula", "Marchetti"), "pmarchettisales"),
		).toBe(false);
	});

	it("rejects a handle that is only the start of a name", () => {
		expect(nameMatchesLocalPart(person("Daniela", "Ricci"), "dan")).toBe(false);
		expect(nameMatchesLocalPart(person("Paula", "Marchetti"), "marc")).toBe(
			false,
		);
	});

	it("rejects a handle too short to name anybody", () => {
		expect(nameMatchesLocalPart(person("Paula", "Marchetti"), "p")).toBe(false);
		expect(nameMatchesLocalPart(person("Paula", "Marchetti"), "pm")).toBe(
			false,
		);
		expect(nameMatchesLocalPart(person("Al", "Brennan"), "al")).toBe(false);
	});

	it("rejects a stranger who merely turned up in the results", () => {
		expect(
			nameMatchesLocalPart(person("Antonio", "Fontana"), "pmarchetti"),
		).toBe(false);
		expect(nameMatchesLocalPart(person("Preeti", "Duarte"), "tokonkwo")).toBe(
			false,
		);
	});

	it("rejects when the profile carries no name at all", () => {
		expect(
			nameMatchesLocalPart({ firstName: null, lastName: null }, "pmarchetti"),
		).toBe(false);
	});
});

describe("sameDomain", () => {
	it("keeps two hyphenated domains apart", () => {
		expect(sameDomain("foo-bar.com", "foobar.com")).toBe(false);
		expect(sameDomain("the-hub.io", "thehub.io")).toBe(false);
	});

	it("matches the same host however it is written", () => {
		expect(sameDomain("https://www.Fernhill.com/careers", "fernhill.com")).toBe(
			true,
		);
		expect(sameDomain("fernhill.com.", "FERNHILL.COM")).toBe(true);
	});

	it("keeps different companies apart", () => {
		expect(sameDomain("fernhill.com", "brightwater.example")).toBe(false);
		expect(sameDomain("mail.fernhill.com", "fernhill.com")).toBe(false);
	});

	it("refuses an empty or missing domain", () => {
		expect(sameDomain(null, "fernhill.com")).toBe(false);
		expect(sameDomain("", "fernhill.com")).toBe(false);
		expect(sameDomain("fernhill.com", "")).toBe(false);
	});
});
