import { db } from "@crm/db";
import { COMPANY_RESEARCH } from "./company-research-config";

export async function companyResearchActivity(
	companyId: string,
	sessionId: string,
) {
	const activity = await db.activity.findFirst({
		where: {
			companyId,
			type: "ENRICHMENT",
			meta: { path: ["operationKey"], equals: sessionId },
		},
		select: { id: true },
	});
	return activity ? { written: true as const, activityId: activity.id } : null;
}

export async function claimCompanyResearchAttempt(
	sessionId: string,
	reservedAt: number,
): Promise<boolean> {
	try {
		await db.trackingCounter.create({
			data: {
				key: `research:attempt:${sessionId}`,
				value: 1,
				expiresAt: new Date(
					reservedAt +
						COMPANY_RESEARCH.timeoutMs +
						COMPANY_RESEARCH.attemptRetentionMs,
				),
			},
		});
		return true;
	} catch {
		return false;
	}
}
