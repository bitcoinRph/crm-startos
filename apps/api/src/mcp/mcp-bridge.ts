import { finished } from "node:stream/promises";
import { API_KEY_HEADER, API_KEY_PREFIX } from "@crm/auth";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
	type CallToolRequest,
	CallToolRequestSchema,
	type CallToolResult,
	ListToolsRequestSchema,
	type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { Logger } from "@nestjs/common";
import { type AnyRouter, TRPCError } from "@trpc/server";
import {
	callProcedure,
	getProcedureAtPath,
	getTRPCErrorFromUnknown,
	type ProcedureType,
} from "@trpc/server/unstable-core-do-not-import";
import type { Request, Response } from "express";
import { z } from "zod";
import { SALES_MCP_SCOPES, salesKeyAllows } from "../sales/sales.auth";
import {
	authorizeApiKeyProcedure,
	type VerifiedApiKey,
} from "../trpc/api-key-access";
import type { BaseTrpcContext } from "../trpc/context.types";
import { verifiedApiKey } from "../trpc/middlewares/auth.middleware";
import { createBaseTrpcContext } from "../trpc/trpc.context";
import { MCP } from "./mcp-config";
import {
	idempotencyKeyInput,
	type McpIdempotencyService,
} from "./mcp-idempotency.service";
import { MCP_TOOLS } from "./mcp-tools";

export const MCP_PATH = "/api/mcp";

const SERVER_INFO = { name: "crm", version: "1.0" };

const BEARER = /^Bearer\s+(.+)$/i;

const toolInputSchema = z.looseObject({ type: z.literal("object") });

type SchemaNode = {
	properties?: Record<string, SchemaNode>;
	additionalProperties?: z.infer<typeof z.json>;
};

const schemaNode: z.ZodType<SchemaNode> = z.lazy(() =>
	z.looseObject({
		properties: z.record(z.string(), schemaNode).optional(),
		additionalProperties: z.json().optional(),
	}),
);

const toolArguments = z.record(z.string(), z.json());

const IDEMPOTENCY_KEY = "idempotencyKey";

const idempotencyKeyProperty = {
	type: "string",
	minLength: 1,
	maxLength: MCP.idempotency.keyMaxLength,
	description: `Optional. Send the same idempotencyKey with the same arguments when you retry this call, for example after a timeout. A repeat within ${MCP.idempotency.ttlHours} hours returns the first result and writes nothing. Reusing the key with other arguments fails.`,
} as const;

type ToolArguments = z.infer<typeof toolArguments>;

type BoundTool = {
	tool: Tool;
	path: string;
	type: ProcedureType;
	shape: SchemaNode;
	fixed: ToolArguments;
	defaults: ToolArguments;
	idempotent: boolean;
};

export type McpBridge = (req: Request, res: Response) => Promise<void>;

async function bindTools(router: AnyRouter): Promise<Map<string, BoundTool>> {
	const bound = new Map<string, BoundTool>();

	for (const spec of MCP_TOOLS) {
		const procedure = await getProcedureAtPath(router, spec.procedure);

		if (!procedure) {
			throw new Error(
				`MCP tool ${spec.name} points at ${spec.procedure}, which is not a procedure.`,
			);
		}

		const parser = procedure._def.inputs[0];
		const fixed = spec.fixed ?? {};
		const generated =
			parser instanceof z.ZodType
				? toolInputSchema.parse(
						z.toJSONSchema(parser, { io: "input", unrepresentable: "any" }),
					)
				: { type: "object" as const, properties: {} };
		const visible = hideFixed(generated, Object.keys(fixed));
		const inputSchema = spec.idempotent ? withIdempotencyKey(visible) : visible;

		bound.set(spec.name, {
			path: spec.procedure,
			type: procedure._def.type,
			shape: schemaNode.parse(inputSchema),
			fixed,
			defaults: spec.defaults ?? {},
			idempotent: spec.idempotent ?? false,
			tool: {
				name: spec.name,
				description: spec.description,
				inputSchema,
				annotations: { readOnlyHint: procedure._def.type === "query" },
			},
		});
	}

	return bound;
}

function hideFixed<TSchema extends z.infer<typeof toolInputSchema>>(
	schema: TSchema,
	keys: string[],
): TSchema {
	if (keys.length === 0) return schema;

	const properties = z
		.record(z.string(), z.json())
		.catch({})
		.parse(schema.properties);
	const required = z.array(z.string()).catch([]).parse(schema.required);

	return {
		...schema,
		properties: Object.fromEntries(
			Object.entries(properties).filter(([key]) => !keys.includes(key)),
		),
		required: required.filter((key) => !keys.includes(key)),
	};
}

function withIdempotencyKey<TSchema extends z.infer<typeof toolInputSchema>>(
	schema: TSchema,
): TSchema {
	const properties = z
		.record(z.string(), z.json())
		.catch({})
		.parse(schema.properties);

	return {
		...schema,
		properties: { ...properties, [IDEMPOTENCY_KEY]: idempotencyKeyProperty },
	};
}

function keyAllows(key: VerifiedApiKey, entry: BoundTool): boolean {
	const decision = authorizeApiKeyProcedure(key, entry.path, entry.type);
	if (decision !== "sales") return decision !== "deny";
	const scopes = SALES_MCP_SCOPES.get(entry.path);
	return (
		scopes?.every((scope) => salesKeyAllows(key.permissions, scope)) ?? false
	);
}

function unknownArguments(
	schema: SchemaNode,
	args: ToolArguments,
	scope: string,
): string[] {
	const allowed = schema.properties;
	if (!allowed || schema.additionalProperties === false) return [];

	const unknown = Object.keys(args)
		.filter((key) => !(key in allowed))
		.map((key) => `"${scope}${key}"`);
	const nested = Object.entries(args).flatMap(([key, value]) => {
		const child = allowed[key];
		const inner = toolArguments.safeParse(value);
		return child && inner.success
			? unknownArguments(child, inner.data, `${scope}${key}.`)
			: [];
	});

	return [...unknown, ...nested];
}

function failure(text: string): CallToolResult {
	return { isError: true, content: [{ type: "text", text }] };
}

type ToolRun = { ok: boolean; result: CallToolResult };

async function runProcedure(
	router: AnyRouter,
	ctx: BaseTrpcContext,
	target: BoundTool,
	name: string,
	args: ToolArguments,
	logger: Logger,
): Promise<ToolRun> {
	try {
		const result = await callProcedure({
			router,
			ctx,
			path: target.path,
			type: target.type,
			getRawInput: async () => ({
				...target.defaults,
				...args,
				...target.fixed,
			}),
			signal: undefined,
			batchIndex: 0,
		});

		return {
			ok: true,
			result: { content: [{ type: "text", text: JSON.stringify(result) }] },
		};
	} catch (error) {
		const trpcError = getTRPCErrorFromUnknown(error);

		if (trpcError.code === "INTERNAL_SERVER_ERROR") {
			logger.error({ message: "MCP tool failed", tool: name }, trpcError.stack);
			return {
				ok: false,
				result: failure(`${name} failed. The API log has the detail.`),
			};
		}

		return {
			ok: false,
			result: failure(`${trpcError.code}: ${trpcError.message}`),
		};
	}
}

type IdempotentToolCall = {
	router: AnyRouter;
	ctx: BaseTrpcContext;
	target: BoundTool;
	name: string;
	args: ToolArguments;
	idempotencyKey: string;
	idempotency: McpIdempotencyService;
	logger: Logger;
};

async function callIdempotent(
	call: IdempotentToolCall,
): Promise<CallToolResult> {
	const { router, ctx, target, name, args, idempotencyKey, idempotency } = call;
	const userId = ctx.session?.user.id;
	if (!userId) return failure("UNAUTHORIZED: Sign in or send an API key.");

	let caller: string;
	try {
		const key = await verifiedApiKey(ctx, userId);
		if (key && !keyAllows(key, target))
			return failure("FORBIDDEN: API key scope denied.");
		caller = key ? `apiKey:${key.id}` : `user:${userId}`;
	} catch (error) {
		const trpcError = getTRPCErrorFromUnknown(error);
		return failure(`${trpcError.code}: ${trpcError.message}`);
	}

	const claim = await idempotency.claim({
		caller,
		key: idempotencyKey,
		tool: name,
		args,
	});

	if (claim.kind === "replay")
		return { content: [{ type: "text", text: claim.result }] };
	if (claim.kind === "mismatch")
		return failure(
			`CONFLICT: idempotencyKey "${idempotencyKey}" was already used with other arguments or another tool. Send a new idempotencyKey for a different write.`,
		);
	if (claim.kind === "pending")
		return failure(
			`CONFLICT: A call with idempotencyKey "${idempotencyKey}" is still running. Retry with the same arguments to get its result.`,
		);

	try {
		const run = await runProcedure(
			router,
			ctx,
			target,
			name,
			args,
			call.logger,
		);
		const text = run.result.content[0];
		if (run.ok && text?.type === "text") {
			await idempotency.complete(claim.id, text.text);
		} else {
			await idempotency.release(claim.id);
		}
		return run.result;
	} catch (error) {
		await idempotency.release(claim.id);
		throw error;
	}
}

async function callTool(
	router: AnyRouter,
	ctx: BaseTrpcContext,
	bound: Map<string, BoundTool>,
	params: CallToolRequest["params"],
	idempotency: McpIdempotencyService,
	logger: Logger,
): Promise<CallToolResult> {
	const target = bound.get(params.name);

	if (!target) return failure(`Unknown tool: ${params.name}`);

	const args = toolArguments.safeParse(params.arguments ?? {});

	if (!args.success) return failure(`${params.name} needs a JSON object.`);

	const unknown = unknownArguments(target.shape, args.data, "");

	if (unknown.length > 0) {
		const allowed = Object.keys(target.shape.properties ?? {});
		return failure(
			`Unknown argument ${unknown.join(", ")} for ${params.name}. Allowed: ${allowed.join(", ") || "none"}.`,
		);
	}

	const { [IDEMPOTENCY_KEY]: rawKey, ...procedureArgs } = args.data;

	if (!target.idempotent || rawKey === undefined)
		return (
			await runProcedure(router, ctx, target, params.name, args.data, logger)
		).result;

	const idempotencyKey = idempotencyKeyInput.safeParse(rawKey);

	if (!idempotencyKey.success)
		return failure(
			`idempotencyKey for ${params.name} must be a string of 1 to ${MCP.idempotency.keyMaxLength} characters.`,
		);

	return callIdempotent({
		router,
		ctx,
		target,
		name: params.name,
		args: procedureArgs,
		idempotencyKey: idempotencyKey.data,
		idempotency,
		logger,
	});
}

function acceptBearerApiKey(req: Request): void {
	if (req.headers[API_KEY_HEADER]) return;

	const token = BEARER.exec(req.headers.authorization ?? "")?.[1]?.trim();

	if (token?.startsWith(API_KEY_PREFIX)) {
		req.headers[API_KEY_HEADER] = token;
	}
}

async function refuse(
	req: Request,
	res: Response,
	status: number,
	error: string,
): Promise<void> {
	try {
		const drained = finished(req, { cleanup: true });
		req.resume();
		await drained;
	} catch {
		res.destroy();
		return;
	}
	res.status(status).json({ error });
}

export function createMcpBridge(
	router: AnyRouter,
	idempotency: McpIdempotencyService,
): McpBridge {
	const logger = new Logger("McpBridge");
	const bound = bindTools(router);

	return async (req, res) => {
		if (req.method !== "POST") {
			res
				.status(405)
				.set("Allow", "POST")
				.json({
					jsonrpc: "2.0",
					error: { code: -32000, message: "Method not allowed." },
					id: null,
				});
			return;
		}

		acceptBearerApiKey(req);

		let ctx: BaseTrpcContext;
		try {
			ctx = await createBaseTrpcContext(req);
		} catch (error) {
			if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") {
				await refuse(req, res, 429, error.message);
				return;
			}
			throw error;
		}

		if (!ctx.session) {
			await refuse(
				req,
				res,
				401,
				`Send a CRM API key in the ${API_KEY_HEADER} header or as a Bearer token.`,
			);
			return;
		}

		const tools = await bound;
		const server = new Server(SERVER_INFO, { capabilities: { tools: {} } });

		const userId = ctx.session.user.id;
		server.setRequestHandler(ListToolsRequestSchema, async () => {
			const key = await verifiedApiKey(ctx, userId);
			const visible = [...tools.values()].filter(
				(entry) => !key || keyAllows(key, entry),
			);
			return { tools: visible.map((entry) => entry.tool) };
		});

		server.setRequestHandler(CallToolRequestSchema, (request) =>
			callTool(router, ctx, tools, request.params, idempotency, logger),
		);

		const transport = new StreamableHTTPServerTransport({
			sessionIdGenerator: undefined,
			enableJsonResponse: true,
		});

		res.on("close", () => {
			void transport.close();
			void server.close();
		});

		try {
			await server.connect(transport);
			await transport.handleRequest(req, res);
		} catch (error) {
			logger.error(
				{ message: "MCP request failed" },
				error instanceof Error ? error.stack : String(error),
			);

			if (!res.headersSent) {
				res.status(500).json({ error: "The MCP request failed." });
			}
		}
	};
}
