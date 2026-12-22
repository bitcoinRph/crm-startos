const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const IDEMPOTENCY_TTL_HOURS = 24;

export const MCP = {
	idempotency: {
		keyMaxLength: 200,
		ttlHours: IDEMPOTENCY_TTL_HOURS,
		ttlMs: IDEMPOTENCY_TTL_HOURS * HOUR_MS,
		claimLeaseMs: 2 * MINUTE_MS,
		waitMs: 10 * SECOND_MS,
		pollMs: 100,
	},
} as const;
