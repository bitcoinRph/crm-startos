import { type DefaultTreeAdapterTypes, parse } from "parse5";
import { z } from "zod";
import { SITE_EXTRACTION } from "./site-config";

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;

export type SiteField = keyof typeof SITE_EXTRACTION.fieldLengths;
export type SiteKind = (typeof SITE_EXTRACTION.kindPriority)[number];
export type SiteObservation = {
	field: SiteField;
	value: string;
	kind: SiteKind;
	sourceUrl: string;
	locator: string;
};
export type SiteObservationConflict = {
	field: SiteField;
	kind: SiteKind;
	observations: SiteObservation[];
};
export type SiteExtractionInput = {
	html: string;
	finalUrl: string;
	expectedDomain: string;
};
export type SiteExtractionRefusalReason =
	(typeof SITE_EXTRACTION.refusals)[keyof typeof SITE_EXTRACTION.refusals];
export type SiteExtractionResult =
	| {
			refusal?: never;
			observations: SiteObservation[];
			conflicts: SiteObservationConflict[];
	  }
	| {
			refusal: SiteExtractionRefusalReason;
			observations: [];
			conflicts: [];
	  };

const optionalText = z.string().optional().catch(undefined);
const strings = z.union([
	z.string(),
	z.array(z.string()).max(SITE_EXTRACTION.inputArrayItems),
]);
const optionalStrings = strings.optional().catch(undefined);
const organizationType = z.object({ "@type": strings });
const organizationTypes = new Set(SITE_EXTRACTION.organizationTypes);
const countryNames = new Intl.DisplayNames([SITE_EXTRACTION.countryLocale], {
	type: "region",
	fallback: "none",
});
const countryByCode = new Map(
	SITE_EXTRACTION.countryCodes.map((code) => [code, countryNames.of(code)]),
);
const codeByCountry = new Map(
	[...countryByCode].map(([code, name]) => [name, code]),
);
const image = z.union([
	z.string(),
	z.object({ url: optionalText, contentUrl: optionalText }),
]);
const countryName = z.object({ name: optionalText });
const address = z.object({
	addressLocality: optionalText,
	addressRegion: optionalText,
	addressCountry: z
		.union([z.string(), countryName])
		.optional()
		.catch(undefined),
});
const contactPoint = z.object({
	telephone: optionalStrings,
	email: optionalStrings,
});
const organization = z.object({
	"@type": strings,
	"@id": optionalText,
	url: z.string().optional(),
	name: optionalText,
	description: optionalText,
	logo: image.optional().catch(undefined),
	address: z
		.union([
			z.string(),
			address,
			z.array(address).max(SITE_EXTRACTION.inputArrayItems),
		])
		.optional()
		.catch(undefined),
	telephone: optionalStrings,
	email: optionalStrings,
	contactPoint: z
		.union([
			contactPoint,
			z.array(contactPoint).max(SITE_EXTRACTION.inputArrayItems),
		])
		.optional()
		.catch(undefined),
	sameAs: optionalStrings,
});
const jsonldArray = z.array(z.unknown());
const jsonldGraph = z.object({ "@graph": z.unknown().optional() });
const boundedArray = z
	.unknown()
	.refine(
		(value) =>
			!Array.isArray(value) || value.length <= SITE_EXTRACTION.inputArrayItems,
	)
	.optional();
const contactArrayBounds = z.object({
	telephone: boundedArray,
	email: boundedArray,
});
const organizationArrayBounds = contactArrayBounds.extend({
	"@type": boundedArray,
	address: boundedArray,
	contactPoint: boundedArray,
	sameAs: boundedArray,
});
type Organization = z.infer<typeof organization>;
type Address = z.infer<typeof address>;
type JsonldEntry = { value: unknown; pointer: string; depth: number };
type PageContext = {
	sourceUrl: string;
	baseUrl: string | null;
	hostname: string;
	candidates: SiteObservation[];
	organizationNodes: number;
	refusal: SiteExtractionRefusalReason | null;
};

function attribute(node: Element, name: string): string {
	return node.attrs.find((item) => item.name === name)?.value ?? "";
}

function locator(node: Element, pointer = ""): string {
	const location = node.sourceCodeLocation;
	return `html:${location?.startOffset}:${location?.endOffset}${pointer ? `;json:${pointer}` : ""}`;
}

function host(value: string): string {
	return value
		.toLowerCase()
		.replace(/^www\./, "")
		.replace(/\.+$/, "");
}

function webUrl(value: string, base?: string | null): URL | null {
	value = value.trim();
	if (
		!value ||
		value.length > SITE_EXTRACTION.fieldLengths.logoUrl ||
		/[\p{Cc}\p{Cf}\s]/u.test(value) ||
		(base === null && !/^[a-z][a-z\d+.-]*:/i.test(value))
	)
		return null;
	try {
		const url = base ? new URL(value, base) : new URL(value);
		if (
			!SITE_EXTRACTION.webProtocols.some(
				(protocol) => protocol === url.protocol,
			) ||
			url.username ||
			url.password ||
			url.port ||
			url.href.length > SITE_EXTRACTION.fieldLengths.logoUrl
		)
			return null;
		const hostname = host(url.hostname);
		if (
			SITE_EXTRACTION.blockedHosts.some(
				(blocked) => hostname === blocked || hostname.endsWith(`.${blocked}`),
			)
		)
			return null;
		return url;
	} catch {
		return null;
	}
}

function text(value: string, maxLength: number): string | null {
	if (value.length > maxLength) return null;
	const clean = value
		.replace(/[\p{Cc}\p{Bidi_Control}]/gu, "")
		.replace(/\s+/g, " ")
		.trim();
	return clean || null;
}

function values(value: string | string[] | undefined): string[] {
	return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

function add(
	context: PageContext,
	node: Element,
	field: SiteField,
	value: string | undefined,
	kind: SiteKind,
	pointer = "",
): void {
	if (value === undefined || context.refusal) return;
	const clean = text(value, SITE_EXTRACTION.fieldLengths[field]);
	if (!clean) return;
	if (context.candidates.length >= SITE_EXTRACTION.candidates) {
		context.refusal = SITE_EXTRACTION.refusals.candidate;
		return;
	}
	context.candidates.push({
		field,
		value: clean,
		kind,
		sourceUrl: context.sourceUrl,
		locator: locator(node, pointer),
	});
}

function addUrl(
	context: PageContext,
	node: Element,
	field: SiteField,
	value: string | undefined,
	kind: SiteKind,
	pointer: string,
	base: string | null = context.sourceUrl,
): void {
	if (!value) return;
	const url = webUrl(value, base);
	if (url) add(context, node, field, url.href, kind, pointer);
}

function email(value: string, hostname: string): string | null {
	const clean = value.replace(/^mailto:/i, "");
	const match = /^([a-z\d.!#$%&'*+/=?^_`{|}~-]+)@([a-z\d.-]+)$/i.exec(clean);
	if (!match?.[1] || !match[2] || match[2].toLowerCase() !== host(hostname))
		return null;
	if (
		!SITE_EXTRACTION.roleMailboxes.some(
			(role) => role === match[1]?.toLowerCase(),
		)
	)
		return null;
	return clean;
}

function phone(value: string): string | null {
	if (!/^\+?[\d ()\-.]+$/.test(value)) return null;
	const digits = value.replace(/\D/g, "");
	return digits.length >= SITE_EXTRACTION.phoneDigits.min &&
		digits.length <= SITE_EXTRACTION.phoneDigits.max
		? value
		: null;
}

function socialField(url: URL): SiteField | null {
	const hostname = host(url.hostname);
	const path = url.pathname.replace(/\/+$/, "");
	if (
		SITE_EXTRACTION.social.linkedinHosts.some((value) => value === hostname) &&
		SITE_EXTRACTION.social.linkedinPath.test(path)
	)
		return "linkedinUrl";
	if (
		SITE_EXTRACTION.social.twitterHosts.some((value) => value === hostname) &&
		SITE_EXTRACTION.social.twitterPath.test(path) &&
		path.length - 1 <= SITE_EXTRACTION.socialHandleLengths.twitter &&
		!SITE_EXTRACTION.xReservedPaths.some(
			(reserved) => reserved === path.slice(1).toLowerCase(),
		)
	)
		return "twitterUrl";
	if (
		SITE_EXTRACTION.social.githubHosts.some((value) => value === hostname) &&
		SITE_EXTRACTION.social.githubPath.test(path) &&
		path.length - 1 <= SITE_EXTRACTION.socialHandleLengths.github &&
		!SITE_EXTRACTION.githubReservedPaths.some(
			(reserved) => reserved === path.slice(1).toLowerCase(),
		)
	)
		return "githubUrl";
	return null;
}

function addContact(
	context: PageContext,
	node: Element,
	contact: z.infer<typeof contactPoint>,
	pointer: string,
): void {
	for (const [index, value] of values(contact.telephone).entries()) {
		const clean = phone(value);
		if (clean)
			add(
				context,
				node,
				"phone",
				clean,
				"site.jsonld",
				`${pointer}/telephone${Array.isArray(contact.telephone) ? `/${index}` : ""}`,
			);
	}
	for (const [index, value] of values(contact.email).entries()) {
		const clean = email(value, context.hostname);
		if (clean)
			add(
				context,
				node,
				"email",
				clean,
				"site.jsonld",
				`${pointer}/email${Array.isArray(contact.email) ? `/${index}` : ""}`,
			);
	}
}

function addAddress(
	context: PageContext,
	node: Element,
	value: Address,
	pointer: string,
): void {
	add(
		context,
		node,
		"city",
		value.addressLocality,
		"site.jsonld",
		`${pointer}/addressLocality`,
	);
	if (
		value.addressRegion &&
		/^[A-Z]+$/.test(value.addressRegion) &&
		value.addressRegion.length >= SITE_EXTRACTION.stateCodeLetters.min &&
		value.addressRegion.length <= SITE_EXTRACTION.stateCodeLetters.max
	)
		add(
			context,
			node,
			"stateCode",
			value.addressRegion,
			"site.jsonld",
			`${pointer}/addressRegion`,
		);
	const country = z.string().safeParse(value.addressCountry);
	const countryObject = countryName.safeParse(value.addressCountry);
	const declaredName = country.success
		? country.data
		: countryObject.success
			? countryObject.data.name
			: undefined;
	const name =
		declaredName && text(declaredName, SITE_EXTRACTION.fieldLengths.country);
	if (!name) return;
	const countryPointer = `${pointer}/addressCountry${country.success ? "" : "/name"}`;
	if (/^[a-z]{2}$/i.test(name)) {
		const code = name.toUpperCase();
		const display = countryByCode.get(code);
		if (display) {
			add(context, node, "country", display, "site.jsonld", countryPointer);
			add(context, node, "countryCode", code, "site.jsonld", countryPointer);
		}
		return;
	}
	add(context, node, "country", name, "site.jsonld", countryPointer);
	const code = codeByCountry.get(name);
	if (code)
		add(context, node, "countryCode", code, "site.jsonld", countryPointer);
}

function addOrganization(
	context: PageContext,
	node: Element,
	value: Organization,
	pointer: string,
): void {
	const identifier = value.url !== undefined ? value.url : value["@id"];
	if (!identifier || !/^https?:\/\//i.test(identifier.trim())) return;
	const bound = webUrl(identifier);
	if (!bound || host(bound.hostname) !== host(context.hostname)) return;
	add(context, node, "name", value.name, "site.jsonld", `${pointer}/name`);
	add(
		context,
		node,
		"description",
		value.description,
		"site.jsonld",
		`${pointer}/description`,
	);
	const imageString = z.string().safeParse(value.logo);
	if (imageString.success)
		addUrl(
			context,
			node,
			"logoUrl",
			imageString.data,
			"site.jsonld",
			`${pointer}/logo`,
		);
	else if (value.logo && !imageString.success) {
		const imageObject = image.options[1].safeParse(value.logo);
		if (imageObject.success) {
			const property = imageObject.data.contentUrl ? "contentUrl" : "url";
			addUrl(
				context,
				node,
				"logoUrl",
				imageObject.data[property],
				"site.jsonld",
				`${pointer}/logo/${property}`,
			);
		}
	}
	addContact(context, node, value, pointer);
	if (value.contactPoint) {
		const contacts = Array.isArray(value.contactPoint)
			? value.contactPoint
			: [value.contactPoint];
		for (const [index, contact] of contacts.entries())
			addContact(
				context,
				node,
				contact,
				`${pointer}/contactPoint${Array.isArray(value.contactPoint) ? `/${index}` : ""}`,
			);
	}
	const singleAddress = Array.isArray(value.address)
		? value.address.length === 1
			? value.address[0]
			: undefined
		: value.address;
	const parsedAddress = address.safeParse(singleAddress);
	if (parsedAddress.success)
		addAddress(
			context,
			node,
			parsedAddress.data,
			`${pointer}/address${Array.isArray(value.address) ? "/0" : ""}`,
		);
	for (const [index, sameAs] of values(value.sameAs).entries()) {
		const url = webUrl(sameAs);
		const field = url && socialField(url);
		if (field)
			addUrl(
				context,
				node,
				field,
				sameAs,
				"site.jsonld",
				`${pointer}/sameAs${Array.isArray(value.sameAs) ? `/${index}` : ""}`,
				null,
			);
	}
}

function readJsonld(context: PageContext, node: Element): void {
	const content = node.childNodes
		.map((child) => ("value" in child ? child.value : ""))
		.join("");
	if (new TextEncoder().encode(content).length > SITE_EXTRACTION.jsonldBytes) {
		context.refusal = SITE_EXTRACTION.refusals.input;
		return;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(content);
	} catch {
		return;
	}
	const pending: JsonldEntry[] = [{ value: parsed, pointer: "", depth: 0 }];
	let count = 0;
	while (pending.length && !context.refusal) {
		const entry = pending.pop();
		if (!entry) continue;
		count++;
		if (
			entry.depth > SITE_EXTRACTION.graphDepth ||
			count > SITE_EXTRACTION.graphNodes
		) {
			context.refusal = SITE_EXTRACTION.refusals.structural;
			return;
		}
		const bounded = organizationArrayBounds.safeParse(entry.value);
		if (!bounded.success) {
			if (bounded.error.issues.some((issue) => issue.code === "custom"))
				context.refusal = SITE_EXTRACTION.refusals.array;
		} else {
			const contacts = Array.isArray(bounded.data.contactPoint)
				? bounded.data.contactPoint
				: [bounded.data.contactPoint];
			if (
				contacts.some((contact) => {
					const parsed = contactArrayBounds.safeParse(contact);
					return (
						!parsed.success &&
						parsed.error.issues.some((issue) => issue.code === "custom")
					);
				})
			)
				context.refusal = SITE_EXTRACTION.refusals.array;
		}
		if (context.refusal) return;
		const array = jsonldArray.safeParse(entry.value);
		if (array.success) {
			if (array.data.length > SITE_EXTRACTION.graphNodes) {
				context.refusal = SITE_EXTRACTION.refusals.structural;
				return;
			}
			for (const [index, child] of [...array.data.entries()].reverse())
				pending.push({
					value: child,
					pointer: `${entry.pointer}/${index}`,
					depth: entry.depth + 1,
				});
			continue;
		}
		const typed = organizationType.safeParse(entry.value);
		if (
			typed.success &&
			values(typed.data["@type"]).some((type) =>
				organizationTypes.has(
					type.replace(/^(?:https?:\/\/schema\.org\/|schema:)/, ""),
				),
			)
		) {
			context.organizationNodes++;
			if (context.organizationNodes > SITE_EXTRACTION.organizationNodes) {
				context.refusal = SITE_EXTRACTION.refusals.structural;
				return;
			}
			const declared = organization.safeParse(entry.value);
			if (declared.success)
				addOrganization(context, node, declared.data, entry.pointer);
		}
		const graph = jsonldGraph.safeParse(entry.value);
		if (graph.success && graph.data["@graph"])
			pending.push({
				value: graph.data["@graph"],
				pointer: `${entry.pointer}/@graph`,
				depth: entry.depth + 1,
			});
	}
}

function iconSize(node: Element): number {
	const sizes = attribute(node, "sizes").toLowerCase().split(/\s+/);
	return sizes.reduce<number>((best, size) => {
		if (size === "any")
			return Math.max(best, SITE_EXTRACTION.icon.scalableSize);
		const match = SITE_EXTRACTION.icon.sizePattern.exec(size);
		const width = Number(match?.[1]);
		const height = Number(match?.[2]);
		return width > 0 &&
			height > 0 &&
			width <= SITE_EXTRACTION.icon.maxDimension &&
			height <= SITE_EXTRACTION.icon.maxDimension
			? Math.max(best, Math.min(width, height))
			: best;
	}, SITE_EXTRACTION.icon.unspecifiedSize);
}

function readMetadata(context: PageContext, nodes: Element[]): void {
	const metadata = nodes.filter((node) => node.tagName === "meta");
	const named = (name: string) =>
		metadata.filter(
			(node) =>
				(
					attribute(node, "name") || attribute(node, "property")
				).toLowerCase() === name,
		);
	for (const node of named("og:site_name"))
		add(context, node, "name", attribute(node, "content"), "site.meta");
	const descriptions = named("description").filter((node) =>
		text(attribute(node, "content"), SITE_EXTRACTION.fieldLengths.description),
	);
	for (const node of descriptions.length
		? descriptions
		: named("og:description"))
		add(context, node, "description", attribute(node, "content"), "site.meta");
	for (const node of named("theme-color")) {
		const color = attribute(node, "content");
		if (/^#[a-f\d]{6}$/i.test(color))
			add(context, node, "brandColor", color, "site.theme");
	}
	const icons = nodes.filter(
		(node) =>
			node.tagName === "link" &&
			attribute(node, "rel")
				.toLowerCase()
				.split(/\s+/)
				.some((rel) =>
					SITE_EXTRACTION.icon.rels.some((value) => value === rel),
				),
	);
	if (icons.length > SITE_EXTRACTION.icons) {
		context.refusal = SITE_EXTRACTION.refusals.structural;
		return;
	}
	for (const field of SITE_EXTRACTION.icon.fields) {
		const matching = icons.filter((node) => {
			if (!webUrl(attribute(node, "href"), context.baseUrl)) return false;
			const media = attribute(node, "media").trim().toLowerCase();
			return field === "iconDarkUrl"
				? SITE_EXTRACTION.icon.darkMediaPattern.test(media)
				: !media || SITE_EXTRACTION.icon.lightMediaPattern.test(media);
		});
		const bestSize = matching.reduce<number>(
			(best, node) => Math.max(best, iconSize(node)),
			SITE_EXTRACTION.icon.unspecifiedSize,
		);
		const preferred =
			bestSize === SITE_EXTRACTION.icon.unspecifiedSize
				? matching.filter((node) =>
						attribute(node, "rel")
							.toLowerCase()
							.split(/\s+/)
							.includes(SITE_EXTRACTION.icon.unsizedPreferredRel),
					)
				: [];
		for (const node of preferred.length ? preferred : matching)
			if (iconSize(node) === bestSize)
				addUrl(
					context,
					node,
					field,
					attribute(node, "href"),
					"site.meta",
					"",
					context.baseUrl,
				);
	}
}

function readAnchor(context: PageContext, node: Element): void {
	const href = attribute(node, "href").trim();
	if (href.length > SITE_EXTRACTION.fieldLengths.pricingUrl) return;
	if (/^(mailto|tel):/i.test(href)) {
		try {
			const value = decodeURIComponent(href.slice(href.indexOf(":") + 1));
			const field = /^mailto:/i.test(href) ? "email" : "phone";
			const clean =
				field === "email" ? email(value, context.hostname) : phone(value);
			if (clean) add(context, node, field, clean, "site.anchor");
		} catch {}
		return;
	}
	const url = webUrl(href, context.baseUrl);
	if (!url) return;
	const social = socialField(url);
	if (social)
		addUrl(context, node, social, href, "site.anchor", "", context.baseUrl);
	const segment = url.pathname
		.replace(/\/+$/, "")
		.split("/")
		.pop()
		?.toLowerCase();
	if (host(url.hostname) === host(context.hostname)) {
		if (SITE_EXTRACTION.pricingSegments.some((value) => value === segment))
			addUrl(
				context,
				node,
				"pricingUrl",
				href,
				"site.nav",
				"",
				context.baseUrl,
			);
		if (SITE_EXTRACTION.careersSegments.some((value) => value === segment))
			addUrl(
				context,
				node,
				"careersUrl",
				href,
				"site.nav",
				"",
				context.baseUrl,
			);
	} else if (
		SITE_EXTRACTION.jobBoardHosts.some(
			(hostname) => hostname === url.hostname,
		) &&
		SITE_EXTRACTION.social.jobBoardPath.test(url.pathname)
	)
		addUrl(
			context,
			node,
			"careersUrl",
			href,
			"site.anchor",
			"",
			context.baseUrl,
		);
}

function canonical(value: string): string {
	const clean = value.trim().replace(/\s+/g, " ").toLowerCase();
	const url = webUrl(clean);
	if (!url) return clean;
	const hostname = host(url.host);
	return `${SITE_EXTRACTION.social.twitterAliases.some((value) => value === hostname) ? SITE_EXTRACTION.social.canonicalTwitterHost : hostname}${url.pathname.replace(/\/+$/, "")}`;
}

function refuse(refusal: SiteExtractionRefusalReason): SiteExtractionResult {
	return { refusal, observations: [], conflicts: [] };
}

function resolve(candidates: SiteObservation[]): SiteExtractionResult {
	const result: SiteExtractionResult = { observations: [], conflicts: [] };
	let evidence = 0;
	for (const field of Object.keys(
		SITE_EXTRACTION.fieldLengths,
	) as SiteField[]) {
		for (const kind of SITE_EXTRACTION.kindPriority) {
			const matches = candidates.filter(
				(item) => item.field === field && item.kind === kind,
			);
			if (!matches.length) continue;
			const unique = new Map(
				matches.map((item) => [
					field === "iconUrl" || field === "iconDarkUrl"
						? new URL(item.value).href
						: canonical(item.value),
					item,
				]),
			);
			if (unique.size > 1) {
				if (matches.length > SITE_EXTRACTION.conflictEvidence)
					return refuse(SITE_EXTRACTION.refusals.evidence);
				evidence += matches.length;
				result.conflicts.push({ field, kind, observations: matches });
			} else if (matches[0]) {
				evidence++;
				result.observations.push(matches[0]);
			}
			if (evidence > SITE_EXTRACTION.outputEvidence)
				return refuse(SITE_EXTRACTION.refusals.evidence);
			break;
		}
	}
	return result;
}

export function extractSiteObservations(
	input: SiteExtractionInput,
): SiteExtractionResult {
	const page = webUrl(input.finalUrl);
	if (!page) return refuse(SITE_EXTRACTION.refusals.unsafePage);
	if (host(page.hostname) !== host(input.expectedDomain))
		return refuse(SITE_EXTRACTION.refusals.domainMismatch);
	if (
		new TextEncoder().encode(input.html).length > SITE_EXTRACTION.documentBytes
	)
		return refuse(SITE_EXTRACTION.refusals.input);
	const context: PageContext = {
		sourceUrl: page.href,
		baseUrl: page.href,
		hostname: page.hostname,
		candidates: [],
		organizationNodes: 0,
		refusal: null,
	};
	const document = parse(input.html, { sourceCodeLocationInfo: true });
	const pending: Node[] = [document];
	const metadata: Element[] = [];
	const anchors: Element[] = [];
	let blocks = 0;
	while (pending.length && !context.refusal) {
		const node = pending.pop();
		if (!node) continue;
		if ("childNodes" in node) {
			for (const child of [...node.childNodes].reverse()) pending.push(child);
		}
		if (!("tagName" in node) || !node.sourceCodeLocation) continue;
		if (
			node.tagName === "script" &&
			attribute(node, "type").toLowerCase() === "application/ld+json"
		) {
			if (++blocks > SITE_EXTRACTION.jsonldBlocks) {
				context.refusal = SITE_EXTRACTION.refusals.structural;
				break;
			}
			readJsonld(context, node);
		}
		if (node.parentNode?.nodeName === "head") {
			if (metadata.length >= SITE_EXTRACTION.headNodes) {
				context.refusal = SITE_EXTRACTION.refusals.structural;
				break;
			}
			metadata.push(node);
		}
		if (node.tagName === "a") {
			if (anchors.length >= SITE_EXTRACTION.anchors) {
				context.refusal = SITE_EXTRACTION.refusals.structural;
				break;
			}
			anchors.push(node);
		}
	}
	if (context.refusal) return refuse(context.refusal);
	const base = metadata.find(
		(node) =>
			node.tagName === "base" &&
			node.attrs.some((item) => item.name === "href"),
	);
	if (base)
		context.baseUrl =
			webUrl(attribute(base, "href").trim() || page.href, page.href)?.href ??
			null;
	readMetadata(context, metadata);
	for (const node of anchors) {
		if (context.refusal) break;
		readAnchor(context, node);
	}
	if (context.refusal) return refuse(context.refusal);
	return resolve(context.candidates);
}
