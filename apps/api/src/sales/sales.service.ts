import { randomUUID } from "node:crypto";
import type { Db } from "@crm/db";
import { SalesStoreError, storeSalesProposal } from "@crm/db/sales";
import {
	salesApproveInput,
	salesRejectInput,
	salesRequestInput,
	salesSubmitInput,
	validateSalesOperations,
} from "@crm/validation/sales";
import { Injectable } from "@nestjs/common";
import { TRPCError } from "@trpc/server";
import { AgentTriggerService } from "../agent/agent-trigger.service";
import { InjectDatabase } from "../database/database.constants";
import { readSnapshot } from "../database/read-snapshot";
import { SALES } from "./sales-config";

export type SalesActor =
	| { userId: string; kind: "session"; sessionId: string }
	| { userId: string; kind: "apiKey"; keyId: string; scopes: string[] };
export const SALES_SCOPES = {
	read: "sales:read",
	write: "sales:proposal:write",
	approve: "sales:proposal:approve",
} as const;
export function requireSalesScope(actor: SalesActor, scope: string) {
	if (scope === SALES_SCOPES.approve && actor.kind !== "session")
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "Human session required.",
		});
	if (actor.kind === "apiKey" && !actor.scopes.includes(scope))
		throw new TRPCError({
			code: "FORBIDDEN",
			message: `Missing scope: ${scope}`,
		});
}

@Injectable()
export class SalesService {
	constructor(
		@InjectDatabase() private readonly db: Db,
		private readonly agent: AgentTriggerService,
	) {}

	async createRequest<T>(actor: SalesActor, raw: T) {
		requireSalesScope(actor, SALES_SCOPES.write);
		requireSalesScope(actor, SALES_SCOPES.read);
		const input = salesRequestInput.parse(raw);
		const contact = await this.db.contact.findFirst({
			where: { id: input.candidateIds[0], archivedAt: null },
			select: {
				id: true,
				firstName: true,
				lastName: true,
				email: true,
				title: true,
				updatedAt: true,
			},
		});
		if (!contact)
			throw new TRPCError({ code: "NOT_FOUND", message: "Contact not found." });
		if (contact.updatedAt.toISOString() !== input.expectedUpdatedAt)
			throw new TRPCError({
				code: "CONFLICT",
				message: "Contact revision changed.",
			});
		const request = await this.db.salesRequest.create({
			data: {
				id: randomUUID(),
				idempotencyKey: randomUUID(),
				source: input.source,
				contactId: contact.id,
				contactSnapshot: {
					...contact,
					updatedAt: contact.updatedAt.toISOString(),
				},
				expectedUpdatedAt: contact.updatedAt,
				profileId: input.profileId,
				profileRevision: input.profileRevision,
				requestedById: actor.userId,
				requestedByKeyId: actor.kind === "apiKey" ? actor.keyId : null,
				status: "PENDING",
			},
			include: { proposal: true },
		});
		this.agent.salesRequestQueued();
		return request;
	}

	async getRequest(actor: SalesActor, requestId: string) {
		requireSalesScope(actor, SALES_SCOPES.read);
		const request = await this.db.salesRequest.findUnique({
			where: { id: requestId },
			include: { proposal: true },
		});
		if (!request) throw new TRPCError({ code: "NOT_FOUND" });
		return request;
	}

	async failRequest(actor: SalesActor, requestId: string) {
		requireSalesScope(actor, SALES_SCOPES.write);
		requireSalesScope(actor, SALES_SCOPES.read);
		await this.db.salesRequest.updateMany({
			where: { id: requestId, status: "PENDING" },
			data: {
				status: "FAILED",
				error:
					"Extraction failed or needs clarification. No CRM records changed.",
			},
		});
		return this.getRequest(actor, requestId);
	}

	async pendingRequests(actor: SalesActor) {
		requireSalesScope(actor, SALES_SCOPES.read);
		return this.db.salesRequest.findMany({
			where: { status: "PENDING" },
			orderBy: { createdAt: "asc" },
			take: SALES.pending.limit,
		});
	}

	async reviewQueue(actor: SalesActor, limit: number) {
		requireSalesScope(actor, SALES_SCOPES.read);
		return readSnapshot(this.db, async (tx) => {
			const rows = await tx.salesRequest.findMany({
				where: { status: { in: ["PROPOSED", "PENDING"] } },
				orderBy: [{ status: "desc" }, { createdAt: "asc" }],
				take: limit,
				include: { proposal: true },
			});
			const pending = await tx.salesRequest.count({
				where: { status: "PENDING" },
			});
			const proposed = await tx.salesRequest.count({
				where: { status: "PROPOSED" },
			});
			return { rows, counts: { pending, proposed } };
		});
	}

	async storeProposal<T>(actor: SalesActor, raw: T) {
		requireSalesScope(actor, SALES_SCOPES.write);
		requireSalesScope(actor, SALES_SCOPES.read);
		const input = salesSubmitInput.parse(raw);
		try {
			return await storeSalesProposal(
				this.db,
				{
					requestId: input.requestId,
					operations: input.operations,
					producedBy: input.producedBy,
					proposedById: actor.userId,
					proposedByKeyId: actor.kind === "apiKey" ? actor.keyId : null,
				},
				validateSalesOperations,
			);
		} catch (error) {
			if (error instanceof SalesStoreError)
				throw new TRPCError({
					code: error.code,
					message: error.message,
				});
			throw error;
		}
	}

	async approveProposal<T>(actor: SalesActor, raw: T) {
		requireSalesScope(actor, SALES_SCOPES.approve);
		if (actor.kind !== "session") throw new TRPCError({ code: "FORBIDDEN" });
		const input = salesApproveInput.parse(raw);
		return this.db.$transaction(async (tx) => {
			const session = await tx.session.findFirst({
				where: {
					id: actor.sessionId,
					userId: actor.userId,
					expiresAt: { gt: new Date() },
				},
			});
			if (!session)
				throw new TRPCError({
					code: "UNAUTHORIZED",
					message: "Active human session required.",
				});
			await tx.$queryRaw`SELECT id FROM "salesProposal" WHERE id = ${input.proposalId}::uuid FOR UPDATE`;
			const proposal = await tx.salesProposal.findUnique({
				where: { id: input.proposalId },
				include: { request: true },
			});
			if (!proposal) throw new TRPCError({ code: "NOT_FOUND" });
			if (proposal.idempotencyKey !== input.idempotencyKey)
				throw new TRPCError({
					code: "CONFLICT",
					message: "Approval key mismatch.",
				});
			if (proposal.approvedAt) return proposal;
			if (proposal.rejectedAt)
				throw new TRPCError({
					code: "CONFLICT",
					message: "This proposal was rejected.",
				});
			const request = proposal.request;
			await tx.$queryRaw`SELECT id FROM "contact" WHERE id = ${request.contactId} FOR UPDATE`;
			const contact = await tx.contact.findFirst({
				where: { id: request.contactId, archivedAt: null },
			});
			if (
				!contact ||
				contact.updatedAt.getTime() !== request.expectedUpdatedAt.getTime()
			)
				throw new TRPCError({
					code: "CONFLICT",
					message: "Contact revision changed.",
				});
			const operations = validateSalesOperations(
				request.source,
				request.contactId,
				proposal.operations,
			);
			const now = new Date(
				Math.max(Date.now(), contact.updatedAt.getTime() + 1),
			);
			const appliedActivityIds: string[] = [];
			for (const operation of operations) {
				if (operation.type === "contact_fact") {
					await tx.contact.update({
						where: { id: contact.id },
						data: { title: operation.value, updatedAt: now },
					});
				} else {
					const activity = await tx.activity.create({
						data: {
							id: randomUUID(),
							type: operation.type === "create_note" ? "NOTE" : "TASK",
							subject:
								operation.type === "create_task" ? operation.value : null,
							body: operation.value,
							contactId: contact.id,
							companyId: contact.companyId,
							createdById: actor.userId,
							occurredAt: operation.type === "create_note" ? now : null,
							meta: {
								salesProposalId: proposal.id,
								salesRequestId: request.id,
								evidence: operation.evidence,
							},
						},
					});
					appliedActivityIds.push(activity.id);
				}
			}
			await tx.contact.update({
				where: { id: contact.id },
				data: {
					updatedAt: now,
					lastActivityAt: appliedActivityIds.length
						? now
						: contact.lastActivityAt,
				},
			});
			if (contact.companyId && appliedActivityIds.length)
				await tx.company.updateMany({
					where: {
						id: contact.companyId,
						OR: [{ lastActivityAt: null }, { lastActivityAt: { lt: now } }],
					},
					data: { lastActivityAt: now },
				});
			await tx.salesRequest.update({
				where: { id: request.id },
				data: { status: "APPROVED" },
			});
			return tx.salesProposal.update({
				where: { id: proposal.id },
				data: {
					approvedAt: now,
					approvedById: actor.userId,
					approvedSessionId: actor.sessionId,
					appliedActivityIds,
				},
			});
		});
	}

	async rejectProposal<T>(actor: SalesActor, raw: T) {
		requireSalesScope(actor, SALES_SCOPES.approve);
		if (actor.kind !== "session") throw new TRPCError({ code: "FORBIDDEN" });
		const input = salesRejectInput.parse(raw);
		return this.db.$transaction(async (tx) => {
			const session = await tx.session.findFirst({
				where: {
					id: actor.sessionId,
					userId: actor.userId,
					expiresAt: { gt: new Date() },
				},
			});
			if (!session)
				throw new TRPCError({
					code: "UNAUTHORIZED",
					message: "Active human session required.",
				});
			await tx.$queryRaw`SELECT id FROM "salesProposal" WHERE id = ${input.proposalId}::uuid FOR UPDATE`;
			const proposal = await tx.salesProposal.findUnique({
				where: { id: input.proposalId },
			});
			if (!proposal) throw new TRPCError({ code: "NOT_FOUND" });
			if (proposal.idempotencyKey !== input.idempotencyKey)
				throw new TRPCError({
					code: "CONFLICT",
					message: "Approval key mismatch.",
				});
			if (proposal.rejectedAt) {
				if (proposal.rejectionReason === input.reason) return proposal;
				throw new TRPCError({
					code: "CONFLICT",
					message: "This proposal was already rejected with another reason.",
				});
			}
			if (proposal.approvedAt)
				throw new TRPCError({
					code: "CONFLICT",
					message: "This proposal was already approved.",
				});
			await tx.salesRequest.update({
				where: { id: proposal.requestId },
				data: { status: "REJECTED" },
			});
			return tx.salesProposal.update({
				where: { id: proposal.id },
				data: {
					rejectedAt: new Date(),
					rejectedById: actor.userId,
					rejectedSessionId: actor.sessionId,
					rejectionReason: input.reason,
				},
			});
		});
	}
}
