import type { ToolContext } from "eve/tools";
import { z } from "zod";

const companyIdentifier = z.string().min(1).nullable().catch(null);

export function companyResearchCompanyId(ctx: {
	readonly session: Pick<ToolContext["session"], "auth">;
}): string | null {
	return companyIdentifier.parse(
		ctx.session.auth.current?.attributes.companyId,
	);
}

export function companyResearchOwner(
	ctx: { readonly session: Pick<ToolContext["session"], "auth" | "parent"> },
	companyId: string,
): string | null {
	const session = ctx?.session;
	if (!session || session.parent !== undefined) return null;
	const { current, initiator } = session.auth;
	if (!current || !initiator || current.principalId !== initiator.principalId)
		return null;
	for (const principal of [current, initiator]) {
		if (
			principal.principalType !== "user" ||
			!principal.principalId ||
			principal.authenticator !== "crm-company-research" ||
			principal.attributes.purpose !== "company-research" ||
			principal.attributes.companyId !== companyId ||
			Object.keys(principal.attributes).some(
				(key) => key !== "purpose" && key !== "companyId",
			)
		)
			return null;
	}
	return current.principalId;
}
