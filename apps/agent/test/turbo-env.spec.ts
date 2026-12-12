import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { z } from "zod";

const turbo = z
	.object({ globalPassThroughEnv: z.array(z.string()) })
	.loose()
	.parse(
		JSON.parse(
			readFileSync(new URL("../../../turbo.json", import.meta.url), "utf8"),
		),
	);

test("turbo passes the inference variables through its strict environment", () => {
	for (const key of [
		"CRM_INFERENCE_MODE",
		"CRM_LOCAL_INFERENCE_ALLOWED_HOSTS",
		"CRM_LOCAL_INFERENCE_JSON",
		"CRM_SECRETS_KEY",
	])
		expect(turbo.globalPassThroughEnv).toContain(key);
});

test("turbo passes the brand provider through its strict environment", () => {
	expect(turbo.globalPassThroughEnv).toContain("CRM_BRAND_PROVIDER");
});
