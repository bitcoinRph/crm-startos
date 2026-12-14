import "reflect-metadata";
import { createServer } from "node:http";
import { auth } from "@crm/auth";
import type { Db } from "@crm/db";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { Request, Response } from "express";
import { TRPCModule } from "nestjs-trpc";
import { z } from "zod";
import { AgentAccessService } from "../src/agent/agent-access.service";
import { AgentTriggerService } from "../src/agent/agent-trigger.service";
import { ApiKeyAuditService } from "../src/api-keys/api-key-audit.service";
import { CompaniesRouter } from "../src/companies/companies.router";
import { CompaniesService } from "../src/companies/companies.service";
import { AuthMiddleware } from "../src/trpc/middlewares/auth.middleware";
import { DomainErrorMiddleware } from "../src/trpc/middlewares/domain-error.middleware";
import { SessionOnlyMiddleware } from "../src/trpc/middlewares/session-only.middleware";
import { TrpcContext } from "../src/trpc/trpc.context";
import {
	type ResearchHttpEvent,
	researchHttpEvent,
} from "./company-research-http-contract";

const emit = (event: ResearchHttpEvent) => {
	process.stdout.write(`${JSON.stringify(researchHttpEvent.parse(event))}\n`);
};
let finishBridge = () => {};
const bridge = createServer(async (req, res) => {
	let body = "";
	for await (const chunk of req) body += chunk.toString();
	res.once("close", () =>
		emit({ event: "bridge-closed", value: !res.writableFinished }),
	);
	finishBridge = () => {
		res.setHeader("content-type", "application/json");
		res.end(JSON.stringify({ written: true, activityId: "brief" }));
	};
	emit({
		event: "bridge-entered",
		value: {
			body: JSON.parse(body),
			authorized: req.headers.authorization === "Bearer synthetic-bridge",
		},
	});
});
await new Promise<void>((resolve) => bridge.listen(0, "127.0.0.1", resolve));
const address = z
	.object({ port: z.number().int().positive() })
	.parse(bridge.address());
process.env.AGENT_URL = `http://127.0.0.1:${address.port}`;
process.env.AGENT_BRIDGE_SECRET = "synthetic-bridge";
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input, init) => {
	if (
		String(input) !== `${process.env.AGENT_URL}/internal/crm/company-research`
	)
		throw new Error(`UNEXPECTED_NETWORK:${String(input)}`);
	init?.signal?.addEventListener(
		"abort",
		() => emit({ event: "bridge-signal-aborted", value: null }),
		{
			once: true,
		},
	);
	return realFetch(input, init);
}) as typeof fetch;
const database = {
	company: {
		findUnique: async () => ({ id: "company", domain: "company.test" }),
	},
} as unknown as Db;
const trigger = new AgentTriggerService(database);
const companies = new CompaniesService(
	database,
	trigger,
	undefined as never,
	undefined as never,
	undefined as never,
	undefined as never,
	undefined as never,
);
auth.api.getSession = (async ({ headers }: { headers: Headers }) =>
	headers.has("cookie") ? { user: { id: "owner" } } : null) as never;
class FixtureModule {}
Module({
	imports: [
		TRPCModule.forRoot({
			context: TrpcContext,
			globalMiddlewares: [DomainErrorMiddleware],
		}),
	],
	providers: [
		TrpcContext,
		{
			provide: CompaniesRouter,
			useValue: new CompaniesRouter(companies, {
				assertMember: async () => "owner",
			} as unknown as AgentAccessService),
		},
		AuthMiddleware,
		SessionOnlyMiddleware,
		DomainErrorMiddleware,
		{ provide: ApiKeyAuditService, useValue: { record() {} } },
	],
})(FixtureModule);
const app = await NestFactory.create(FixtureModule, { logger: false });
app.use((req: Request, _res: Response, next: () => void) => {
	req.once("close", () =>
		emit({ event: "request-closed", value: req.complete }),
	);
	next();
});
await app.listen(0, "127.0.0.1");
emit({ event: "ready", value: await app.getUrl() });
process.stdin.on("data", (data) => {
	if (String(data).trim() === "finish") finishBridge();
});
process.stdin.on("end", async () => {
	finishBridge();
	await app.close();
	bridge.closeAllConnections();
	bridge.close(() => process.exit(0));
});
