import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Db } from "@crm/db";
import { Injectable, Logger } from "@nestjs/common";
import { z } from "zod";
import { InjectDatabase } from "../database/database.constants";
import { MCP } from "./mcp-config";

const jsonValue = z.json();

type JsonValue = z.infer<typeof jsonValue>;

export const idempotencyKeyInput = z
	.string()
	.trim()
	.min(1)
	.max(MCP.idempotency.keyMaxLength);

export type IdempotentCall = {
	caller: string;
	key: string;
	tool: string;
	args: Readonly<Record<string, JsonValue>>;
};

export type IdempotencyClaim =
	| { kind: "claimed"; id: string }
	| { kind: "replay"; result: string }
	| { kind: "mismatch" }
	| { kind: "pending" };

const jsonObject = z.record(z.string(), jsonValue);

function canonical(value: JsonValue): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	const object = jsonObject.safeParse(value);
	if (!object.success) return JSON.stringify(value);
	const entries = Object.entries(object.data).sort(([a], [b]) =>
		a < b ? -1 : a > b ? 1 : 0,
	);
	return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonical(inner)}`).join(",")}}`;
}

export function argumentsHash(args: IdempotentCall["args"]): string {
	return createHash("sha256").update(canonical(args)).digest("hex");
}

@Injectable()
export class McpIdempotencyService {
	private readonly logger = new Logger(McpIdempotencyService.name);

	constructor(@InjectDatabase() private readonly db: Db) {}

	async claim(call: IdempotentCall): Promise<IdempotencyClaim> {
		const { caller, key, tool } = call;
		const argsHash = argumentsHash(call.args);
		const deadline = Date.now() + MCP.idempotency.waitMs;

		for (;;) {
			const now = new Date();
			const id = randomUUID();
			const { count } = await this.db.mcpIdempotencyKey.createMany({
				data: {
					id,
					caller,
					key,
					tool,
					argsHash,
					createdAt: now,
					expiresAt: new Date(now.getTime() + MCP.idempotency.ttlMs),
				},
				skipDuplicates: true,
			});
			if (count === 1) return { kind: "claimed", id };

			const existing = await this.db.mcpIdempotencyKey.findUnique({
				where: { caller_key: { caller, key } },
			});
			if (!existing) continue;

			const abandoned =
				existing.result === null &&
				existing.createdAt.getTime() <=
					now.getTime() - MCP.idempotency.claimLeaseMs;
			if (existing.expiresAt <= now || abandoned) {
				await this.db.mcpIdempotencyKey.deleteMany({
					where: { id: existing.id, createdAt: existing.createdAt },
				});
				continue;
			}

			if (existing.tool !== tool || existing.argsHash !== argsHash)
				return { kind: "mismatch" };
			if (existing.result !== null)
				return { kind: "replay", result: existing.result };
			if (Date.now() >= deadline) return { kind: "pending" };
			await sleep(MCP.idempotency.pollMs);
		}
	}

	async complete(id: string, result: string): Promise<void> {
		const { count } = await this.db.mcpIdempotencyKey.updateMany({
			where: { id, result: null },
			data: { result },
		});
		if (count === 0)
			this.logger.warn({
				message: "MCP idempotency claim was gone before its result was stored",
				claimId: id,
			});
	}

	async release(id: string): Promise<void> {
		await this.db.mcpIdempotencyKey.deleteMany({
			where: { id, result: null },
		});
	}

	async purgeExpired(now: Date): Promise<number> {
		const { count } = await this.db.mcpIdempotencyKey.deleteMany({
			where: { expiresAt: { lte: now } },
		});
		return count;
	}
}
