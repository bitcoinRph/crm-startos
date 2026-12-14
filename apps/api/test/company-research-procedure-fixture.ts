import "reflect-metadata";
import { db } from "@crm/db";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { callProcedure } from "@trpc/server/unstable-core-do-not-import";
import { AppRouterHost, TRPCModule } from "nestjs-trpc";
import { ActivitiesRouter } from "../src/activities/activities.router";
import { ActivitiesService } from "../src/activities/activities.service";
import { AgentAccessService } from "../src/agent/agent-access.service";
import { AgentTriggerService } from "../src/agent/agent-trigger.service";
import { ApiKeyAuditService } from "../src/api-keys/api-key-audit.service";
import { CompaniesRouter } from "../src/companies/companies.router";
import { CompaniesService } from "../src/companies/companies.service";
import { AuthMiddleware } from "../src/trpc/middlewares/auth.middleware";
import { DomainErrorMiddleware } from "../src/trpc/middlewares/domain-error.middleware";
import { SessionOnlyMiddleware } from "../src/trpc/middlewares/session-only.middleware";

type ResearchProcedureInput = { id: string } | { companyId: string };

export async function researchProcedureFixture() {
	const trigger = new AgentTriggerService(db);
	const companies = new CompaniesService(
		db,
		trigger,
		undefined as never,
		undefined as never,
		undefined as never,
		undefined as never,
		undefined as never,
	);
	const activities = new ActivitiesService(db, undefined as never);
	class FixtureModule {}
	Module({
		imports: [
			TRPCModule.forRoot({ globalMiddlewares: [DomainErrorMiddleware] }),
		],
		providers: [
			{
				provide: CompaniesRouter,
				useValue: new CompaniesRouter(companies, new AgentAccessService(db)),
			},
			{ provide: ActivitiesRouter, useValue: new ActivitiesRouter(activities) },
			{
				provide: AuthMiddleware,
				useValue: new AuthMiddleware({
					record() {},
				} as unknown as ApiKeyAuditService),
			},
			SessionOnlyMiddleware,
			DomainErrorMiddleware,
			{ provide: ApiKeyAuditService, useValue: { record() {} } },
			{ provide: CompaniesService, useValue: companies },
			{ provide: ActivitiesService, useValue: activities },
			{ provide: AgentAccessService, useValue: new AgentAccessService(db) },
		],
	})(FixtureModule);
	const app = await NestFactory.create(FixtureModule, { logger: false });
	await app.init();
	const { appRouter } = app.get(AppRouterHost);
	return {
		async call(
			userId: string | null,
			path: string,
			input: ResearchProcedureInput,
			headers: Record<string, string> = {},
		) {
			return callProcedure({
				router: appRouter,
				ctx: {
					req: { headers },
					session: userId ? { user: { id: userId } } : null,
				},
				path,
				type: path === "activities.timeline" ? "query" : "mutation",
				getRawInput: async () => input,
				signal: undefined,
				batchIndex: 0,
			});
		},
		close: () => app.close(),
	};
}
