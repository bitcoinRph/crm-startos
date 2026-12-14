import { describe, expect, it } from "bun:test";
import { SITE_EXTRACTION } from "../agent/lib/site-config";
import {
	extractSiteObservations,
	type SiteExtractionResult,
	type SiteObservation,
} from "../agent/lib/site-extraction";

const finalUrl = "https://example.com/nested/page";
const jsonld = <T>(value: T) =>
	`<script type="application/ld+json">${JSON.stringify(value)}</script>`;
const extract = (html: string) =>
	extractSiteObservations({ html, finalUrl, expectedDomain: "example.com" });
const evidence = (result: SiteExtractionResult) => [
	...result.observations,
	...result.conflicts.flatMap((conflict) => conflict.observations),
];
const rawSource = (html: string, observation: SiteObservation): unknown => {
	const match = /^html:(\d+):(\d+)(?:;json:(.*))?$/.exec(observation.locator);
	expect(match).not.toBeNull();
	const element = html.slice(Number(match?.[1]), Number(match?.[2]));
	if (match?.[3] === undefined) return element;
	let source: unknown = JSON.parse(
		element.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, ""),
	);
	for (const token of match[3].slice(1).split("/"))
		source = Reflect.get(
			Object(source),
			token.replace(/~1/g, "/").replace(/~0/g, "~"),
		);
	return source;
};
const assertUrl = (observation: SiteObservation, expected: string) => {
	expect(observation.value).toBe(expected);
	const returned = new URL(observation.value);
	const checked = new URL(expected);
	expect(returned.href).toBe(observation.value);
	expect(returned.hostname).toBe(checked.hostname);
	expect(returned.protocol).toBe(checked.protocol);
	expect(returned.username).toBe("");
	expect(returned.password).toBe("");
	expect(returned.port).toBe("");
	for (const blocked of SITE_EXTRACTION.blockedHosts)
		expect(
			returned.hostname === blocked ||
				returned.hostname.endsWith(`.${blocked}`),
		).toBe(false);
};
const imageCases = [
	["iconUrl", "icon"],
	["iconDarkUrl", "dark icon"],
	["logoUrl", "logo string"],
	["logoUrl", "logo url"],
	["logoUrl", "logo contentUrl"],
] as const;
const imageHtml = (kind: (typeof imageCases)[number][1], raw: string) => {
	if (kind === "icon" || kind === "dark icon")
		return `<link rel="icon" href="${raw}"${kind === "dark icon" ? ' media="(prefers-color-scheme: dark)"' : ""}>`;
	return jsonld({
		"@type": "Organization",
		url: finalUrl,
		logo:
			kind === "logo string"
				? raw
				: kind === "logo url"
					? { url: raw }
					: { contentUrl: raw },
	});
};
const profiles = [
	["linkedinUrl", "linkedin.com", "company/acme"],
	["twitterUrl", "x.com", "acme"],
	["githubUrl", "github.com", "acme"],
] as const;

describe("web URL check/output equivalence regressions", () => {
	it.each(imageCases)(
		"serializes checked %s from %s, not a blocked standalone host",
		(field, kind) => {
			for (const blocked of SITE_EXTRACTION.blockedHosts) {
				for (const raw of [
					`https:${blocked}/x.png`,
					`https:/${blocked}/x.png`,
					`https:\\${blocked}/x.png`,
				]) {
					for (const base of [
						"",
						"https://example.com/assets/",
						"https://cdn.example/assets/",
						"https://weibo.com/",
					]) {
						const html = `${base ? `<base href="${base}">` : ""}${imageHtml(kind, raw)}`;
						const result = extract(html);
						const usesHtmlBase = kind === "icon" || kind === "dark icon";
						if (usesHtmlBase && base === "https://weibo.com/") {
							expect(evidence(result)).toEqual([]);
							continue;
						}
						expect(result.conflicts).toEqual([]);
						expect(result.observations).toHaveLength(1);
						for (const observation of result.observations) {
							expect(observation.field).toBe(field);
							assertUrl(
								observation,
								new URL(raw, usesHtmlBase && base ? base : finalUrl).href,
							);
							const source = rawSource(html, observation);
							if (usesHtmlBase) expect(source).toContain(`href="${raw}"`);
							else expect(source).toBe(raw);
						}
					}
				}
			}
		},
	);

	it.each(["pricing", "careers"])(
		"keeps checked %s navigation on its checked company host",
		(segment) => {
			for (const raw of [
				`https:evil.example/${segment}`,
				`https:/evil.example/${segment}`,
				`https:\\evil.example/${segment}`,
			]) {
				for (const base of [
					"",
					"https://example.com/assets/",
					"https://evil.example/",
					"https://weibo.com/",
				]) {
					const html = `${base ? `<base href="${base}">` : ""}<a href="${raw}">Navigation</a>`;
					const result = extract(html);
					if (base && base !== "https://example.com/assets/") {
						expect(evidence(result)).toEqual([]);
						continue;
					}
					expect(result.conflicts).toEqual([]);
					expect(result.observations).toHaveLength(1);
					for (const observation of result.observations) {
						expect(observation.field).toBe(`${segment}Url`);
						expect(observation.kind).toBe("site.nav");
						assertUrl(observation, new URL(raw, base || finalUrl).href);
						expect(new URL(observation.value).hostname).toBe("example.com");
						expect(rawSource(html, observation)).toContain(`href="${raw}"`);
					}
				}
			}
		},
	);

	it.each(profiles)(
		"serializes %s anchor variants under the %s HTML base",
		(field, hostname, path) => {
			for (const raw of [
				`https:${path}`,
				`https:/${path}`,
				`https:\\${path}`,
			]) {
				const html = `<base href="https://${hostname}/"><a href="${raw}">Profile</a>`;
				const result = extract(html);
				expect(result.conflicts).toEqual([]);
				expect(result.observations).toHaveLength(1);
				for (const observation of result.observations) {
					expect(observation.field).toBe(field);
					assertUrl(observation, `https://${hostname}/${path}`);
					expect(rawSource(html, observation)).toContain(`href="${raw}"`);
				}
			}
		},
	);

	it.each(profiles)(
		"keeps standalone JSON-LD %s checks on %s despite HTML bases",
		(field, hostname, path) => {
			for (const raw of [
				`https:${hostname}/${path}`,
				`https:/${hostname}/${path}`,
				`https:\\${hostname}/${path}`,
			]) {
				for (const base of [
					"https://other.example/assets/",
					"https://weibo.com/",
				]) {
					const html = `<base href="${base}">${jsonld({ "@type": "Organization", url: finalUrl, sameAs: raw })}`;
					const result = extract(html);
					expect(result.conflicts).toEqual([]);
					expect(result.observations).toHaveLength(1);
					for (const observation of result.observations) {
						expect(observation.field).toBe(field);
						assertUrl(observation, `https://${hostname}/${path}`);
						expect(rawSource(html, observation)).toBe(raw);
					}
				}
			}
		},
	);

	it("serializes every URL inside conflicts with the same checked interpretation", () => {
		const html = `<head><base href="https://github.com/">${["one", "two"]
			.map(
				(name) =>
					`<link rel="icon" href="https:weibo.com/${name}.png"><link rel="icon" media="(prefers-color-scheme: dark)" href="https:weibo.com/dark-${name}.png">`,
			)
			.join("")}</head><body>${["one", "two"]
			.map(
				(name) =>
					`<a href="https:/${name}">Profile</a><a href="https://example.com/${name}/pricing">Pricing</a><a href="https://example.com/${name}/careers">Careers</a>${jsonld({ "@type": "Organization", url: finalUrl, logo: `https:weibo.com/${name}.png` })}`,
			)
			.join("")}</body>`;
		const result = extract(html);
		expect(result.observations).toEqual([]);
		expect(result.conflicts.map((conflict) => conflict.field)).toEqual([
			"logoUrl",
			"iconUrl",
			"iconDarkUrl",
			"githubUrl",
			"pricingUrl",
			"careersUrl",
		]);
		expect(evidence(result)).toHaveLength(12);
		for (const observation of evidence(result)) {
			const source = rawSource(html, observation);
			const raw =
				observation.kind === "site.jsonld"
					? String(source)
					: /href="([^"]+)"/.exec(String(source))?.[1];
			expect(raw).toBeDefined();
			assertUrl(
				observation,
				new URL(
					raw ?? "",
					observation.kind === "site.jsonld" ? finalUrl : "https://github.com/",
				).href,
			);
		}
	});

	it.each(["http", "https"])(
		"returns exact checked hrefs for benign %s absolute spellings",
		(protocol) => {
			const port = protocol === "https" ? "443" : "80";
			const raw = `${protocol.toUpperCase()}://EXAMPLE.COM:${port}/assets/../icon.png`;
			const html = imageHtml("icon", raw);
			const result = extract(html);
			expect(result.observations).toHaveLength(1);
			for (const observation of result.observations) {
				assertUrl(observation, `${protocol}://example.com/icon.png`);
				expect(rawSource(html, observation)).toContain(`href="${raw}"`);
			}
		},
	);

	it("returns the validated final page href as every source URL", () => {
		const result = extractSiteObservations({
			html: '<link rel="icon" href="/icon.png"><a href="/pricing">Pricing</a>',
			finalUrl: " HTTPS://EXAMPLE.COM:443/a/../nested/page ",
			expectedDomain: "example.com",
		});
		expect(evidence(result)).toHaveLength(2);
		for (const observation of evidence(result)) {
			expect(observation.sourceUrl).toBe(finalUrl);
			expect(new URL(observation.sourceUrl).href).toBe(observation.sourceUrl);
		}
	});
});

describe("web URL equivalence controls", () => {
	it.each(imageCases)(
		"refuses actual blocked targets for %s from %s",
		(_field, kind) => {
			for (const blocked of SITE_EXTRACTION.blockedHosts) {
				for (const raw of [
					`https://${blocked}/x.png`,
					`https:\\\\${blocked}/x.png`,
					`//${blocked}/x.png`,
				])
					expect(evidence(extract(imageHtml(kind, raw)))).toEqual([]);
			}
		},
	);

	it.each(["pricing", "careers"])(
		"refuses actual offsite %s navigation",
		(segment) => {
			for (const raw of [
				`https://evil.example/${segment}`,
				`//evil.example/${segment}`,
				`https:\\\\evil.example/${segment}`,
			])
				expect(evidence(extract(`<a href="${raw}">Navigation</a>`))).toEqual(
					[],
				);
		},
	);

	it.each(profiles)(
		"keeps benign absolute, relative, and network-path %s profiles",
		(field, hostname, path) => {
			for (const raw of [
				`https://${hostname}/${path}`,
				`//${hostname}/${path}`,
				`/${path}`,
			]) {
				const result = extract(
					`<base href="https://${hostname}/"><a href="${raw}">Profile</a>`,
				);
				expect(result.observations).toHaveLength(1);
				for (const observation of result.observations) {
					expect(observation.field).toBe(field);
					assertUrl(observation, `https://${hostname}/${path}`);
				}
			}
		},
	);

	it("keeps benign absolute and relative images, navigation, and job-board URLs", () => {
		const html = `<base href="/assets/"><link rel="icon" href="icon.png"><link rel="icon" media="(prefers-color-scheme: dark)" href="https://cdn.example/dark.png"><a href="pricing">Pricing</a><a href="https://jobs.lever.co/acme">Careers</a>${jsonld({ "@type": "Organization", url: finalUrl, logo: "../logo.png" })}`;
		const result = extract(html);
		expect(result.conflicts).toEqual([]);
		expect(
			result.observations.map((observation) => [
				observation.field,
				observation.value,
			]),
		).toEqual([
			["logoUrl", "https://example.com/logo.png"],
			["iconUrl", "https://example.com/assets/icon.png"],
			["iconDarkUrl", "https://cdn.example/dark.png"],
			["pricingUrl", "https://example.com/assets/pricing"],
			["careersUrl", "https://jobs.lever.co/acme"],
		]);
		for (const observation of result.observations)
			assertUrl(observation, observation.value);
	});
});
