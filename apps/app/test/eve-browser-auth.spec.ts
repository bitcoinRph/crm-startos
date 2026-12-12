import { afterEach, expect, it, mock } from "bun:test";

let incoming = new Headers();
const resolved: Headers[] = [];
const mint = mock(async () => "synthetic-human-token");
const upstream = mock(
	async (_input: Parameters<typeof fetch>[0], _init?: RequestInit) =>
		new Response("ok"),
);
const browser = {
	user: { id: "owner", email: "owner@example.test", name: "Owner" },
};
mock.module("@crm/auth", () => ({
	needsMailboxGrant: () => false,
	auth: {
		api: {
			getSession: async ({ headers }: { headers: Headers }) => {
				resolved.push(new Headers(headers));
				if (headers.has("x-api-key") || headers.has("authorization"))
					return browser;
				return headers.get("cookie") === "crm.session_token=valid-browser"
					? browser
					: null;
			},
		},
	},
}));
mock.module("@crm/db", () => ({ db: {} }));
mock.module("next/headers", () => ({ headers: async () => incoming }));
mock.module("next/server", () => ({ connection: async () => {} }));
mock.module("@/lib/agent-bridge", () => ({
	AGENT_URL: "http://127.0.0.1:2000",
	bridgeConfigured: () => true,
	mintBridgeToken: mint,
}));
const { POST } = await import("../app/eve/v1/[...path]/route");
const originalFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = originalFetch;
	mint.mockClear();
	upstream.mockClear();
	resolved.length = 0;
});

it.each(["x-api-key", "authorization"])(
	"does not mint human authority from %s plus a dummy cookie",
	async (header) => {
		incoming = new Headers({
			cookie: "crm.session_token=dummy",
			[header]: "crm_synthetic",
		});
		globalThis.fetch = Object.assign(upstream, {
			preconnect: originalFetch.preconnect,
		});
		const response = await POST(
			new Request("http://app/eve/v1/session", {
				method: "POST",
				headers: incoming,
			}),
		);
		expect(response.status).toBe(401);
		expect(mint).not.toHaveBeenCalled();
		expect(upstream).not.toHaveBeenCalled();
		expect(resolved[0]?.get("x-api-key")).toBeNull();
		expect(resolved[0]?.get("authorization")).toBeNull();
	},
);

it("preserves a real browser cookie session while excluding credential headers upstream", async () => {
	incoming = new Headers({
		cookie: "crm.session_token=valid-browser",
		"x-api-key": "crm_synthetic",
	});
	globalThis.fetch = Object.assign(upstream, {
		preconnect: originalFetch.preconnect,
	});
	expect(
		(
			await POST(
				new Request("http://app/eve/v1/session", {
					method: "POST",
					headers: incoming,
				}),
			)
		).status,
	).toBe(200);
	expect(mint).toHaveBeenCalledTimes(1);
	const headers = new Headers(upstream.mock.calls[0]?.[1]?.headers);
	expect(headers.get("x-api-key")).toBeNull();
	expect(headers.get("cookie")).toBeNull();
	expect(headers.get("authorization")).toBe("Bearer synthetic-human-token");
});
