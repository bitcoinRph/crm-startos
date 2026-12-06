import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
	accessSync,
	closeSync,
	constants,
	openSync,
	readFileSync,
	readlinkSync,
	readSync,
	realpathSync,
} from "node:fs";
import { networkInterfaces } from "node:os";
import { isAbsolute } from "node:path";

const prefix = "[static-runtime preflight]";
const fixturePins = ["93.184.216.34", "1.1.1.1"];
// Linux x64 Node 24.21.0 executable from the retained S2d/S2e receipts.
// Hash the executable without launching it: refusal must precede ANY child.
const nodeSha256 =
	"7fde7b8afa198da66257f42ee2001d874c7355631e6d1579a5fb5ef1f246df4c";

type SandboxNetwork = {
	platform: string;
	namespace: string;
	devices: string;
	ipv4Routes: string;
	ipv6Routes: string;
	addresses: ReturnType<typeof networkInterfaces>;
};

export function assertStaticRuntimeNetwork(network: SandboxNetwork) {
	assert.equal(network.platform, "linux", `${prefix} Linux is required`);
	assert.match(
		network.namespace,
		/^net:\[\d+\]$/,
		`${prefix} netns unavailable`,
	);
	const devices = network.devices
		.trim()
		.split("\n")
		.slice(2)
		.map((line) => line.split(":")[0]?.trim());
	assert.deepEqual(devices, ["lo"], `${prefix} only loopback is permitted`);
	assert(
		Object.keys(network.addresses).length > 0 &&
			Object.keys(network.addresses).every((name) =>
				/^lo(?::\d+)?$/.test(name),
			),
		`${prefix} only loopback addresses are permitted`,
	);
	const routes = network.ipv4Routes.trim().split("\n");
	assert.equal(routes.length, 1, `${prefix} IPv4 routes are forbidden`);
	assert.match(routes[0] ?? "", /^Iface\s+Destination\s+Gateway\s/, prefix);
	for (const line of network.ipv6Routes.trim().split("\n")) {
		const fields = line.trim().split(/\s+/);
		const zero = "0".repeat(32);
		// Linux exposes an unreachable ::/0 sentinel even with no routes.
		// It is NOT a forwarding default. Permit only that exact reject row
		// or the kernel's local ::1/128 route, never an external/default route.
		const reject =
			fields[0] === zero &&
			fields[1] === "00" &&
			fields[5] === "ffffffff" &&
			fields[8] === "00200200";
		const loopback =
			fields[0] === `${"0".repeat(31)}1` &&
			fields[1] === "80" &&
			fields[8] === "80200001";
		assert(
			fields.length === 10 &&
				fields[2] === zero &&
				fields[3] === "00" &&
				fields[4] === zero &&
				fields[9] === "lo" &&
				(reject || loopback),
			`${prefix} IPv6 external/default routes are forbidden`,
		);
	}
	assert(
		fixturePins.every((pin) =>
			Object.values(network.addresses)
				.flat()
				.some(
					(address) =>
						address?.family === "IPv4" &&
						address.address === pin &&
						address.netmask === "255.255.255.255",
				),
		),
		`${prefix} fixture pins must be /32 loopback aliases`,
	);
}

export function assertStaticRuntimeSandbox(): string {
	assert.equal(
		process.env.S2C_REAL_RUNTIME,
		"1",
		`${prefix} opt-in is required`,
	);
	assert.equal(process.platform, "linux", `${prefix} Linux is required`);
	let network: SandboxNetwork;
	try {
		network = {
			platform: process.platform,
			namespace: readlinkSync("/proc/self/ns/net"),
			devices: readFileSync("/proc/net/dev", "utf8"),
			ipv4Routes: readFileSync("/proc/net/route", "utf8"),
			ipv6Routes: readFileSync("/proc/net/ipv6_route", "utf8"),
			addresses: networkInterfaces(),
		};
	} catch (error) {
		throw new Error(`${prefix} kernel network evidence unavailable`, {
			cause: error,
		});
	}
	assertStaticRuntimeNetwork(network);
	assert.equal(process.arch, "x64", `${prefix} pinned Node is Linux x64 only`);
	return assertStaticRuntimeNode(process.env.S2C_TEST_NODE);
}

export function assertStaticRuntimeNode(node: string | undefined): string {
	assert(
		node && isAbsolute(node),
		`${prefix} explicit absolute S2C_TEST_NODE required`,
	);
	const executable = realpathSync(node);
	accessSync(executable, constants.X_OK);
	const fd = openSync(executable, "r");
	const hash = createHash("sha256");
	try {
		const buffer = Buffer.alloc(64 * 1024);
		let length = readSync(fd, buffer);
		while (length > 0) {
			hash.update(buffer.subarray(0, length));
			length = readSync(fd, buffer);
		}
	} finally {
		closeSync(fd);
	}
	assert.equal(
		hash.digest("hex"),
		nodeSha256,
		`${prefix} exact Node24 binary required`,
	);
	return executable;
}
