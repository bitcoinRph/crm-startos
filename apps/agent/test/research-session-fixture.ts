import { spawn } from "node:child_process";
import {
	cp,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDisposableLoopbackTestDatabase } from "@crm/db/local-database";
import { z } from "zod";
import * as live from "../agent/lib/site-live-read";
import * as staticReader from "../agent/lib/site-static-reader";

const fixtureFetch = globalThis.fetch;

const receipt = z.object({
	type: z.string(),
	data: z.any().optional(),
	focus: z.object({
		spent: z.number(),
		budget: z.number(),
		exhausted: z.boolean(),
	}),
	sessionId: z.string(),
});

export async function researchSessionFixture(
	options: {
		double?: boolean;
		exhausted?: boolean;
		budget?: number;
		resolverError?: boolean;
		inferenceMode?: "DISABLED" | "LOCAL" | "LEGACY_GATEWAY";
	} = {},
) {
	const testDatabaseUrl = process.env.TEST_DATABASE_URL;
	if (
		process.env.NODE_ENV !== "test" ||
		!isDisposableLoopbackTestDatabase(testDatabaseUrl)
	)
		throw new Error("Disposable loopback database required");
	const root = resolve(import.meta.dir, "../../..");
	const directory = await mkdtemp(join(tmpdir(), "research-session-"));
	const rpc = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(request) {
			const input = await request.json();
			const path = new URL(request.url).pathname;
			if (path === "/ready")
				return Response.json(
					await live
						.crawl4aiReaderAccess({
							origin: "http://127.0.0.1:31999",
							token: "synthetic-crawl-token",
						})
						.ready(),
				);
			if (path === "/site")
				return Response.json(
					await staticReader.readStaticSite(input.url, {
						companyUrl: input.companyUrl,
						signal: request.signal,
					}),
				);
			if (path === "/inline")
				return Response.json(
					await live
						.crawl4aiReaderAccess({
							origin: "http://127.0.0.1:31999",
							token: "synthetic-crawl-token",
						})
						.processInline(input, { signal: request.signal }),
				);
			if (path === "/model") {
				try {
					return await fetch(
						"https://chatgpt.com/backend-api/codex/responses",
						{
							method: "POST",
							body: input.body,
							headers: input.headers,
							signal: request.signal,
						},
					);
				} catch {
					return new Response("Synthetic model transport unavailable", {
						status: 503,
					});
				}
			}
			return new Response("Unexpected fixture request", { status: 500 });
		},
	});
	await cp(join(root, "apps/agent/agent"), join(directory, "agent"), {
		recursive: true,
	});
	for (const name of [
		"tools",
		"subagents",
		"skills",
		"schedules",
		"connections",
		"sandbox",
		"channels",
		"hooks",
	])
		await rm(join(directory, "agent", name), { recursive: true, force: true });
	for (const name of ["tools", "channels", "hooks"])
		await mkdir(join(directory, "agent", name));
	await cp(
		join(root, "apps/agent/agent/tools/research_company.ts"),
		join(directory, "agent/tools/research_company.ts"),
	);
	await cp(
		join(root, "apps/agent/agent/channels/crm.ts"),
		join(directory, "agent/channels/crm.ts"),
	);
	await cp(
		join(root, "apps/agent/agent/hooks"),
		join(directory, "agent/hooks"),
		{ recursive: true },
	);
	await cp(join(root, "apps/agent/data"), join(directory, "data"), {
		recursive: true,
	});
	await symlink(
		join(root, "apps/agent/node_modules"),
		join(directory, "node_modules"),
	);
	await writeFile(
		join(directory, "package.json"),
		JSON.stringify({
			name: "offline-research-session",
			type: "module",
			dependencies: { eve: "0.29.4" },
		}),
	);
	await writeFile(
		join(directory, "agent/lib/fixture-rpc.ts"),
		`export async function rpc(path,input={},signal){const response=await fetch('${rpc.url.origin}'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input),signal});return response.json();}`,
	);
	await writeFile(
		join(directory, "agent/lib/site-static-reader.ts"),
		`import {rpc} from './fixture-rpc';export async function readStaticSite(url,options){return rpc('/site',{url,companyUrl:options.companyUrl},options?.signal);}`,
	);
	await writeFile(
		join(directory, "agent/lib/site-live-read.ts"),
		`export * from '${root}/apps/agent/agent/lib/site-live-read';import {rpc} from './fixture-rpc';export function crawl4aiReaderAccess(){return {ready:()=>rpc('/ready'),processInline:(input,options)=>rpc('/inline',input,options?.signal)};}`,
	);
	if (options.resolverError) {
		const dispatcherPath = join(
			directory,
			"agent/lib/company-research-dispatcher.ts",
		);
		await writeFile(
			dispatcherPath,
			(await readFile(dispatcherPath, "utf8")).replace(
				"const companyId = companyResearchCompanyId(ctx);",
				'throw new Error("SYNTHETIC_RESEARCH_RESOLVER_FAILURE");\nconst companyId = companyResearchCompanyId(ctx);',
			),
		);
	}
	if (options.double) {
		const toolPath = join(directory, "agent/tools/research_company.ts");
		const toolSource = await readFile(toolPath, "utf8");
		const originalExport = "export default defineTool({";
		if (toolSource.split(originalExport).length !== 2)
			throw new Error("Missing fixture tool definition");
		await writeFile(
			toolPath,
			`${toolSource.replace(originalExport, "const originalResearchTool = defineTool({")}\nlet fixtureSequence=Promise.resolve();\nexport default defineTool({...originalResearchTool,async execute(input,ctx){const prior=fixtureSequence;const next=Promise.withResolvers<void>();fixtureSequence=next.promise;await prior;try{return await originalResearchTool.execute(input,ctx);}finally{next.resolve();}}});`,
		);
	}
	const taskPath = join(directory, "agent/instructions/task.ts");
	if (options.budget)
		await writeFile(
			taskPath,
			(await readFile(taskPath, "utf8")).replace(
				"setBudget(2)",
				`setBudget(${options.budget})`,
			),
		);
	const agentPath = join(directory, "agent/agent.ts");
	if (options.double)
		await writeFile(
			agentPath,
			`import {defineAgent,defineDynamic} from 'eve';import {mockModel} from 'eve/evals';import {unavailableModel} from './lib/inference/local';export default defineAgent({modelContextWindowTokens:262144,model:defineDynamic({fallback:unavailableModel(),events:{'step.started':(_event,ctx)=>mockModel({provider:'fixture',modelId:'adversarial-two-calls',respond:({toolResults})=>toolResults.length? 'Finished.':{toolCalls:[{name:'research_company',input:{companyId:ctx.session.auth.current.attributes.companyId}},{name:'research_company',input:{companyId:ctx.session.auth.current.attributes.companyId}}]}})}})});`,
		);
	await writeFile(
		join(directory, "agent/lib/fixture-fetch.ts"),
		`const original=globalThis.fetch;globalThis.fetch=async(input,init)=>{if(String(input)==='https://chatgpt.com/backend-api/codex/responses')return original('${rpc.url.origin}/model',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({body:String(init?.body),headers:Object.fromEntries(new Headers(init?.headers))})});return original(input,init);};`,
	);
	await writeFile(
		agentPath,
		`import './lib/fixture-fetch';\n${await readFile(agentPath, "utf8")}`,
	);
	await mkdir(join(directory, "agent/hooks"), { recursive: true });
	await writeFile(
		join(directory, "agent/hooks/zz-fixture-receipt.ts"),
		`import {defineHook} from 'eve/hooks';import {focus,spend,setBudget} from '../lib/focus';import {appendFileSync} from 'node:fs';export default defineHook({events:{${options.exhausted ? "'session.started':()=>{setBudget(4);spend(4);}," : ""}'*':(event,ctx)=>{appendFileSync('${directory}/receipts.jsonl',JSON.stringify({type:event.type,data:event.data,focus:focus.get(),sessionId:ctx.session.id})+'\\n');}}});`,
	);
	await writeFile(
		join(directory, "agent/channels/fixture.ts"),
		`import {defineChannel,POST} from 'eve/channels';export default defineChannel({routes:[POST('/fixture/cancel',async(request,{getSession})=>{const {sessionId}=await request.json();return Response.json(await getSession(sessionId).cancel());}),POST('/fixture/start',async(request,{send})=>{const {companyId,userId}=await request.json();const session=await send('Run the fixed company research operation.',{auth:{authenticator:'crm-company-research',principalType:'user',principalId:userId,attributes:{purpose:'company-research',companyId}},mode:'task',continuationToken:'fixture:'+crypto.randomUUID()});const stream=await session.getEventStream();return new Response(stream.pipeThrough(new TransformStream({transform(event,c){c.enqueue(JSON.stringify(event)+'\\n');}})),{headers:{'content-type':'application/x-ndjson'}});})]});`,
	);
	const portProbe = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch: () => new Response(),
	});
	const port = portProbe.port;
	portProbe.stop(true);
	const log = await import("node:fs").then((fs) =>
		fs.openSync(join(directory, "server.log"), "w"),
	);
	const child = spawn(
		process.env.S2C_TEST_NODE ??
			"/opt/data/cache/scratch/node24-verify/node24/bin/node",
		[
			join(root, "apps/agent/node_modules/eve/bin/eve.js"),
			"dev",
			"--no-ui",
			"--host",
			"127.0.0.1",
			"--port",
			String(port),
		],
		{
			cwd: directory,
			env: {
				...process.env,
				NODE_ENV: "production",
				DATABASE_URL: testDatabaseUrl,
				AGENT_BRIDGE_SECRET: "synthetic-research-bridge",
				CRM_SECRETS_KEY: "cd".repeat(32),
				CRM_INFERENCE_MODE: options.inferenceMode ?? "DISABLED",
			},
			stdio: ["ignore", log, log],
			detached: true,
		},
	);
	const origin = `http://127.0.0.1:${port}`;
	const transport = fixtureFetch;
	try {
		let ready = false;
		const startupDeadline = Date.now() + 60000;
		while (Date.now() < startupDeadline) {
			if (child.exitCode !== null)
				throw new Error(await readFile(join(directory, "server.log"), "utf8"));
			try {
				if (
					(
						await transport(`${origin}/eve/v1/info`, {
							signal: AbortSignal.timeout(1000),
						})
					).ok
				) {
					ready = true;
					break;
				}
			} catch {}
			await Bun.sleep(100);
		}
		if (!ready)
			throw new Error(
				`Research fixture startup failed: ${await readFile(join(directory, "server.log"), "utf8")}`,
			);
	} catch (error) {
		rpc.stop(true);
		if (child.pid && child.exitCode === null)
			process.kill(-child.pid, "SIGKILL");
		throw error;
	}
	let closed = false;
	return {
		origin,
		directory,
		async receipts() {
			return (await readFile(join(directory, "receipts.jsonl"), "utf8"))
				.trim()
				.split("\n")
				.map((line) => receipt.parse(JSON.parse(line)));
		},
		async run(companyId: string, userId: string) {
			const response = await transport(`${origin}/fixture/start`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ companyId, userId }),
				signal: AbortSignal.timeout(45000),
			});
			if (!response.body) throw new Error("Missing fixture stream");
			const reader = response.body.getReader();
			let text = "";
			const timer = setTimeout(() => reader.cancel(), 10000);
			try {
				while (true) {
					const part = await reader.read();
					if (part.done) break;
					text += new TextDecoder().decode(part.value);
				}
			} finally {
				clearTimeout(timer);
				await reader.cancel();
			}
			const events = text
				.trim()
				.split("\n")
				.filter(Boolean)
				.map((line) =>
					receipt.pick({ type: true, data: true }).parse(JSON.parse(line)),
				);
			const outputs = events
				.filter((event) => event.type === "action.result")
				.map((event) => event.data.result.output);
			return { outputs, events };
		},
		async cancel(sessionId: string) {
			const response = await transport(`${origin}/fixture/cancel`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ sessionId }),
			});
			return response.json();
		},
		async close() {
			if (closed) return;
			closed = true;
			rpc.stop(true);
			if (child.pid && child.exitCode === null && child.signalCode === null) {
				const exited = new Promise((resolve) => child.once("exit", resolve));
				process.kill(-child.pid, "SIGKILL");
				await exited;
			}
			await import("node:fs").then((fs) => fs.closeSync(log));
		},
	};
}
