import { Module } from "@nestjs/common";
import { McpIdempotencyService } from "./mcp-idempotency.service";

@Module({
	providers: [McpIdempotencyService],
	exports: [McpIdempotencyService],
})
export class McpModule {}
