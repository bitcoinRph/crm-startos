import { z } from "zod";

export const companyResearchRequest = z.strictObject({
	companyId: z.string().min(1).max(200),
	userId: z.string().min(1).max(200),
});

export const companyResearchResult = z.discriminatedUnion("written", [
	z.strictObject({
		written: z.literal(true),
		activityId: z.string().min(1).max(256),
	}),
	z.strictObject({
		written: z.literal(false),
		reason: z.string().min(1).max(1000),
	}),
]);
