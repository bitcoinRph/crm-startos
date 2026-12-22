import { afterEach, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { db } from "@crm/db";
import { reserveSiteGet } from "../agent/lib/site-read-budget";
import { inspectSiteRobots } from "../agent/lib/site-robots";
import { readStaticSite } from "../agent/lib/site-static-reader";
import { siteStaticTransport } from "../agent/lib/site-static-transport";

const original = { ...siteStaticTransport };
afterEach(async () => {
	Object.assign(siteStaticTransport, original);
	await db.trackingCounter.deleteMany({
		where: { key: { startsWith: "site:get:" } },
	});
});

it("permits an explicit fake reservation only inside the Bun test runner", async () => {
	await db.$executeRaw`
		INSERT INTO "trackingCounter" ("key", "value", "expiresAt")
		SELECT 'site:get:' || to_char(instant, 'YYYY-MM-DD'), 60,
			date_trunc('day', instant) + interval '1 day'
		FROM (SELECT statement_timestamp() AT TIME ZONE 'UTC' AS instant) AS clock
	`;
	Object.assign(siteStaticTransport, { reserve: async () => true });
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	let attempts = 0;
	siteStaticTransport.fetch = async (_url, init) => {
		attempts++;
		if (init.resource === "robots") return new Response(null, { status: 404 });
		return new Response("synthetic", {
			headers: { "content-type": "text/html" },
		});
	};
	await readStaticSite("https://attempt.example.com/");
	expect(attempts).toBe(2);
});

it("reserves a successful GET before the transport receives the attempt", async () => {
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	const counts: number[] = [];
	siteStaticTransport.fetch = async (_url, init) => {
		counts.push(
			(
				await db.trackingCounter.findFirst({
					where: { key: { startsWith: "site:get:" } },
				})
			)?.value ?? 0,
		);
		if (init.resource === "robots") return new Response(null, { status: 404 });
		return new Response("synthetic", {
			headers: { "content-type": "text/html" },
		});
	};
	const result = await readStaticSite("https://attempt.example.com/");
	expect(counts).toEqual([1, 2]);
	expect(result.outcome).toBe("read");
	expect(
		await db.trackingCounter.findMany({
			where: { key: { startsWith: "site:get:" } },
		}),
	).toMatchObject([{ value: 2 }]);
});

it("refuses the fake reservation in an ordinary Bun process despite NODE_ENV=test", () => {
	const script = `import {readStaticSite} from ${JSON.stringify(resolve("agent/lib/site-static-reader.ts"))};
import {siteStaticTransport} from ${JSON.stringify(resolve("agent/lib/site-static-transport.ts"))};
let attempts=0,reservations=0;
siteStaticTransport.lookup=async()=>[{address:'93.184.216.34',family:4}];
siteStaticTransport.reserve=async()=>{reservations++;return true;};
siteStaticTransport.fetch=async()=>{attempts++;return new Response('body',{headers:{'content-type':'text/html'}});};
const result=await readStaticSite('https://attempt.example.com/');console.log(JSON.stringify({result,attempts,reservations}));`;
	const child = spawnSync(process.execPath, ["--no-env-file", "-e", script], {
		env: { NODE_ENV: "test", BUN_INSTALL_AUTO: "disable" },
		encoding: "utf8",
		timeout: 5000,
	});
	expect(child.status).toBe(0);
	expect(JSON.parse(child.stdout)).toMatchObject({
		result: { outcome: "refused", retryable: false },
		attempts: 0,
		reservations: 0,
	});
});

it("refuses a fake reservation in the Bun test runner with NODE_ENV=production", async () => {
	const saved = process.env.NODE_ENV;
	let attempts = 0;
	let reservations = 0;
	Object.assign(siteStaticTransport, {
		reserve: async () => {
			reservations++;
			return true;
		},
	});
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	siteStaticTransport.fetch = async () => {
		attempts++;
		return new Response("body");
	};
	try {
		process.env.NODE_ENV = "production";
		expect(await readStaticSite("https://attempt.example.com/")).toMatchObject({
			outcome: "refused",
			retryable: false,
		});
		expect(attempts).toBe(0);
		expect(reservations).toBe(0);
	} finally {
		if (saved === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = saved;
	}
});

it.each(["document", "robots"])(
	"charges three distinct %s attempts without charging duplicates or a fourth address",
	async (resource) => {
		siteStaticTransport.lookup = async () =>
			["93.184.216.34", "93.184.216.34", "1.1.1.1", "8.8.8.8", "9.9.9.9"].map(
				(address) => ({ address, family: 4 }),
			);
		const counts: number[] = [];
		siteStaticTransport.fetch = async () => {
			counts.push(
				(
					await db.trackingCounter.findFirst({
						where: { key: { startsWith: "site:get:" } },
					})
				)?.value ?? 0,
			);
			throw Object.assign(new Error("preconnect"), { code: "ECONNREFUSED" });
		};
		if (resource === "robots")
			await inspectSiteRobots(new URL("https://attempt.example.com/private"));
		else await readStaticSite("https://attempt.example.com/");
		expect(counts).toEqual([1, 2, 3]);
		expect(
			await db.trackingCounter.findMany({
				where: { key: { startsWith: "site:get:" } },
			}),
		).toMatchObject([{ value: 3 }]);
	},
);

it("retains a reservation when cancellation occurs during the atomic reservation", async () => {
	const controller = new AbortController();
	let attempts = 0;
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	siteStaticTransport.reserve = async () => {
		const reserved = await reserveSiteGet();
		controller.abort();
		return reserved;
	};
	siteStaticTransport.fetch = async () => {
		attempts++;
		return new Response("body");
	};
	expect(
		await readStaticSite("https://attempt.example.com/", {
			signal: controller.signal,
		}),
	).toMatchObject({
		outcome: "refused",
		reason: "cancelled",
		retryable: false,
	});
	expect(attempts).toBe(0);
	expect(
		await db.trackingCounter.findMany({
			where: { key: { startsWith: "site:get:" } },
		}),
	).toMatchObject([{ value: 1 }]);
});

it("does not retry a throwing reservation even with a retryable transport error code", async () => {
	let reservations = 0;
	let attempts = 0;
	siteStaticTransport.lookup = async () =>
		["93.184.216.34", "1.1.1.1"].map((address) => ({ address, family: 4 }));
	siteStaticTransport.reserve = async () => {
		reservations++;
		throw Object.assign(new Error("database unavailable"), {
			code: "ECONNRESET",
		});
	};
	siteStaticTransport.fetch = async () => {
		attempts++;
		return new Response("body");
	};
	expect(await readStaticSite("https://attempt.example.com/")).toMatchObject({
		outcome: "refused",
		retryable: false,
	});
	expect(reservations).toBe(1);
	expect(attempts).toBe(0);
});
