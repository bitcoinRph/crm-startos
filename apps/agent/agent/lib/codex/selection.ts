import type { LanguageModelV4 } from "@ai-sdk/provider";
import { db } from "@crm/db";
import { z } from "zod";
import { APP_AUTH } from "../app-auth";
import { type CodexKind, createCodexModel } from "./model";
import type { CodexFetch } from "./oauth";

export type CodexBinding = {
	userId: string;
	modelId: string;
	kind: CodexKind;
	contextWindowTokens: number;
};

type Principal = {
	readonly principalId: string;
	readonly principalType: string;
	readonly authenticator?: string;
	readonly attributes?: Readonly<Record<string, string | readonly string[]>>;
} | null;

type AuthContext = {
	readonly session: {
		readonly auth: {
			readonly current: Principal;
			readonly initiator: Principal;
		};
	};
};

export function humanCaller(
	ctx: AuthContext,
	which: "current" | "initiator",
): string | null {
	const principal = ctx.session.auth[which];
	return principal?.principalType === "user" ? principal.principalId : null;
}

const requesterText = z.string().trim().min(1).nullable().catch(null);

function isAppRuntime(principal: Principal): boolean {
	return (
		principal?.authenticator === APP_AUTH.authenticator &&
		principal.principalType === APP_AUTH.principalType &&
		principal.principalId === APP_AUTH.principalId
	);
}

export function taskRequester(ctx: AuthContext): string | null {
	const { initiator, current } = ctx.session.auth;
	if (!isAppRuntime(initiator)) return null;
	if (current && !isAppRuntime(current)) return null;
	return requesterText.parse(initiator?.attributes?.requestedBy);
}

export function codexOwner(ctx: AuthContext): string | null {
	return (
		humanCaller(ctx, "initiator") ??
		humanCaller(ctx, "current") ??
		taskRequester(ctx)
	);
}

export function codexCaller(ctx: AuthContext): string | null {
	return humanCaller(ctx, "current") ?? taskRequester(ctx);
}

export async function codexBindingFor(
	userId: string,
): Promise<CodexBinding | null> {
	const row = await db.codexConnection.findUnique({
		where: { userId },
		select: {
			status: true,
			kind: true,
			modelId: true,
			modelContextWindowTokens: true,
		},
	});
	if (row?.status !== "ACTIVE" || !row.modelId || !row.modelContextWindowTokens)
		return null;
	return {
		userId,
		modelId: row.modelId,
		kind: row.kind,
		contextWindowTokens: row.modelContextWindowTokens,
	};
}

export function codexSelection(
	binding: CodexBinding,
	callerId: string | null,
	refused: () => { model: LanguageModelV4; modelContextWindowTokens: number },
	transport: CodexFetch = fetch,
) {
	if (callerId !== binding.userId) return refused();
	return {
		model: createCodexModel(
			binding.userId,
			binding.modelId,
			binding.kind,
			transport,
		),
		modelContextWindowTokens: binding.contextWindowTokens,
	};
}
