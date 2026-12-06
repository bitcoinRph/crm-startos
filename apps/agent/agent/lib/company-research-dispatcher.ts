import type {
	LanguageModelV4,
	LanguageModelV4GenerateResult,
	LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import type { DynamicResolveContext } from "eve";
import { companyResearchCompanyId } from "./company-research-authority";
import { companyResearchState } from "./company-research-state";
import { unavailableModel } from "./inference/local";

export function isCompanyResearchSession(
	ctx: Pick<DynamicResolveContext, "session">,
): boolean {
	return [ctx.session.auth.current, ctx.session.auth.initiator].some(
		(principal) =>
			principal?.authenticator === "crm-company-research" ||
			principal?.attributes.purpose === "company-research",
	);
}

export function companyResearchDispatcher(
	ctx: Pick<DynamicResolveContext, "session">,
): LanguageModelV4 {
	const companyId = companyResearchCompanyId(ctx);
	if (!companyId) return unavailableModel();
	const state = companyResearchState.get();
	const result = (): LanguageModelV4GenerateResult => ({
		content: state.result
			? [{ type: "text", text: JSON.stringify(state.result) }]
			: [
					{
						type: "tool-call",
						toolCallId: `research-${state.operation ? "execute" : "reserve"}`,
						toolName: "research_company",
						input: JSON.stringify({ companyId }),
					},
				],
		finishReason: {
			unified: state.result ? "stop" : "tool-calls",
			raw: undefined,
		},
		usage: {
			inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
			outputTokens: { total: 0, text: 0, reasoning: 0 },
		},
		warnings: [],
	});
	return {
		specificationVersion: "v4",
		provider: "crm.in-process",
		modelId: "company-research-deterministic-router",
		supportedUrls: {},
		doGenerate: async () => result(),
		doStream: async () => ({
			stream: new ReadableStream<LanguageModelV4StreamPart>({
				start(controller) {
					const generated = result();
					controller.enqueue({ type: "stream-start", warnings: [] });
					for (const content of generated.content) {
						if (content.type === "tool-call") controller.enqueue(content);
						if (content.type === "text") {
							controller.enqueue({ type: "text-start", id: "result" });
							controller.enqueue({
								type: "text-delta",
								id: "result",
								delta: content.text,
							});
							controller.enqueue({ type: "text-end", id: "result" });
						}
					}
					controller.enqueue({
						type: "finish",
						finishReason: generated.finishReason,
						usage: generated.usage,
					});
					controller.close();
				},
			}),
		}),
	};
}
