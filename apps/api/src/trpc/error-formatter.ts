import type { TRPCDefaultErrorShape, TRPCErrorFormatter } from "@trpc/server";
import { z } from "zod";

const issueShape = z
	.object({
		message: z.string().catch(""),
		path: z.array(z.unknown()).catch([]),
	})
	.catch({ message: "", path: [] });

type Issue = z.infer<typeof issueShape>;

const pathSegment = z.string().nullable().catch(null);

const failedParse = z
	.object({ issues: z.array(issueShape).min(1) })
	.nullable()
	.catch(null);

function issuesIn(cause: unknown): Issue[] | null {
	return failedParse.parse(cause)?.issues ?? null;
}

function sentence(issue: Issue): string | null {
	const message = issue.message.trim();
	if (message === "") return null;

	if (/[.!?]$/.test(message)) return message;

	const field = issue.path
		.flatMap((part) => {
			const segment = pathSegment.parse(part);
			return segment === null ? [] : [segment];
		})
		.at(-1);

	return field ? `${field}: ${message}` : message;
}

export function readableInputError(
	message: string,
	cause: unknown,
): string | null {
	const issues = issuesIn(cause);
	if (!issues) return null;

	const sentences = [...new Set(issues.map(sentence).filter(Boolean))];

	return sentences.length > 0 ? sentences.join(" ") : message;
}

export const formatTrpcError: TRPCErrorFormatter<
	object,
	TRPCDefaultErrorShape
> = ({ shape, error }) => {
	const readable = readableInputError(shape.message, error.cause);

	return readable ? { ...shape, message: readable } : shape;
};
