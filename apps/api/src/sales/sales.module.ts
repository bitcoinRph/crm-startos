import { Module } from "@nestjs/common";
import { AgentModule } from "../agent/agent.module";
import { TrpcModule } from "../trpc/trpc.module";
import { SalesRouter } from "./sales.router";
import { SalesService } from "./sales.service";
@Module({
	imports: [AgentModule, TrpcModule],
	providers: [SalesService, SalesRouter],
	exports: [SalesService],
})
export class SalesModule {}
