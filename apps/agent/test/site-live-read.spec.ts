import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	mock,
	spyOn,
} from "bun:test";
import { readFileSync } from "node:fs";

import { z } from "zod";
import { siteBrandSource } from "../agent/lib/site-brand-source";
import { SITE_LIVE_READ } from "../agent/lib/site-config";
import {
	type SiteLiveReadConditions,
	siteLiveReadMissingConditions,
	siteReaderAccess,
} from "../agent/lib/site-live-read";
import { SITE_TARGET } from "../agent/lib/site-target-config";

const futureConditions = {
	provider: "SITE",
	readerKind: "crawl4ai",
	entry: {
		kind: "crawl4ai",
		recordId: "signed-record-fixture",
		version: "0.9.4",
		evidenceFingerprint: "a".repeat(64),
	},
	ownerApproval: "signed-record-fixture",
	targetGuard: "passed",
	healthVersion: "0.9.4",
} satisfies SiteLiveReadConditions;

async function expectDefaultRefusal(
	conditions: SiteLiveReadConditions,
	reason: string,
) {
	expect(siteLiveReadMissingConditions(conditions)).toEqual([reason]);
	process.env.NODE_ENV = "production";
	const health = mock(async () => ({ version: "0.9.4" }));
	const read = mock(async () => ({
		outcome: "refused" as const,
		reason: "fixture",
	}));
	const access = siteReaderAccess({
		id: conditions.readerKind ?? "crawl4ai",
		health,
		read,
	});
	expect(await access.read(new URL("https://interlock.test/"))).toEqual({
		outcome: "refused",
		reason: "Live site reads are not approved.",
	});
	expect(health).not.toHaveBeenCalled();
	expect(read).not.toHaveBeenCalled();
}

describe("future live-read policy diagnostics, not authorization", () => {
	it.each([undefined, "", " "])(
		"requires the source browser version: %s",
		async (version) => {
			await expectDefaultRefusal(
				{ ...futureConditions, entry: { ...futureConditions.entry, version } },
				"browser_version_missing",
			);
		},
	);
	it.each([undefined, "", "not-a-fingerprint", "a".repeat(63), "A".repeat(64)])(
		"requires the source browser evidence fingerprint: %s",
		async (evidenceFingerprint) => {
			await expectDefaultRefusal(
				{
					...futureConditions,
					entry: { ...futureConditions.entry, evidenceFingerprint },
				},
				"browser_evidence_fingerprint_missing_or_invalid",
			);
		},
	);
	it.each([undefined, ""])(
		"requires a browser health version: %s",
		async (healthVersion) => {
			await expectDefaultRefusal(
				{ ...futureConditions, healthVersion },
				"browser_health_version_missing",
			);
		},
	);
	it.each(["0.9.5", " 0.9.4", "0.9.4 ", " "])(
		"refuses browser version drift: %s",
		async (healthVersion) => {
			await expectDefaultRefusal(
				{ ...futureConditions, healthVersion },
				"browser_version_drift",
			);
		},
	);
	it.each(["", " "])(
		"requires a nonblank owner approval: %s",
		async (ownerApproval) => {
			await expectDefaultRefusal(
				{ ...futureConditions, ownerApproval },
				"owner_approval_missing",
			);
		},
	);
	it.each([
		"another-record",
		" signed-record-fixture",
		"signed-record-fixture ",
	])(
		"requires exact owner approval record equality: %s",
		async (ownerApproval) => {
			await expectDefaultRefusal(
				{ ...futureConditions, ownerApproval },
				"owner_approval_record_mismatch",
			);
		},
	);
	it("requires a passing target guard self-check", async () => {
		await expectDefaultRefusal(
			{ ...futureConditions, targetGuard: "failed" },
			"target_guard_self_check_failed",
		);
	});
	it.each([undefined, "CONTEXT_DEV", "site", " SITE"])(
		"requires provider SITE: %s",
		async (provider) => {
			await expectDefaultRefusal(
				{ ...futureConditions, provider },
				"provider_not_site",
			);
		},
	);
	it("requires a configured reader", async () => {
		await expectDefaultRefusal(
			{ ...futureConditions, readerKind: undefined },
			"reader_missing",
		);
	});
	it.each(["fake", "other", "CRAWL4AI"])(
		"requires a supported live reader kind: %s",
		async (readerKind) => {
			await expectDefaultRefusal(
				{ ...futureConditions, readerKind },
				"reader_kind_unsupported",
			);
		},
	);
	it("requires the source entry to match the reader kind", async () => {
		await expectDefaultRefusal(
			{
				...futureConditions,
				entry: { ...futureConditions.entry, kind: "static" },
			},
			"approved_reader_kind_mismatch",
		);
	});
	it.each(["", " "])(
		"requires a source decision record: %s",
		async (recordId) => {
			await expectDefaultRefusal(
				{ ...futureConditions, entry: { ...futureConditions.entry, recordId } },
				"approved_record_missing",
			);
		},
	);
});

const envKeys = [
	"NODE_ENV",
	"CRM_BRAND_PROVIDER",
	"CRM_SITE_LIVE_APPROVAL",
] as const;
const saved = new Map<string, string | undefined>();

beforeEach(() => {
	for (const key of envKeys) saved.set(key, process.env[key]);
	process.env.CRM_BRAND_PROVIDER = "SITE";
});

afterEach(() => {
	for (const key of envKeys) {
		const value = saved.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
});

describe("site live-read defaults", () => {
	it("keeps per-URL admission unwired despite a matching source approval: https://acme.com/", async () => {
		process.env.NODE_ENV = "production";
		process.env.CRM_SITE_LIVE_APPROVAL = "signed-record-fixture";
		const read = mock(async () => ({
			outcome: "refused" as const,
			reason: "fixture",
		}));
		const health = mock(async () => ({ version: "0.9.4" }));
		const originalFind = Array.prototype.find;
		const approval = spyOn(Array.prototype, "find").mockImplementation(
			new Proxy(originalFind, {
				apply(target, receiver, args) {
					if (receiver === SITE_LIVE_READ.approvedReaders)
						return { kind: "static", recordId: "signed-record-fixture" };
					return Reflect.apply(target, receiver, args);
				},
			}),
		);
		try {
			const access = siteReaderAccess({ id: "static", read, health });
			await access.read(new URL("https://acme.com/"));
			expect(read).not.toHaveBeenCalled();
			expect(await access.ready()).toEqual({
				ok: false,
				reason: "Live site reads are not approved.",
				missing: ["reader_kind_unsupported", "target_admission_not_wired"],
			});
			expect(health).not.toHaveBeenCalled();
		} finally {
			approval.mockRestore();
		}
		expect(SITE_LIVE_READ.approvedReaders).toEqual([]);
		expect(Object.isFrozen(SITE_LIVE_READ.approvedReaders)).toBe(true);
	});
	it("passes approval through Turbo without using it as a cache key", () => {
		const turbo = z
			.object({
				globalPassThroughEnv: z.array(z.string()),
				globalEnv: z.array(z.string()),
			})
			.loose()
			.parse(
				JSON.parse(
					readFileSync(new URL("../../../turbo.json", import.meta.url), "utf8"),
				),
			);
		expect(turbo.globalPassThroughEnv).toContain("CRM_SITE_LIVE_APPROVAL");
		expect(turbo.globalEnv).not.toContain("CRM_SITE_LIVE_APPROVAL");
	});
	it("keeps synthetic policy facts separate from the empty shipped authority", async () => {
		expect(siteLiveReadMissingConditions(futureConditions)).toEqual([]);
		expect(SITE_LIVE_READ.approvedReaders).toEqual([]);
		expect(Object.isFrozen(SITE_LIVE_READ.approvedReaders)).toBe(true);
		const read = mock(async () => ({
			outcome: "refused" as const,
			reason: "fixture",
		}));
		const access = siteReaderAccess({ id: "crawl4ai", read });
		expect(await access.ready()).toMatchObject({ ok: false });
		expect(await access.read(new URL("https://interlock.test/"))).toMatchObject(
			{ outcome: "refused" },
		);
		expect(read).not.toHaveBeenCalled();
	});
	it("diagnoses a missing source entry independently", async () => {
		await expectDefaultRefusal(
			{ ...futureConditions, entry: undefined },
			"approved_reader_entry_missing",
		);
	});
	it("diagnoses an unset owner approval independently", async () => {
		await expectDefaultRefusal(
			{ ...futureConditions, ownerApproval: undefined },
			"owner_approval_missing",
		);
	});
	it("diagnoses an unavailable target guard independently", async () => {
		await expectDefaultRefusal(
			{ ...futureConditions, targetGuard: "unavailable" },
			"target_guard_unavailable",
		);
	});
	it("requires no browser metadata for a static policy entry, without authorizing a reader", async () => {
		expect(
			siteLiveReadMissingConditions({
				...futureConditions,
				readerKind: "static",
				entry: { kind: "static", recordId: "signed-record-fixture" },
				healthVersion: undefined,
			}),
		).toEqual([]);
		const read = mock(async () => ({
			outcome: "refused" as const,
			reason: "fixture",
		}));
		const access = siteReaderAccess({ id: "static", read });
		expect(await access.read(new URL("https://interlock.test/"))).toMatchObject(
			{ outcome: "refused" },
		);
		expect(read).not.toHaveBeenCalled();
	});
	it("refuses an absent reader without throwing", async () => {
		const access = siteReaderAccess(undefined);
		expect(await access.ready()).toMatchObject({
			ok: false,
			missing: expect.arrayContaining(["reader_missing"]),
		});
		expect(await access.read(new URL("https://interlock.test/"))).toEqual({
			outcome: "refused",
			reason: "Live site reads are not approved.",
		});
	});
	it("rechecks test-only access before each read", async () => {
		const read = mock(async () => ({
			outcome: "refused" as const,
			reason: "fixture",
		}));
		const access = siteReaderAccess({ id: "fake", read });
		expect(await access.ready()).toEqual({ ok: true });
		process.env.NODE_ENV = "production";
		expect(await access.read(new URL("https://interlock.test/"))).toEqual({
			outcome: "refused",
			reason: "Live site reads are not approved.",
		});
		expect(read).not.toHaveBeenCalled();
	});
	it("rechecks the real offline guard without calling health or a live reader", async () => {
		delete process.env.CRM_SITE_LIVE_APPROVAL;
		const health = mock(async () => ({ version: "0.9.4" }));
		const read = mock(async () => ({
			outcome: "refused" as const,
			reason: "fixture",
		}));
		const access = siteReaderAccess({ id: "crawl4ai", health, read });
		const options = SITE_TARGET.publicSuffix;
		try {
			Object.defineProperty(SITE_TARGET, "publicSuffix", {
				value: { allowPrivateDomains: false },
			});
			expect(await access.ready()).toMatchObject({
				ok: false,
				missing: expect.arrayContaining(["target_guard_self_check_failed"]),
			});
			expect(await access.read(new URL("https://acme.com/"))).toEqual({
				outcome: "refused",
				reason: "Live site reads are not approved.",
			});
		} finally {
			Object.defineProperty(SITE_TARGET, "publicSuffix", { value: options });
		}
		expect(await access.ready()).toEqual({
			ok: false,
			reason: "Live site reads are not approved.",
			missing: [
				"reader_kind_unsupported",
				"approved_reader_entry_missing",
				"owner_approval_missing",
				"target_admission_not_wired",
			],
		});
		expect(health).not.toHaveBeenCalled();
		expect(read).not.toHaveBeenCalled();
		expect(SITE_LIVE_READ.approvedReaders).toEqual([]);
	});

	it.each([undefined, "owner-record-do-not-log"])(
		"reports the empty source list with a passing offline guard and approval %s",
		async (approval) => {
			const previous = process.env.CRM_SITE_LIVE_APPROVAL;
			if (approval === undefined) delete process.env.CRM_SITE_LIVE_APPROVAL;
			else process.env.CRM_SITE_LIVE_APPROVAL = approval;
			const read = mock(async () => ({
				outcome: "refused" as const,
				reason: "fixture",
			}));
			const health = mock(async () => ({ version: "0.9.4" }));
			try {
				const reader = { id: "crawl4ai", read, health };
				const source = siteBrandSource(reader);
				const expected = {
					ok: false as const,
					reason: "Live site reads are not approved.",
					missing: [
						"reader_kind_unsupported",
						"approved_reader_entry_missing",
						...(approval === undefined ? ["owner_approval_missing"] : []),
						"target_admission_not_wired",
					],
				};
				expect(await source.ready()).toEqual(expected);
				expect(
					await source.lookup({ domain: "interlock.test", fresh: true }),
				).toEqual({
					outcome: "skipped",
					reason: "Live site reads are not approved.",
				});
				expect(health).not.toHaveBeenCalled();
				expect(read).not.toHaveBeenCalled();
			} finally {
				if (previous === undefined) delete process.env.CRM_SITE_LIVE_APPROVAL;
				else process.env.CRM_SITE_LIVE_APPROVAL = previous;
			}
		},
	);
});

describe("site reader test boundary", () => {
	it("does not enable an injected fake outside the test runner with NODE_ENV=test", () => {
		const script = `
			const { siteBrandSource } = await import(${JSON.stringify(new URL("../agent/lib/site-brand-source.ts", import.meta.url).pathname)});
			let calls = 0;
			const source = siteBrandSource({ id: "fake", read: async () => {
				calls++;
				return { outcome: "refused", reason: "fixture" };
			} });
			const ready = await source.ready();
			await source.lookup({ domain: "interlock.test", fresh: true });
			console.log(JSON.stringify({ calls, ready }));
		`;
		const child = Bun.spawnSync(
			[process.execPath, "--no-env-file", "--eval", script],
			{
				env: { ...process.env, NODE_ENV: "test" },
			},
		);
		expect(child.exitCode).toBe(0);
		expect(JSON.parse(child.stdout.toString())).toEqual({
			calls: 0,
			ready: { ok: false, reason: "Live site reads are not approved." },
		});
	});
	it("refuses an injected fake in production before any reader call", async () => {
		process.env.NODE_ENV = "production";
		const read = mock(async () => ({
			outcome: "refused" as const,
			reason: "fixture",
		}));
		const source = siteBrandSource({ id: "fake", read });
		const ready = await source.ready();
		const result = await source.lookup({
			domain: "interlock.test",
			fresh: true,
		});
		expect(read).not.toHaveBeenCalled();
		expect(ready).toMatchObject({ ok: false });
		expect(result).toEqual({
			outcome: "skipped",
			reason: "Live site reads are not approved.",
		});
	});
});
