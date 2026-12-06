import type { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";

export function framedSpawn(bytes: Uint8Array, onKill = () => {}) {
	return (() => {
		const child = new EventEmitter();
		const stdin = new PassThrough();
		const stdout = Readable.from([bytes]);
		stdin.on("finish", () => setImmediate(() => child.emit("close", 0, null)));
		return Object.assign(child, {
			stdin,
			stdout,
			kill() {
				onKill();
				return true;
			},
		});
	}) as unknown as typeof spawn;
}
