import { defineTool } from "eve/tools";
import { z } from "zod";
import type { EvidenceKind } from "../lib/evidence";
import { WEIGHTS } from "../lib/evidence";
import { FACT_FIELDS, type FactField, recordFact } from "../lib/facts";
import { focusOn } from "../lib/focus";
import { withObservedEvidence } from "../lib/observed-evidence";
import { assertResearchPurpose } from "../lib/session-purpose";

export default defineTool({
	description:
		"Record one claim about a contact — title, employer, a profile URL, seniority — together with the evidence for it. The evidence decides whether it is written to the record or offered to a rep as a suggestion. Only the code can make a claim VERIFIED: it checks the claim against the profiles get_linkedin_profile and resolve_linkedin_profile matched this session, and against the contact's own emails and meetings. A kind you list yourself is a citation, not proof. Never invent evidence you did not observe.",
	inputSchema: z.object({
		contactId: z.string(),
		field: z
			.enum(FACT_FIELDS as [FactField, ...FactField[]])
			.describe("Which fact about them this is."),
		value: z
			.string()
			.describe("The claim itself, exactly as the source states it."),
		evidence: z
			.array(
				z.object({
					kind: z
						.enum(Object.keys(WEIGHTS) as [EvidenceKind, ...EvidenceKind[]])
						.describe(
							"What kind of thing you saw. Use `contradiction` when two sources disagree. Identity kinds you list are checked by the code; a kind it cannot confirm does not verify the claim.",
						),
					detail: z
						.string()
						.describe(
							"What it actually said, in one line a rep would understand.",
						),
					sourceUrl: z.string().optional(),
				}),
			)
			.min(1)
			.describe("Everything you observed. One entry per independent source."),
		method: z
			.string()
			.describe(
				'Where it came from: "linkedin.profile", "github.api", "crm.thread", "web".',
			),
		sourceUrl: z
			.string()
			.optional()
			.describe("The page a rep should open to check."),
	}),
	async execute(input, ctx) {
		assertResearchPurpose(ctx);
		focusOn({ contactId: input.contactId });

		const evidence = await withObservedEvidence({
			contactId: input.contactId,
			field: input.field,
			value: input.value,
			claimed: input.evidence,
		});

		const result = await recordFact({
			contactId: input.contactId,
			field: input.field,
			value: input.value,
			evidence,
			method: input.method,
			sourceUrl: input.sourceUrl,
		});

		return {
			stored: result.stored,
			applied: result.applied,
			band: result.band,
			score: Number(result.score.toFixed(2)),
			rationale: result.rationale,
			reason: result.reason || undefined,
		};
	},
});
