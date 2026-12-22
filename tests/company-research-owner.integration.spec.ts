import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	expect,
	it,
	mock,
	spyOn,
} from "bun:test";
import crm from "../apps/agent/agent/channels/crm";
import * as codex from "../apps/agent/agent/lib/codex/model";
import { seal } from "../apps/agent/agent/lib/codex/seal";
import { spend } from "../apps/agent/agent/lib/focus";
import { companyPreamble } from "../apps/agent/agent/lib/preamble";
import { SITE_CRAWL4AI } from "../apps/agent/agent/lib/site-crawl4ai-config";
import * as live from "../apps/agent/agent/lib/site-live-read";
import * as staticReader from "../apps/agent/agent/lib/site-static-reader";
import { siteStaticTransport } from "../apps/agent/agent/lib/site-static-transport";
import * as tool from "../apps/agent/agent/tools/research_company";
import { researchSessionFixture } from "../apps/agent/test/research-session-fixture";
import { db } from "../packages/db/src/index";
import { WORKSPACE_ID } from "../packages/db/src/workspace";
import { companyResearchResult } from "../packages/validation/src/company-research";

const original = { ...siteStaticTransport };
const realFetch = globalThis.fetch;
const realReader = live.crawl4aiReaderAccess;
const bridgeEnvironment = {
	url: process.env.AGENT_URL,
	secret: process.env.AGENT_BRIDGE_SECRET,
};
let bridgeOrigin: string | null = null;
const savedKey = process.env.CRM_SECRETS_KEY;
const userId = `owner-research-${crypto.randomUUID()}`;
let companyId = "";
const requests: string[] = [];
const modelBodies: string[] = [];
let modelText = "";
let modelFailure = false;
const quote = "Acme sells testing equipment for independent laboratories.";
const claims = {
	positioning: {
		text: quote,
		quotes: [{ page: "P1", url: "https://company.com/", quote }],
	},
	pricingModel: {
		text: "Costs $999 per seat.",
		quotes: [{ page: "P1", url: "https://company.com/", quote }],
	},
};

function completion(text: string) {
	const item = {
		type: "message",
		id: "msg_1",
		role: "assistant",
		status: "completed",
		content: [{ type: "output_text", text, annotations: [] }],
	};
	const response = {
		id: "resp_1",
		created_at: 1,
		model: "gpt-synthetic",
		status: "completed",
		usage: {
			input_tokens: 5,
			input_tokens_details: { cached_tokens: 0 },
			output_tokens: 1,
			output_tokens_details: { reasoning_tokens: 0 },
		},
	};
	return new Response(
		[
			{ type: "response.created", response },
			{
				type: "response.output_item.added",
				output_index: 0,
				item: { type: "message", id: "msg_1" },
			},
			{
				type: "response.output_text.delta",
				item_id: "msg_1",
				output_index: 0,
				content_index: 0,
				delta: text,
			},
			{ type: "response.output_item.done", output_index: 0, item },
			{ type: "response.completed", response },
		]
			.map((event) => `data: ${JSON.stringify(event)}\n\n`)
			.join(""),
		{ headers: { "content-type": "text/event-stream" } },
	);
}

let fixture: Awaited<ReturnType<typeof researchSessionFixture>>;
beforeAll(async () => {
	fixture = await researchSessionFixture();
}, 120000);
afterAll(async () => {
	await fixture?.close();
});
async function managedResearch(companyId: string, userId: string) {
	const response = await realFetch(
		`${fixture.origin}/internal/crm/company-research`,
		{
			method: "POST",
			headers: {
				authorization: "Bearer synthetic-research-bridge",
				"content-type": "application/json",
			},
			body: JSON.stringify({ companyId, userId }),
			signal: AbortSignal.timeout(50000),
		},
	);
	return companyResearchResult.parse(await response.json());
}

beforeEach(async () => {
	requests.length = 0;
	modelBodies.length = 0;
	bridgeOrigin = null;
	modelText = JSON.stringify(claims);
	modelFailure = false;
	process.env.CRM_SECRETS_KEY = "cd".repeat(32);
	await db.trackingCounter.deleteMany({
		where: { key: { startsWith: "site:get:" } },
	});
	await db.organization.upsert({
		where: { id: WORKSPACE_ID },
		update: {},
		create: {
			id: WORKSPACE_ID,
			name: "Test",
			slug: "test",
			createdAt: new Date(),
		},
	});
	await db.user.create({
		data: {
			id: userId,
			name: "PRIVATE_OWNER_CANARY",
			email: `${userId}@example.test`,
		},
	});
	await db.member.create({
		data: {
			id: userId,
			userId,
			organizationId: WORKSPACE_ID,
			role: "owner",
			createdAt: new Date(),
		},
	});
	const accessToken = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, "https://api.openai.com/auth": { chatgpt_account_id: "synthetic-account" } })).toString("base64url")}.sig`;
	await db.codexConnection.create({
		data: {
			userId,
			label: "Synthetic test connection",
			kind: "CHATGPT",
			status: "ACTIVE",
			modelId: "gpt-synthetic",
			modelContextWindowTokens: 262144,
			sealed: seal(
				JSON.stringify({
					kind: "CHATGPT",
					accessToken,
					refreshToken: "synthetic-refresh",
					idToken: null,
				}),
				`codex-connection:${userId}`,
			),
		},
	});
	companyId = (
		await db.company.create({
			data: {
				name: "PRIVATE_COMPANY_CANARY",
				domain: "company.com",
				website: "https://company.com/",
				ownerId: userId,
				description: "PRIVATE_DESCRIPTION_CANARY",
			},
		})
	).id;
	await db.activity.create({
		data: {
			type: "NOTE",
			subject: "PRIVATE_NOTE_CANARY",
			body: "PRIVATE_NOTE_BODY_CANARY",
			companyId,
			createdById: userId,
			occurredAt: new Date(),
		},
	});
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	siteStaticTransport.fetch = async (url, init) => {
		requests.push(`${init.resource ?? "document"}:${url.pathname}`);
		return new Response(
			init.resource === "robots"
				? "User-agent: *\nAllow: /"
				: `<p>${quote}</p>${Array.from({ length: 12 }, (_, i) => `<a href="/page-${i}">Page</a>`).join("")}`,
			{
				headers: {
					"content-type":
						init.resource === "robots" ? "text/plain" : "text/html",
				},
			},
		);
	};
	const offline = live.offlineCrawl4aiReaderAccess({
		origin: "http://127.0.0.1:31999",
		token: "synthetic-crawl-token",
	});
	spyOn(live, "crawl4aiReaderAccess").mockImplementation(() => ({
		...offline,
		processInline: async (input) => {
			const result = await offline.processInline({
				...input,
				fetchedUrl: input.fetchedUrl.replace("company.com", "company.test"),
			});
			return result.outcome === "page"
				? {
						...result,
						requestedUrl: input.fetchedUrl,
						finalUrl: input.fetchedUrl,
					}
				: result;
		},
	}));
	spyOn(globalThis, "fetch").mockImplementation(
		Object.assign(
			async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
				if (bridgeOrigin && new URL(String(input)).origin === bridgeOrigin)
					return realFetch(input, init);
				if (String(input) === "http://127.0.0.1:31999/crawl") {
					const raw = JSON.parse(String(init?.body)).urls[0];
					expect(raw.startsWith(`raw:${SITE_CRAWL4AI.rawPrefix}`)).toBe(true);
					return Response.json({
						success: true,
						results: [
							{
								success: true,
								url: raw,
								html: raw.slice(4),
								cleaned_html: `<p>${quote}</p>`,
								markdown: { raw_markdown: quote },
								status_code: 200,
								error_message: "",
								redirected_url: null,
							},
						],
					});
				}
				if (
					String(input) === "https://chatgpt.com/backend-api/codex/responses"
				) {
					modelBodies.push(String(init?.body));
					if (modelFailure) throw new Error("Synthetic model failure");
					return completion(modelText);
				}
				throw new Error(`UNEXPECTED_NETWORK:${String(input)}`);
			},
			{
				preconnect() {
					throw new Error("UNEXPECTED_PRECONNECT");
				},
			},
		),
	);
});

afterEach(async () => {
	mock.restore();
	Object.assign(siteStaticTransport, original);
	for (const [key, value] of [
		["AGENT_URL", bridgeEnvironment.url],
		["AGENT_BRIDGE_SECRET", bridgeEnvironment.secret],
	] as const) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	await db.activity.deleteMany({ where: { companyId } });
	await db.agentTask.deleteMany({ where: { companyId } });
	await db.company.delete({ where: { id: companyId } });
	await db.codexConnection.delete({ where: { userId } });
	await db.member.delete({ where: { id: userId } });
	await db.user.delete({ where: { id: userId } });
	if (savedKey === undefined) delete process.env.CRM_SECRETS_KEY;
	else process.env.CRM_SECRETS_KEY = savedKey;
});

it("rejects unmanaged spending without a fabricated Eve context", async () => {
	expect(
		await tool.researchCompanyForOwner(companyId, userId, { charge: spend }),
	).toEqual({
		written: false,
		reason: "Research requires managed session budget authority.",
	});
	expect(() => spend(2)).toThrow("No active eve context");
	expect(requests).toEqual([]);
	expect(modelBodies).toEqual([]);
});

it("shows private CRM canaries in the normal company preamble without sending them", async () => {
	const contact = await db.contact.create({
		data: {
			firstName: "PRIVATE_CONTACT_CANARY",
			title: "PRIVATE_TITLE_CANARY",
			companyId,
		},
	});
	const deal = await db.deal.create({
		data: {
			name: "PRIVATE_DEAL_CANARY",
			companyId,
			ownerId: userId,
		},
	});
	try {
		const { markdown } = await companyPreamble(companyId, {
			dispatched: false,
		});
		for (const canary of [
			"PRIVATE_COMPANY_CANARY",
			"PRIVATE_CONTACT_CANARY",
			"PRIVATE_TITLE_CANARY",
			"PRIVATE_DEAL_CANARY",
		])
			expect(markdown).toContain(canary);
		expect(markdown).toContain("Start with `read_company_history`");
		expect(requests).toEqual([]);
		expect(modelBodies).toEqual([]);
	} finally {
		await db.deal.delete({ where: { id: deal.id } });
		await db.contact.delete({ where: { id: contact.id } });
	}
});

it("mounts only an authenticated narrow owner Research bridge", async () => {
	const route = crm.routes?.find(
		(entry) => entry.path === "/internal/crm/company-research",
	);
	expect(route).toBeDefined();
	if (route?.transport !== "http") throw new Error("Missing route");
	const response = await route.handler(
		new Request("http://agent/internal/crm/company-research", {
			method: "POST",
			body: JSON.stringify({ companyId, userId }),
		}),
		{} as never,
	);
	expect(response.status).toBe(401);
	expect(requests).toEqual([]);
	expect(modelBodies).toEqual([]);
});

it("refuses uncharged Research through the registered procedure, HTTP bridge and timeline readback", async () => {
	const { researchProcedureFixture } = await import(
		"../apps/api/test/company-research-procedure-fixture"
	);
	const api = await researchProcedureFixture();
	const route = crm.routes?.find(
		(entry) => entry.path === "/internal/crm/company-research",
	);
	if (route?.transport !== "http") throw new Error("Missing route");
	process.env.AGENT_BRIDGE_SECRET = "synthetic-research-bridge";
	const responses: unknown[] = [];
	const admittedReader = live.offlineCrawl4aiReaderAccess({
		origin: "http://127.0.0.1:31999",
		token: "synthetic-crawl-token",
	});
	const ready = mock(async () => ({ ok: true as const }));
	const extraction = spyOn(admittedReader, "processInline");
	const reader = spyOn(live, "crawl4aiReaderAccess").mockReturnValue({
		...admittedReader,
		ready,
	});
	const site = spyOn(staticReader, "readStaticSite");
	const model = spyOn(codex, "createCodexModel");
	const persistence = spyOn(db, "$transaction");
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(request) {
			const response = await route.handler(request, {} as never);
			responses.push(await response.clone().json());
			return response;
		},
	});
	bridgeOrigin = server.url.origin;
	process.env.AGENT_URL = bridgeOrigin;
	try {
		await expect(
			api.call(null, "companies.research", { id: companyId }),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		expect(responses).toEqual([]);
		const failure = await api
			.call(userId, "companies.research", { id: companyId })
			.then(
				() => null,
				(error: Error) => error,
			);
		expect(reader).not.toHaveBeenCalled();
		expect(ready).not.toHaveBeenCalled();
		expect(site).not.toHaveBeenCalled();
		expect(extraction).not.toHaveBeenCalled();
		expect(model).not.toHaveBeenCalled();
		expect(persistence).not.toHaveBeenCalled();
		expect(failure).toMatchObject({
			code: "BAD_REQUEST",
			message: "Research requires managed session budget authority.",
		});
		expect(responses).toEqual([
			{
				written: false,
				reason: "Research requires managed session budget authority.",
			},
		]);
		expect(requests).toEqual([]);
		expect(reader).not.toHaveBeenCalled();
		expect(modelBodies).toEqual([]);
		const timeline = await api.call(userId, "activities.timeline", {
			companyId,
		});
		expect(timeline).toMatchObject({
			entries: [
				expect.objectContaining({
					type: "NOTE",
					body: "PRIVATE_NOTE_BODY_CANARY",
				}),
			],
		});
		expect(
			await db.activity.count({ where: { companyId, type: "ENRICHMENT" } }),
		).toBe(0);
		expect(await db.agentTask.count({ where: { companyId } })).toBe(0);
		expect(
			await db.company.findUnique({
				where: { id: companyId },
				select: {
					lastActivityAt: true,
					description: true,
					enrichmentStatus: true,
				},
			}),
		).toEqual({
			lastActivityAt: null,
			description: "PRIVATE_DESCRIPTION_CANARY",
			enrichmentStatus: "PENDING",
		});
		expect(
			await db.trackingCounter.count({
				where: { key: { startsWith: "site:get:" } },
			}),
		).toBe(0);
	} finally {
		server.stop(true);
		await api.close();
	}
});

it("persists through the registered Research procedure, private HTTP bridge and timeline procedure", async () => {
	const { researchProcedureFixture } = await import(
		"../apps/api/test/company-research-procedure-fixture"
	);
	const api = await researchProcedureFixture();
	const route = crm.routes?.find(
		(entry) => entry.path === "/internal/crm/company-research",
	);
	if (route?.transport !== "http") throw new Error("Missing route");
	process.env.AGENT_BRIDGE_SECRET = "synthetic-research-bridge";
	bridgeOrigin = fixture.origin;
	process.env.AGENT_URL = bridgeOrigin;
	try {
		await expect(
			api.call(null, "companies.research", { id: companyId }),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		expect(requests).toEqual([]);
		expect(
			await api.call(userId, "companies.research", { id: companyId }),
		).toEqual({ ok: true, queued: true });
		const timeline = await api.call(userId, "activities.timeline", {
			companyId,
		});
		expect(timeline).toMatchObject({
			entries: expect.arrayContaining([
				expect.objectContaining({
					type: "ENRICHMENT",
					body: quote,
					subject: "Research brief — PRIVATE_COMPANY_CANARY",
				}),
			]),
		});
		expect(modelBodies).toHaveLength(1);
		expect(await db.agentTask.count({ where: { companyId } })).toBe(1);
		expect(
			await db.agentTask.findFirst({
				where: { companyId },
				select: { kind: true, budget: true },
			}),
		).toEqual({ kind: "brand", budget: 2 });
	} finally {
		await api.close();
	}
});

it.each(["member", "admin"])(
	"refuses workspace %s with zero reads",
	async (role) => {
		await db.member.update({ where: { id: userId }, data: { role } });
		expect(await managedResearch(companyId, userId)).toMatchObject({
			written: false,
			reason: "Research requires the signed-in owner's request.",
		});
		expect(requests).toEqual([]);
		expect(modelBodies).toEqual([]);
		expect(
			await db.activity.count({ where: { companyId, type: "ENRICHMENT" } }),
		).toBe(0);
	},
);

it.each(["API_KEY", "INACTIVE"])(
	"refuses %s connections without model or site calls",
	async (state) => {
		await db.codexConnection.update({
			where: { userId },
			data:
				state === "API_KEY"
					? { kind: "API_KEY" }
					: { status: "NEEDS_RECONNECT" },
		});
		expect(await managedResearch(companyId, userId)).toMatchObject({
			written: false,
			reason: "An active Codex subscription and selected model are required.",
		});
		expect(requests).toEqual([]);
		expect(modelBodies).toEqual([]);
	},
);

it("keeps the real production reader held with zero transport calls", async () => {
	spyOn(live, "crawl4aiReaderAccess").mockImplementation(realReader);
	expect(
		await realReader({
			origin: "http://127.0.0.1:31999",
			token: "synthetic-crawl-token",
		}).ready(),
	).toMatchObject({
		ok: false,
		missing: expect.arrayContaining(["target_admission_not_wired"]),
	});
	expect(await managedResearch(companyId, userId)).toMatchObject({
		written: false,
	});
	expect(requests).toEqual([]);
	expect(modelBodies).toEqual([]);
});

it("refuses a connection without a selected model before site reads", async () => {
	await db.codexConnection.update({
		where: { userId },
		data: { modelId: null },
	});
	expect(await managedResearch(companyId, userId)).toMatchObject({
		written: false,
	});
	expect(requests).toEqual([]);
	expect(modelBodies).toEqual([]);
});

it.each(["malformed", "unavailable"])(
	"does not persist a %s model response",
	async (state) => {
		modelText = "not-json";
		modelFailure = state === "unavailable";
		expect(await managedResearch(companyId, userId)).toMatchObject({
			written: false,
		});
		expect(modelBodies).toHaveLength(1);
		expect(
			await db.activity.count({ where: { companyId, type: "ENRICHMENT" } }),
		).toBe(0);
	},
);

it("writes a grounded owner brief from eight bounded public pages without CRM canaries", async () => {
	const result = await managedResearch(companyId, userId);
	expect(result).toMatchObject({ written: true });
	const activity = await db.activity.findFirst({
		where: { companyId, type: "ENRICHMENT" },
	});
	expect(activity?.body).toBe(quote);
	expect(activity?.subject).toBe("Research brief — PRIVATE_COMPANY_CANARY");
	expect(activity?.createdById).toBe(userId);
	expect(activity?.meta).toMatchObject({ source: "crawl4ai", creditCost: 0 });
	expect(
		requests.filter((value) => value.startsWith("document:")),
	).toHaveLength(8);
	expect(requests.filter((value) => value.startsWith("robots:"))).toHaveLength(
		8,
	);
	expect(modelBodies).toHaveLength(1);
	const modelBody = modelBodies[0];
	if (!modelBody) throw new Error("Missing model request");
	const body = JSON.parse(modelBody);
	expect(body.model).toBe("gpt-synthetic");
	expect(body.store).toBe(false);
	expect(body.tools ?? []).toEqual([]);
	expect(modelBodies[0]).not.toContain("PRIVATE_");
	expect(modelBodies[0]).not.toContain(companyId);
	expect(modelBodies[0]).not.toContain(userId);
	expect(
		await db.company.findUnique({
			where: { id: companyId },
			select: {
				lastActivityAt: true,
				description: true,
				enrichmentStatus: true,
			},
		}),
	).toMatchObject({
		lastActivityAt: expect.any(Date),
		description: "PRIVATE_DESCRIPTION_CANARY",
		enrichmentStatus: "PENDING",
	});
});
