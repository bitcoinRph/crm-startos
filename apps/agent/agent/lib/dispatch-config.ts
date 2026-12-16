const MINUTE_MS = 60_000;

export const DISPATCH = {
	visible: {
		batch: 60,
		concurrency: 6,
		leaseMs: 6 * MINUTE_MS,
	},

	research: {
		batch: 12,
		leaseMs: 30 * MINUTE_MS,
		retry: { backoffMs: [MINUTE_MS, 5 * MINUTE_MS, 15 * MINUTE_MS] },
		link: { attempts: 3, retryMs: 250 },
		noModel: {
			automatic:
				"Automatic research is off on this server. Ask for research on the record to run it on your Codex connection.",
			noCodex: "Connect Codex in Settings to run research on request.",
		},
	},

	builder: {
		batch: 20,
		maxAttempts: 3,
		leaseMs: 5 * MINUTE_MS,
	},

	run: {
		batch: 20,
		maxPasses: 5,
		deliveryLeaseMs: 5 * MINUTE_MS,
		actionLeaseMs: 5 * MINUTE_MS,
		executionTimeoutMs: 20 * MINUTE_MS,
		noActionTriggerTypes: ["EVENT", "SCHEDULE", "WEBHOOK"],
	},

	task: {
		leaseMs: 10 * MINUTE_MS,
	},

	sales: {
		batch: 3,
		leaseMs: 5 * MINUTE_MS,
		maxErrorCharacters: 500,
	},

	reconcile: {
		scan: 200,
		retire: 100,
	},

	sweep: {
		timeoutMs: 4 * MINUTE_MS,
		staleQueueMs: 5 * MINUTE_MS,
		startTimeoutMs: MINUTE_MS,
		itemTimeoutMs: 2 * MINUTE_MS,
		maxAbandoned: 1,
		abandonGraceMs: 15 * MINUTE_MS,
	},
} as const;
