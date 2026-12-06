import { spyOn } from "bun:test";
import childProcess from "node:child_process";
import http from "node:http";
import https from "node:https";
import net from "node:net";

// A missing preflight must fail an assertion, never reach a real side effect.
function deny(): never {
	process.stderr.write("STATIC_RUNTIME_FORBIDDEN_SIDE_EFFECT\n");
	throw new Error("STATIC_RUNTIME_FORBIDDEN_SIDE_EFFECT");
}
for (const name of [
	"spawn",
	"spawnSync",
	"exec",
	"execSync",
	"execFile",
	"execFileSync",
	"fork",
] as const)
	spyOn(childProcess, name).mockImplementation(deny);
for (const name of [
	"spawn",
	"spawnSync",
	"serve",
	"connect",
	"listen",
] as const)
	spyOn(Bun, name).mockImplementation(deny);
spyOn(net.Server.prototype, "listen").mockImplementation(deny);
spyOn(net, "connect").mockImplementation(deny);
spyOn(net, "createConnection").mockImplementation(deny);
spyOn(http, "request").mockImplementation(deny);
spyOn(https, "request").mockImplementation(deny);
globalThis.fetch = Object.assign(deny, { preconnect: deny });
