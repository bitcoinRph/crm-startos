import { z } from "zod";

export const researchHttpEvent = z.discriminatedUnion("event", [
	z.object({ event: z.literal("ready"), value: z.url() }),
	z.object({ event: z.literal("request-closed"), value: z.boolean() }),
	z.object({ event: z.literal("bridge-closed"), value: z.boolean() }),
	z.object({ event: z.literal("bridge-signal-aborted"), value: z.null() }),
	z.object({
		event: z.literal("bridge-entered"),
		value: z.object({
			body: z.object({ companyId: z.string(), userId: z.string() }),
			authorized: z.boolean(),
		}),
	}),
]);

export type ResearchHttpEvent = z.infer<typeof researchHttpEvent>;
