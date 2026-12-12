import { ActivityType, db } from "@crm/db";
import { PRIORITY } from "@crm/db/agent-tasks";
import { lockIdempotencyKey } from "@crm/db/idempotency";
import { WORKSPACE_ID } from "@crm/db/workspace";
import type { companyResearchResult } from "@crm/validation/company-research";
import { generateText } from "ai";
import { defineTool } from "eve/tools";
import { type DefaultTreeAdapterTypes, parse } from "parse5";
import { z } from "zod";
import { createCodexModel } from "../lib/codex/model";
import { codexBindingFor } from "../lib/codex/selection";
import {
	claimCompanyResearchAttempt,
	companyResearchActivity,
} from "../lib/company-research-attempt";
import { companyResearchOwner } from "../lib/company-research-authority";
import { COMPANY_RESEARCH } from "../lib/company-research-config";
import { companyResearchState } from "../lib/company-research-state";
import { focus, spend } from "../lib/focus";
import {
	researchClaims,
	researchPagesForModel,
	verifyResearchEvidence,
} from "../lib/research-evidence";
import { RESEARCH_EVIDENCE } from "../lib/research-evidence-config";
import { crawl4aiReaderAccess } from "../lib/site-live-read";
import { readStaticSite } from "../lib/site-static-reader";
import {
	normalizeSiteTarget,
	siteConnectionAllowed,
} from "../lib/site-target-guard";

const refused = (reason: string) => ({ written: false as const, reason });

function pageLinks(html: string, source: string): string[] {
	const origin = new URL(source);
	const links = new Set<string>();
	const walk = (node: DefaultTreeAdapterTypes.Node) => {
		if ("tagName" in node && node.tagName === "a") {
			const href = node.attrs.find((attr) => attr.name === "href")?.value;
			try {
				if (
					href &&
					href.length <= COMPANY_RESEARCH.urlBytes &&
					!/[\s\\]/u.test(href)
				) {
					const url = new URL(href, origin);
					if (
						url.origin === origin.origin &&
						!url.hash &&
						siteConnectionAllowed(url, origin)
					)
						links.add(url.href);
				}
			} catch {}
		}
		if ("childNodes" in node) for (const child of node.childNodes) walk(child);
	};
	walk(parse(html));
	return [...links];
}

export async function researchCompanyForOwner(
	_companyId: string,
	_userId: string,
	_options: { signal?: AbortSignal; charge: typeof spend | null },
): Promise<z.infer<typeof companyResearchResult>> {
	return refused("Research requires managed session budget authority.");
}

function admitResearchStep(
	companyId: string,
	userId: string,
	sessionId: string,
) {
	const { operation, step } = companyResearchState.get();
	if (focus.get().budget !== 2)
		return refused("Research requires a two-unit session ceiling.");
	if (!step || step.entered || operation?.reservedStep === step.id)
		return refused("Research requires a checkpointed two-unit charge.");
	companyResearchState.update((state) => ({
		...state,
		step: { ...step, entered: true },
	}));
	if (
		operation &&
		(operation.companyId !== companyId ||
			operation.userId !== userId ||
			operation.sessionId !== sessionId ||
			focus.get().spent !== 2)
	)
		return refused("Research requires a checkpointed two-unit charge.");
	if (!operation && focus.get().spent !== 0) {
		if (focus.get().spent + 2 > focus.get().budget) {
			const charge = spend(2);
			if (!charge.ok) return refused(charge.reason);
		}
		return refused("Research requires a fresh managed session.");
	}
	return { operation, step };
}

async function researchCompanyStep(
	companyId: string,
	userId: string,
	options: { signal?: AbortSignal; sessionId: string },
) {
	try {
		const admission = admitResearchStep(companyId, userId, options.sessionId);
		if ("written" in admission) return admission;
		const { operation, step } = admission;
		if (operation) {
			const existing = await companyResearchActivity(
				companyId,
				options.sessionId,
			);
			if (existing) return existing;
			if (Date.now() >= operation.reservedAt + COMPANY_RESEARCH.timeoutMs)
				return refused(
					"Research deadline expired. Check the timeline before retrying.",
				);
		}
		const member = await db.member.findUnique({
			where: {
				organizationId_userId: { organizationId: WORKSPACE_ID, userId },
			},
			select: { role: true },
		});
		if (member?.role !== "owner")
			return refused("Research requires the signed-in owner's request.");
		const binding = await codexBindingFor(userId);
		if (binding?.kind !== "CHATGPT")
			return refused(
				"An active Codex subscription and selected model are required.",
			);
		const company = await db.company.findUnique({
			where: { id: companyId },
			select: {
				id: true,
				name: true,
				domain: true,
				website: true,
				ownerId: true,
			},
		});
		if (!company) return refused("No such company.");
		const input =
			company.website ?? (company.domain ? `https://${company.domain}` : null);
		if (!input) return refused("This company has no website.");
		const home = normalizeSiteTarget(input);
		if (!home || !siteConnectionAllowed(home, home))
			return refused("The company website is not an admissible homepage.");
		const reader = crawl4aiReaderAccess({
			origin: process.env.CRM_CRAWL4AI_ORIGIN ?? "",
			token: process.env.CRM_CRAWL4AI_TOKEN ?? "",
		});
		const ready = await reader.ready();
		if (!ready.ok) return refused(ready.reason);
		if (!operation) {
			options.signal?.throwIfAborted();
			const charge = spend(2);
			if (!charge.ok) return refused(charge.reason);
			companyResearchState.update((state) => ({
				...state,
				operation: {
					companyId,
					userId,
					sessionId: options.sessionId,
					reservedAt: Date.now(),
					reservedStep: step.id,
				},
			}));
			return { reserved: true as const };
		}
		const remaining =
			operation.reservedAt + COMPANY_RESEARCH.timeoutMs - Date.now();
		if (remaining <= 0)
			return refused(
				"Research deadline expired. Check the timeline before retrying.",
			);
		const signal = AbortSignal.any([
			AbortSignal.timeout(remaining),
			...(options.signal ? [options.signal] : []),
		]);
		signal.throwIfAborted();
		if (
			!(await claimCompanyResearchAttempt(
				options.sessionId,
				operation.reservedAt,
			))
		)
			return (
				(await companyResearchActivity(companyId, options.sessionId)) ??
				refused(
					"Research outcome is indeterminate. Check the timeline before retrying.",
				)
			);
		const candidates = [home.href];
		const seen = new Set<string>();
		const captured: { id: string; url: string; markdown: string }[] = [];
		for (
			let index = 0;
			index < candidates.length && index < RESEARCH_EVIDENCE.pages;
			index++
		) {
			signal.throwIfAborted();
			const url = candidates[index];
			if (!url || seen.has(url)) continue;
			seen.add(url);
			const document = await readStaticSite(url, {
				companyUrl: home.href,
				signal,
			});
			if (document.outcome !== "read") return refused(document.reason);
			if (seen.has(document.finalUrl) && document.finalUrl !== url)
				return refused("Duplicate research page.");
			seen.add(document.finalUrl);
			const page = await reader.processInline(
				{
					fetchedUrl: document.finalUrl,
					html: document.html,
				},
				{ signal },
			);
			signal.throwIfAborted();
			if (page.outcome !== "page") return refused(page.reason);
			captured.push({
				id: `P${captured.length + 1}`,
				url: document.finalUrl,
				markdown: page.markdown ?? "",
			});
			if (!researchPagesForModel(captured))
				return refused("Public website text exceeds safe research limits.");
			if (index === 0)
				for (const link of pageLinks(document.html, document.finalUrl)) {
					if (candidates.length === RESEARCH_EVIDENCE.pages) break;
					if (!seen.has(link) && !candidates.includes(link))
						candidates.push(link);
				}
		}
		const pages = researchPagesForModel(captured);
		if (!pages) return refused("No safe public website text is available.");
		const result = await generateText({
			model: createCodexModel(binding.userId, binding.modelId, "CHATGPT"),
			system: COMPANY_RESEARCH.instruction,
			prompt: JSON.stringify(pages),
			maxOutputTokens: COMPANY_RESEARCH.modelTokens,
			maxRetries: 0,
			tools: {},
			abortSignal: signal,
		});
		signal.throwIfAborted();
		if (Buffer.byteLength(result.text) > COMPANY_RESEARCH.modelBytes)
			return refused("The research response exceeds safe limits.");
		const candidate = researchClaims.safeParse(JSON.parse(result.text));
		if (!candidate.success)
			return refused("Research model returned invalid claims.");
		const { brief } = verifyResearchEvidence(pages, candidate.data);
		const body = formatBrief(brief);
		const now = new Date();
		const author = await researchAuthor(company.ownerId);
		if (!author) return refused("No user to attribute to.");
		return await db.$transaction(async (tx) => {
			await tx.$queryRaw`SELECT id FROM "company" WHERE id = ${companyId} FOR UPDATE`;
			const existing = await tx.activity.findFirst({
				where: {
					companyId,
					type: ActivityType.ENRICHMENT,
					meta: { path: ["operationKey"], equals: options.sessionId },
				},
				select: { id: true },
			});
			if (existing) return { written: true as const, activityId: existing.id };
			const member = await tx.member.findUnique({
				where: {
					organizationId_userId: { organizationId: WORKSPACE_ID, userId },
				},
				select: { role: true },
			});
			const connection = await tx.codexConnection.findUnique({
				where: { userId },
				select: { status: true, kind: true, modelId: true },
			});
			const current = await tx.company.findUnique({
				where: { id: companyId },
				select: { domain: true, website: true },
			});
			if (
				member?.role !== "owner" ||
				connection?.status !== "ACTIVE" ||
				connection.kind !== "CHATGPT" ||
				connection.modelId !== binding.modelId ||
				!current ||
				current.domain !== company.domain ||
				current.website !== company.website ||
				signal.aborted
			)
				return refused("Research authority or website changed. Start again.");
			const activity = await tx.activity.create({
				data: {
					type: ActivityType.ENRICHMENT,
					subject: `Research brief — ${company.name}`,
					body,
					occurredAt: now,
					companyId,
					createdById: author,
					meta: {
						operationKey: options.sessionId,
						source: "crawl4ai",
						endpoint: "raw-inline/codex",
						creditCost: 0,
						agent: "people-research",
					},
				},
				select: { id: true },
			});
			await tx.company.update({
				where: { id: companyId },
				data: { lastActivityAt: now },
			});
			await lockIdempotencyKey(tx, `agent-task:brand::${companyId}:`);
			const pending = await tx.agentTask.findFirst({
				where: { kind: "brand", companyId, finishedAt: null },
				select: { id: true },
			});
			if (!pending)
				await tx.agentTask.create({
					data: {
						contactId: null,
						companyId,
						kind: "brand",
						reason: `Briefing requested by a rep (${userId})`,
						priority: PRIORITY.brand,
						budget: 2,
						dueAt: now,
					},
				});
			return { written: true as const, activityId: activity.id };
		});
	} catch {
		return refused(
			"Company research did not complete. Check the timeline before retrying.",
		);
	}
}

export default defineTool({
	description:
		"Read a company's marketing site and write a research brief to its timeline: positioning, pricing, who they sell to, notable customers, recent news.",
	inputSchema: z.object({ companyId: z.string() }),
	async execute({ companyId }, ctx) {
		const userId = companyResearchOwner(ctx, companyId);
		if (!userId)
			return refused("Research requires the signed-in owner's request.");
		const result = await researchCompanyStep(companyId, userId, {
			signal: ctx.abortSignal,
			sessionId: ctx.session.id,
		});
		if ("written" in result)
			companyResearchState.update((state) => ({ ...state, result }));
		return result;
	},
});

async function researchAuthor(ownerId: string | null) {
	return ownerId ?? (await db.user.findFirst({ select: { id: true } }))?.id;
}

function formatBrief(
	brief: ReturnType<typeof verifyResearchEvidence>["brief"],
): string {
	const lines: string[] = [];
	if (brief.positioning) lines.push(brief.positioning);
	if (brief.pricingModel) lines.push(`Pricing: ${brief.pricingModel}`);
	if (brief.targetCustomer) lines.push(`Sells to: ${brief.targetCustomer}`);
	if (brief.notableCustomers.length > 0)
		lines.push(`Customers: ${brief.notableCustomers.join(", ")}`);
	if (brief.recentNews.length > 0)
		lines.push(
			`Recently:\n${brief.recentNews.map((item) => `• ${item}`).join("\n")}`,
		);
	return lines.join("\n\n");
}
