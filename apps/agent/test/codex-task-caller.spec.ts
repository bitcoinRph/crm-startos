import { describe, expect, it } from "bun:test";
import { APP_AUTH } from "../agent/lib/app-auth";
import {
	codexCaller,
	codexOwner,
	taskRequester,
} from "../agent/lib/codex/selection";

const user = (attributes: Record<string, string>) => ({
	authenticator: "bearer",
	principalId: "user_1",
	principalType: "user",
	attributes,
});

const app = (attributes: Record<string, string>) => ({
	...APP_AUTH,
	attributes,
});

const ctx = (
	initiator: ReturnType<typeof app> | ReturnType<typeof user> | null,
	current = initiator,
) => ({ session: { auth: { initiator, current } } });

describe("taskRequester", () => {
	it("returns the user a dispatched task names", () => {
		expect(taskRequester(ctx(app({ requestedBy: "user_2" })))).toBe("user_2");
	});

	it("ignores a requestedBy that a user principal carries", () => {
		expect(taskRequester(ctx(user({ requestedBy: "user_2" })))).toBeNull();
	});

	it("ignores a task session that a user now drives", () => {
		const initiator = app({ requestedBy: "user_2" });
		expect(taskRequester(ctx(initiator, user({})))).toBeNull();
	});

	it("returns nothing when the task names nobody", () => {
		expect(taskRequester(ctx(app({})))).toBeNull();
	});

	it("refuses a runtime principal that is not the app", () => {
		const forged = { ...app({ requestedBy: "user_2" }), principalId: "other" };
		expect(taskRequester(ctx(forged))).toBeNull();
	});
});

describe("codexOwner and codexCaller", () => {
	it("bind a dispatched task to the requester", () => {
		const task = ctx(app({ requestedBy: "user_2" }));
		expect(codexOwner(task)).toBe("user_2");
		expect(codexCaller(task)).toBe("user_2");
	});

	it("never bind another user's Codex for a forged user principal", () => {
		const forged = ctx(user({ requestedBy: "user_2" }));
		expect(codexOwner(forged)).toBe("user_1");
		expect(codexCaller(forged)).toBe("user_1");
	});

	it("keep a user session on its own user", () => {
		const own = ctx(user({}));
		expect(codexOwner(own)).toBe("user_1");
		expect(codexCaller(own)).toBe("user_1");
	});
});
