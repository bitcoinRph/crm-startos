import { expect, it } from "bun:test";
import { KEY_PERMISSIONS } from "../src/api-keys/api-key-profiles";
import { authorizeApiKeyProcedure } from "../src/trpc/api-key-access";

it("denies company Research to every API key profile", () => {
	for (const permissions of [null, ...Object.values(KEY_PERMISSIONS)]) {
		expect(
			authorizeApiKeyProcedure(
				{ id: "key", referenceId: "owner", permissions },
				"companies.research",
				"mutation",
			),
		).toBe("deny");
	}
});
