import { afterEach, expect, it, spyOn } from "bun:test";
import childProcess from "node:child_process";
import dns from "node:dns/promises";
import { safeFetchTransport } from "@crm/db/safe-fetch";
import { fakeStaticBudget } from "./site-static-budget-fixture";
import { framedSpawn } from "./site-static-child-fixture";
import { readDocumentFixture as readStaticSite } from "./site-static-document-fixture";

fakeStaticBudget();

const original = { ...safeFetchTransport };
afterEach(() => Object.assign(safeFetchTransport, original));

it("reads via an isolated fixed Node worker, never Bun fetch", async () => {
	let bunFetches = 0;
	const lookup = spyOn(dns, "lookup").mockResolvedValue([
		{ address: "93.184.216.34", family: 4 },
	] as unknown as Awaited<ReturnType<typeof dns.lookup>>);
	safeFetchTransport.fetch = async () => {
		bunFetches++;
		return new Response("unsafe Bun body", {
			headers: { "content-type": "text/html" },
		});
	};
	const payload = JSON.stringify({
		version: 1,
		kind: "response",
		status: 200,
		headers: {
			contentType: "text/html",
			contentEncoding: null,
			contentLength: null,
			location: null,
		},
		body: Buffer.from("isolated body").toString("base64"),
	});
	const frame = Buffer.from(
		payload.length.toString(16).padStart(8, "0") + payload,
	);
	const spawn = spyOn(childProcess, "spawn").mockImplementation(
		framedSpawn(frame),
	);
	try {
		expect(await readStaticSite("https://acme.com/")).toEqual({
			outcome: "read",
			html: "isolated body",
			finalUrl: "https://acme.com/",
			bytes: 13,
		});
		expect(bunFetches).toBe(0);
		expect(spawn).toHaveBeenCalledTimes(1);
		const [command, argv, options] = spawn.mock.calls[0] as unknown as [
			string,
			string[],
			{ env: object; cwd: string },
		];
		expect(command).toBe("/usr/bin/prlimit");
		expect(argv).toContain("/usr/local/bin/node");
		expect(argv).toContain("--permission");
		expect(argv).not.toContain("--allow-net");
		expect(
			argv.some(
				(arg) =>
					arg.startsWith("--allow-fs-read=") &&
					arg.endsWith("site-static-worker.mjs"),
			),
		).toBe(true);
		expect(options.env).toEqual({});
		expect(options.cwd.endsWith("/runtime")).toBe(true);
	} finally {
		spawn.mockRestore();
		lookup.mockRestore();
	}
});
