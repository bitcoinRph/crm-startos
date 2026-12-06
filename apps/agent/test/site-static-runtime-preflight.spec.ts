import { expect, it } from "bun:test";
import assert from "node:assert/strict";
import {
	accessSync,
	constants,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
	assertStaticRuntimeNetwork,
	assertStaticRuntimeNode,
} from "./site-static-runtime-preflight";

type Network = Parameters<typeof assertStaticRuntimeNetwork>[0];
const zero = "0".repeat(32);
const reject = `${zero} 00 ${zero} 00 ${zero} ffffffff 00000001 00000000 00200200 lo`;
const local = `${zero.slice(1)}1 80 ${zero} 00 ${zero} 00000000 00000000 00000000 80200001 lo`;
function fixture(): Network {
	const address = (ip: string) => ({
		address: ip,
		netmask: "255.255.255.255",
		family: "IPv4" as const,
		mac: "00:00:00:00:00:00",
		internal: false,
		cidr: `${ip}/32`,
	});
	return {
		platform: "linux",
		namespace: "net:[1234]",
		devices: "Inter-| Receive | Transmit\n face | bytes packets\n lo: 0 0\n",
		ipv4Routes: "Iface\tDestination\tGateway\tFlags\n",
		ipv6Routes: `${reject}\n${local}\n${reject}\n`,
		addresses: {
			lo: [address("127.0.0.1")],
			"lo:0": [address("93.184.216.34")],
			"lo:1": [address("1.1.1.1")],
		},
	};
}

it("accepts only local fixture pins with kernel unreachable IPv6 sentinels", () => {
	expect(() => assertStaticRuntimeNetwork(fixture())).not.toThrow();
});
it("accepts the Node-style address list without alias labels", () => {
	const network = fixture();
	network.addresses = {
		lo: Object.values(network.addresses).flatMap((a) => a ?? []),
	};
	expect(() => assertStaticRuntimeNetwork(network)).not.toThrow();
});

it.each([
	[
		"non-Linux",
		(n: Network) => {
			n.platform = "darwin";
		},
	],
	[
		"unreadable namespace",
		(n: Network) => {
			n.namespace = "";
		},
	],
	[
		"external device",
		(n: Network) => {
			n.devices += "eth0: 0 0\n";
		},
	],
	[
		"external address interface",
		(n: Network) => {
			n.addresses.eth0 = [];
		},
	],
	[
		"no address evidence",
		(n: Network) => {
			n.addresses = {};
		},
	],
	[
		"IPv4 default",
		(n: Network) => {
			n.ipv4Routes += "lo 00000000 00000000 0001\n";
		},
	],
	[
		"IPv4 non-default",
		(n: Network) => {
			n.ipv4Routes += "lo 0100000A 00000000 0001\n";
		},
	],
	[
		"missing IPv4 table",
		(n: Network) => {
			n.ipv4Routes = "";
		},
	],
	[
		"forwarding IPv6 default",
		(n: Network) => {
			n.ipv6Routes = reject.replace("00200200", "00000001");
		},
	],
	[
		"external IPv6 route",
		(n: Network) => {
			n.ipv6Routes = local.replace(
				`${zero.slice(1)}1`,
				`2001${"0".repeat(28)}`,
			);
		},
	],
	[
		"IPv6 external interface",
		(n: Network) => {
			n.ipv6Routes = reject.replace("lo", "eth0");
		},
	],
	[
		"IPv6 gateway",
		(n: Network) => {
			n.ipv6Routes = `${zero} 00 ${zero} 00 ${zero.slice(1)}1 ffffffff 0 0 00200200 lo`;
		},
	],
	[
		"missing IPv6 table",
		(n: Network) => {
			n.ipv6Routes = "";
		},
	],
	[
		"both aliases missing",
		(n: Network) => {
			delete n.addresses["lo:0"];
			delete n.addresses["lo:1"];
		},
	],
	[
		"first alias missing",
		(n: Network) => {
			delete n.addresses["lo:0"];
		},
	],
	[
		"second alias missing",
		(n: Network) => {
			delete n.addresses["lo:1"];
		},
	],
	[
		"non-host alias mask",
		(n: Network) => {
			const pin = n.addresses["lo:0"]?.[0];
			assert(pin);
			pin.netmask = "255.255.255.0";
		},
	],
	[
		"wrong alias family",
		(n: Network) => {
			const pin = n.addresses["lo:0"]?.[0];
			assert(pin);
			pin.family = "IPv6";
		},
	],
] as const)("rejects unsafe native fixture evidence: %s", (_label, mutate) => {
	const network = fixture();
	mutate(network);
	expect(() => assertStaticRuntimeNetwork(network)).toThrow(
		"[static-runtime preflight]",
	);
});

it.each([
	["missing", undefined],
	["empty", ""],
	["relative", "relative/node"],
] as const)(
	"rejects a non-absolute test executable path: %s",
	(_label, node) => {
		expect(() => assertStaticRuntimeNode(node)).toThrow(
			"[static-runtime preflight] explicit absolute S2C_TEST_NODE required",
		);
	},
);

it("rejects a missing absolute test executable before hashing", () => {
	const directory = mkdtempSync(join(tmpdir(), "static-node-pin-"));
	try {
		assert.throws(() => assertStaticRuntimeNode(join(directory, "missing")), {
			code: "ENOENT",
		});
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

it.skipIf(process.platform === "win32")(
	"rejects a non-executable file before hashing",
	() => {
		const directory = mkdtempSync(join(tmpdir(), "static-node-pin-"));
		try {
			const node = join(directory, "node");
			writeFileSync(node, "not executable", { mode: 0o600 });
			assert.throws(() => assertStaticRuntimeNode(node), { code: "EACCES" });
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	},
);

it.each([
	["direct", false],
	["symlink", true],
] as const)(
	"rejects executable bytes with the wrong Node24 digest: %s",
	(_label, link) => {
		const directory = mkdtempSync(join(tmpdir(), "static-node-pin-"));
		try {
			const executable = join(directory, "node");
			writeFileSync(executable, `#!/bin/sh\nexit 97\n${"#".repeat(70_000)}\n`, {
				mode: 0o700,
			});
			const node = link ? join(directory, "node-link") : executable;
			if (link) symlinkSync(executable, node);
			expect(realpathSync(node)).toBe(realpathSync(executable));
			expect(() => accessSync(node, constants.X_OK)).not.toThrow();
			assert.throws(() => assertStaticRuntimeNode(node), {
				message: /^\[static-runtime preflight\] exact Node24 binary required/,
			});
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	},
);

it.each([
	"site-static-retry-runtime.spec.ts",
	"site-robots-runtime.spec.ts",
	"site-static-worker.spec.ts",
	"site-static-reader.spec.ts",
])("native entry %s refuses before any server, child, or request", (file) => {
	const child = Bun.spawnSync(
		[
			process.execPath,
			"test",
			"--preload",
			join(import.meta.dir, "site-static-runtime-deny-fixture.ts"),
			join(import.meta.dir, file),
		],
		{
			cwd: resolve(import.meta.dir, ".."),
			env: {
				TMPDIR: tmpdir(),
				CRM_TELEMETRY_DISABLED: "1",
				S2C_REAL_RUNTIME: "1",
				// Bun is deliberately NOT the exact Node24 executable. Even an
				// otherwise valid namespace must refuse before executing it.
				S2C_TEST_NODE: process.execPath,
			},
			stdout: "pipe",
			stderr: "pipe",
			timeout: 10_000,
		},
	);
	const output =
		Buffer.from(child.stdout).toString() + Buffer.from(child.stderr).toString();
	expect(output, `missing fail-closed native preflight: ${file}`).toContain(
		"[static-runtime preflight]",
	);
	expect(output).not.toContain("STATIC_RUNTIME_FORBIDDEN_SIDE_EFFECT");
	expect(child.exitCode).not.toBe(0);
});
