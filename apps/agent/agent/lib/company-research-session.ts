import { companyResearchResult } from "@crm/validation/company-research";
import type { SendFn } from "eve/channels";
import { companyResearchActivity } from "./company-research-attempt";
import { COMPANY_RESEARCH } from "./company-research-config";

export async function runCompanyResearchSession(
	companyId: string,
	userId: string,
	send: SendFn | undefined,
	caller: AbortSignal,
) {
	const refused = {
		written: false as const,
		reason:
			"Company research did not complete. Check the timeline before retrying.",
	};
	if (!send)
		return {
			written: false as const,
			reason: "Research requires managed session budget authority.",
		};
	const auth = {
		authenticator: "crm-company-research",
		principalId: userId,
		principalType: "user",
		attributes: { purpose: "company-research", companyId },
	};
	const signal = AbortSignal.any([
		caller,
		AbortSignal.timeout(COMPANY_RESEARCH.timeoutMs),
	]);
	signal.throwIfAborted();
	const session = await send(
		"Run the fixed owner company research operation.",
		{
			auth,
			initiatorAuth: auth,
			continuationToken: `company-research:${crypto.randomUUID()}`,
			mode: "task",
		},
	);
	let cancellation: ReturnType<typeof session.cancel> | undefined;
	const cancel = () => {
		cancellation ??= session.cancel();
		return cancellation.catch(() => {});
	};
	let terminal = false;
	let reader:
		| ReadableStreamDefaultReader<
				Awaited<
					ReturnType<typeof session.getEventStream>
				> extends ReadableStream<infer Event>
					? Event
					: never
		  >
		| undefined;
	const abort = () => {
		void cancel();
		void reader?.cancel().catch(() => {});
	};
	signal.addEventListener("abort", abort, { once: true });
	try {
		if (signal.aborted) {
			abort();
			return refused;
		}
		reader = (await session.getEventStream()).getReader();
		let result: ReturnType<typeof companyResearchResult.parse> | null = null;
		let completed = false;
		while (!signal.aborted) {
			const next = await reader.read();
			if (next.done) break;
			const event = next.value;
			if (
				event.type === "action.result" &&
				event.data.status === "completed" &&
				event.data.result.kind === "tool-result" &&
				event.data.result.toolName === "research_company"
			) {
				const parsed = companyResearchResult.safeParse(
					event.data.result.output,
				);
				if (parsed.success) result = parsed.data;
			}
			if (event.type === "session.completed") {
				completed = true;
				terminal = true;
				break;
			}
			if (event.type === "session.failed") {
				terminal = true;
				break;
			}
			if (event.type === "turn.failed" || event.type === "turn.cancelled")
				break;
		}
		if (!completed || signal.aborted || !result) return refused;
		if (!result.written) return result;
		const activity = await companyResearchActivity(companyId, session.id);
		return activity?.activityId === result.activityId ? activity : refused;
	} catch {
		return refused;
	} finally {
		if (!terminal) await cancel();
		signal.removeEventListener("abort", abort);
		await reader?.cancel().catch(() => {});
	}
}
