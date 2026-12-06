import { retryableTransportError } from "@crm/db/safe-fetch";
import { z } from "zod";
import { fetchStaticRobots } from "./site-static-transport";
import { SITE_TARGET } from "./site-target-config";
import { siteConnectionAllowed } from "./site-target-guard";

type RobotsRule = { allow: boolean; pattern: string };
type RobotsGroup = { agents: string[]; rules: RobotsRule[] };

function refuse(reason: string, retryable = false) {
	return {
		outcome: "refused",
		status: retryable ? "FAILED" : "SKIPPED",
		reason,
		retryable,
	} as const;
}

const transportError = z.object({ code: z.string() });

async function beforeAbort<T>(
	pending: Promise<T>,
	signal: AbortSignal,
): Promise<T> {
	signal.throwIfAborted();
	let abort = () => {};
	try {
		return await Promise.race([
			pending,
			new Promise<never>((_, reject) => {
				abort = () => reject(new Error("robots deadline"));
				signal.addEventListener("abort", abort, { once: true });
			}),
		]);
	} finally {
		signal.removeEventListener("abort", abort);
	}
}

async function robotsText(response: Response, signal: AbortSignal) {
	const reader = response.body?.getReader();
	if (!reader) return { text: "" };
	let bytes = 0;
	let text = "";
	const decoder = new TextDecoder("utf-8", { fatal: true });
	try {
		while (true) {
			const chunk = await beforeAbort(reader.read(), signal);
			if (chunk.done) break;
			bytes += chunk.value.byteLength;
			if (bytes > SITE_TARGET.robotsBytes) return { reason: "robots_limit" };
			try {
				text += decoder.decode(chunk.value, { stream: true });
			} catch {
				return { reason: "robots_unsupported" };
			}
		}
		try {
			return { text: text + decoder.decode() };
		} catch {
			return { reason: "robots_unsupported" };
		}
	} finally {
		void reader.cancel().catch(() => {});
		reader.releaseLock();
	}
}

export async function inspectSiteRobots(
	company: URL,
	timeoutMs: number = SITE_TARGET.robotsTimeoutMs,
	callerSignal?: AbortSignal,
) {
	if (callerSignal?.aborted) return refuse("cancelled");
	if (!siteConnectionAllowed(company, company))
		return refuse("hostname_invalid");
	if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
		return refuse("robots_unreachable", true);
	const controller = new AbortController();
	const signal = controller.signal;
	const cancel = () => controller.abort();
	callerSignal?.addEventListener("abort", cancel, { once: true });
	const timer = setTimeout(
		() => controller.abort(),
		Math.min(timeoutMs, SITE_TARGET.robotsTimeoutMs),
	);
	let target = new URL("/robots.txt", company);
	try {
		for (let hop = 0; hop <= SITE_TARGET.robotsRedirects; hop++) {
			if (!siteConnectionAllowed(target, company))
				return refuse("redirect_refused");
			const pending = fetchStaticRobots(
				target,
				signal,
				Math.min(timeoutMs, SITE_TARGET.robotsTimeoutMs),
			);
			void pending.then(
				(late) => {
					if (signal.aborted)
						void late?.response.body?.cancel().catch(() => {});
				},
				() => {},
			);
			const result = await beforeAbort(pending, signal);
			if (!result) return refuse("address_not_public");
			const response = result.response;
			const encoding = response.headers.get("content-encoding");
			if (encoding !== null && encoding.trim().toLowerCase() !== "identity") {
				void response.body?.cancel().catch(() => {});
				return refuse("robots_unsupported");
			}
			if (response.status >= 400 && response.status < 500) {
				void response.body?.cancel().catch(() => {});
				return { outcome: "allowed" } as const;
			}
			if (response.status >= 500) {
				void response.body?.cancel().catch(() => {});
				return refuse("robots_unreachable", true);
			}
			if (response.status >= 300 && response.status < 400) {
				void response.body?.cancel().catch(() => {});
				if (hop === SITE_TARGET.robotsRedirects)
					return refuse("robots_redirect_limit");
				const location = response.headers.get("location");
				if (
					!location ||
					!SITE_TARGET.redirectStatuses.some(
						(status) => status === response.status,
					)
				)
					return refuse("robots_redirect_invalid");
				try {
					target = new URL(location, target);
				} catch {
					return refuse("robots_redirect_invalid");
				}
				continue;
			}
			if (
				response.status !== 204 &&
				response.status !== 205 &&
				!/^text\/plain\s*(?:;\s*charset\s*=\s*(?:utf-?8|"utf-?8")\s*)?$/iu.test(
					response.headers.get("content-type") ?? "",
				)
			) {
				void response.body?.cancel().catch(() => {});
				return refuse("robots_unsupported");
			}
			const body = await robotsText(response, signal);
			if (body.reason) return refuse(body.reason);
			const decision = evaluateSiteRobots(
				body.text ?? "",
				company.pathname + company.search,
			);
			return decision === "allowed"
				? ({ outcome: "allowed" } as const)
				: refuse(
						decision === "disallowed"
							? "robots_disallowed"
							: "robots_unsupported",
					);
		}
	} catch (error) {
		const parsed = transportError.safeParse(error);
		if (parsed.success) {
			if (parsed.data.code === "SITE_GET_REFUSED")
				return {
					outcome: "refused",
					status: "PENDING",
					reason: "site_get_refused",
					retryable: false,
				} as const;
			if (parsed.data.code === "BODY_TOO_LARGE") return refuse("robots_limit");
			if (
				[
					"CONTENT_ENCODING_REFUSED",
					"MEDIA_REFUSED",
					"ENCODING_INVALID",
				].includes(parsed.data.code)
			)
				return refuse("robots_unsupported");
		}
		return parsed.success &&
			SITE_TARGET.certificateErrors.some((code) => code === parsed.data.code)
			? refuse("certificate_invalid")
			: refuse(
					"robots_unreachable",
					!signal.aborted &&
						error instanceof Error &&
						((parsed.success && parsed.data.code === "RESOLUTION_FAILED") ||
							retryableTransportError(error)),
				);
	} finally {
		clearTimeout(timer);
		callerSignal?.removeEventListener("abort", cancel);
		controller.abort();
	}
	return refuse("robots_redirect_limit");
}

function robotsOctets(value: string): string | null {
	if (
		Array.from(value).some(
			(character) =>
				character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127,
		) ||
		/%(?![\da-f]{2})/iu.test(value)
	)
		return null;
	return Array.from(value)
		.map((character) =>
			character.charCodeAt(0) > 127 ? encodeURIComponent(character) : character,
		)
		.join("")
		.replace(/%([\da-f]{2})/gi, (_, hex: string) => {
			const character = String.fromCharCode(Number.parseInt(hex, 16));
			return /^[\w.~-]$/.test(character) ? character : `%${hex.toUpperCase()}`;
		});
}

function robotsMatch(
	pattern: string,
	path: string,
	budget: { remaining: number },
): boolean | null {
	const anchored = pattern.endsWith("$");
	const match = anchored ? pattern.slice(0, -1) : pattern;
	let index = 0;
	let position = 0;
	let star = -1;
	let restart = 0;
	while (index < path.length) {
		if (--budget.remaining < 0) return null;
		if (position === match.length && !anchored) return true;
		if (match[position] === "*") {
			star = position++;
			restart = index;
		} else if (match[position] === path[index]) {
			position++;
			index++;
		} else if (star >= 0) {
			position = star + 1;
			index = ++restart;
		} else return false;
	}
	while (match[position] === "*") position++;
	return position === match.length;
}

export function evaluateSiteRobots(
	text: string,
	path: string,
): "allowed" | "disallowed" | "unsupported" {
	if (Buffer.byteLength(text) > SITE_TARGET.robotsBytes) return "unsupported";
	const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
	if (lines.length > SITE_TARGET.robotsLines) return "unsupported";
	let target: string | null;
	try {
		target = robotsOctets(path);
	} catch {
		return "unsupported";
	}
	if (!target?.startsWith("/")) return "unsupported";
	const groups: RobotsGroup[] = [];
	let group: RobotsGroup = { agents: [], rules: [] };
	let hasRule = false;
	for (const raw of lines) {
		const line = raw.split("#")[0]?.trim() ?? "";
		if (!line) continue;
		const colon = line.indexOf(":");
		if (colon < 0) return "unsupported";
		const field = line.slice(0, colon).trim().toLowerCase();
		const value = line.slice(colon + 1).trim();
		if (field === "user-agent") {
			if (
				!/^(?:[a-z_-]+|\*)$/i.test(value) &&
				(!/^[a-z0-9_-]+(?:(?: +|\/)[a-z0-9._-]+)*$/i.test(value) ||
					value.toLowerCase().includes(SITE_TARGET.productToken.toLowerCase()))
			)
				return "unsupported";
			if (hasRule) {
				groups.push(group);
				group = { agents: [], rules: [] };
				hasRule = false;
			}
			group.agents.push(value.toLowerCase());
		} else if (field === "allow" || field === "disallow") {
			if (!group.agents.length) continue;
			hasRule = true;
			if (!value) continue;
			let pattern: string | null;
			try {
				pattern = robotsOctets(value);
			} catch {
				return "unsupported";
			}
			if (!pattern?.startsWith("/")) return "unsupported";
			group.rules.push({ allow: field === "allow", pattern });
		}
	}
	groups.push(group);
	const exact = groups.filter((entry) =>
		entry.agents.includes(SITE_TARGET.productToken.toLowerCase()),
	);
	const selected = exact.length
		? exact
		: groups.filter((entry) => entry.agents.includes("*"));
	if (target === "/robots.txt") return "allowed";
	let length = -1;
	let allowed = true;
	const budget = { remaining: SITE_TARGET.robotsMatchSteps };
	for (const rule of selected.flatMap((entry) => entry.rules)) {
		const matches = robotsMatch(rule.pattern, target, budget);
		if (matches === null) return "unsupported";
		if (!matches) continue;
		if (rule.pattern.length > length) {
			length = rule.pattern.length;
			allowed = rule.allow;
		} else if (rule.pattern.length === length && rule.allow) allowed = true;
	}
	return allowed ? "allowed" : "disallowed";
}
