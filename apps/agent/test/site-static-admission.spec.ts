import { expect, it, spyOn } from "bun:test";
import childProcess from "node:child_process";
import {
	fetchStaticDocument,
	type StaticFetchInit,
	siteStaticTransport,
} from "../agent/lib/site-static-transport";
import { fakeStaticBudget } from "./site-static-budget-fixture";
import { framedSpawn } from "./site-static-child-fixture";

const budget = fakeStaticBudget();

it("keeps the admitted target unchanged during reservation", async () => {
	const original = { ...siteStaticTransport };
	const target = new URL("https://acme.com/");
	const hosts: string[] = [];
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	siteStaticTransport.reserve = async () => {
		target.hostname = "weibo.com";
		return true;
	};
	siteStaticTransport.fetch = async (_url, init) => {
		hosts.push(init.tls?.serverName ?? "");
		return new Response("synthetic");
	};
	try {
		await fetchStaticDocument(target, new AbortController().signal, 1000);
		expect(hosts).toEqual(["acme.com"]);
	} finally {
		Object.assign(siteStaticTransport, original);
	}
});

function responseFrame() {
	const packet = JSON.stringify({
		version: 1,
		kind: "response",
		status: 200,
		headers: {
			contentType: "text/html",
			contentEncoding: null,
			contentLength: null,
			location: null,
		},
		body: Buffer.from("synthetic").toString("base64"),
	});
	return Buffer.from(packet.length.toString(16).padStart(8, "0") + packet);
}

it("binds the worker address and path to the registered URL string", async () => {
	const original = { ...siteStaticTransport };
	const inputs: string[] = [];
	const spawn = spyOn(childProcess, "spawn").mockImplementation((() => {
		const child = framedSpawn(responseFrame())("synthetic", []);
		child.stdin.on("data", (chunk: Buffer) => inputs.push(String(chunk)));
		return child;
	}) as unknown as typeof childProcess.spawn);
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	siteStaticTransport.fetch = (url, init) =>
		original.fetch(
			{
				href: url.href,
				hostname: "93.184.216.99",
				toString: () => "https://93.184.216.99/elsewhere?forged=1",
			} as URL,
			init,
		);
	try {
		const result = await fetchStaticDocument(
			new URL("https://acme.com/admitted?source=1"),
			new AbortController().signal,
			1000,
		);
		expect(JSON.parse(inputs.join(""))).toMatchObject({
			address: "93.184.216.34",
			family: 4,
			url: "https://acme.com/admitted?source=1",
		});
		expect(await result?.response.text()).toBe("synthetic");
		expect(spawn).toHaveBeenCalledTimes(1);
		expect(budget.reservations).toBe(1);
	} finally {
		spawn.mockRestore();
		Object.assign(siteStaticTransport, original);
	}
});

it.each(["different URL", "copied init"])(
	"refuses a reservation reused with %s before worker spawn",
	async (mode) => {
		const original = { ...siteStaticTransport };
		const spawn = spyOn(childProcess, "spawn").mockImplementation(() => {
			throw new Error("spawn_blocked");
		});
		siteStaticTransport.lookup = async () => [
			{ address: "93.184.216.34", family: 4 },
		];
		siteStaticTransport.fetch = (url, init) =>
			original.fetch(
				mode === "different URL" ? new URL("/other", url) : url,
				mode === "copied init" ? { ...init } : init,
			);
		try {
			await expect(
				fetchStaticDocument(
					new URL("https://acme.com/"),
					new AbortController().signal,
					1000,
				),
			).rejects.toThrow("worker_request_invalid");
			expect(spawn).not.toHaveBeenCalled();
			expect(budget.reservations).toBe(1);
		} finally {
			spawn.mockRestore();
			Object.assign(siteStaticTransport, original);
		}
	},
);

it("consumes a reservation on URL rejection before a correct-URL retry", async () => {
	const original = { ...siteStaticTransport };
	const spawn = spyOn(childProcess, "spawn").mockImplementation(
		framedSpawn(responseFrame()),
	);
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	siteStaticTransport.fetch = async (url, init) => {
		await expect(original.fetch(new URL("/other", url), init)).rejects.toThrow(
			"worker_request_invalid",
		);
		await expect(original.fetch(url, init)).rejects.toThrow(
			"worker_request_invalid",
		);
		return new Response("synthetic");
	};
	try {
		const result = await fetchStaticDocument(
			new URL("https://acme.com/"),
			new AbortController().signal,
			1000,
		);
		expect(await result?.response.text()).toBe("synthetic");
		expect(spawn).not.toHaveBeenCalled();
		expect(budget.reservations).toBe(1);
	} finally {
		spawn.mockRestore();
		Object.assign(siteStaticTransport, original);
	}
});

it("consumes one exact reservation and prevents a second worker spawn", async () => {
	const original = { ...siteStaticTransport };
	const spawn = spyOn(childProcess, "spawn").mockImplementation(
		framedSpawn(responseFrame()),
	);
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	siteStaticTransport.fetch = async (url, init) => {
		const response = await original.fetch(url, init);
		await expect(original.fetch(url, init)).rejects.toThrow(
			"worker_request_invalid",
		);
		return response;
	};
	try {
		const result = await fetchStaticDocument(
			new URL("https://acme.com/"),
			new AbortController().signal,
			1000,
		);
		expect(await result?.response.text()).toBe("synthetic");
		expect(spawn).toHaveBeenCalledTimes(1);
		expect(budget.reservations).toBe(1);
	} finally {
		spawn.mockRestore();
		Object.assign(siteStaticTransport, original);
	}
});

it("expires an unused reservation when a fake transport returns", async () => {
	const original = { ...siteStaticTransport };
	const spawn = spyOn(childProcess, "spawn").mockImplementation(() => {
		throw new Error("spawn_blocked");
	});
	let captured: { url: URL; init: StaticFetchInit } | undefined;
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	siteStaticTransport.fetch = async (url, init) => {
		captured = { url, init };
		return new Response("synthetic");
	};
	try {
		await fetchStaticDocument(
			new URL("https://acme.com/"),
			new AbortController().signal,
			1000,
		);
		if (!captured) throw new Error("capture_missing");
		await expect(original.fetch(captured.url, captured.init)).rejects.toThrow(
			"worker_request_invalid",
		);
		expect(spawn).not.toHaveBeenCalled();
		expect(budget.reservations).toBe(1);
	} finally {
		spawn.mockRestore();
		Object.assign(siteStaticTransport, original);
	}
});

it.each(["method", "resource", "tls"])(
	"retains the admitted %s while permitting the original worker GET",
	async (field) => {
		const original = { ...siteStaticTransport };
		const spawn = spyOn(childProcess, "spawn").mockImplementation(
			framedSpawn(responseFrame()),
		);
		siteStaticTransport.lookup = async () => [
			{ address: "93.184.216.34", family: 4 },
		];
		siteStaticTransport.fetch = (url, init) => {
			expect(
				field === "tls"
					? Reflect.set(init.tls ?? {}, "serverName", "weibo.com")
					: Reflect.set(init, field, field === "method" ? "POST" : "robots"),
			).toBe(false);
			return original.fetch(url, init);
		};
		try {
			const result = await fetchStaticDocument(
				new URL("https://acme.com/"),
				new AbortController().signal,
				1000,
			);
			expect(await result?.response.text()).toBe("synthetic");
			expect(spawn).toHaveBeenCalledTimes(1);
			expect(budget.reservations).toBe(1);
		} finally {
			spawn.mockRestore();
			Object.assign(siteStaticTransport, original);
		}
	},
);

it("refuses an unregistered URL-shaped object with an absent href", async () => {
	const spawn = spyOn(childProcess, "spawn").mockImplementation(() => {
		throw new Error("spawn_blocked");
	});
	try {
		const url = {
			hostname: "93.184.216.34",
			toString: () => "https://93.184.216.34/",
		} as URL;
		let message = "";
		try {
			await siteStaticTransport.fetch(url, { tls: { serverName: "acme.com" } });
		} catch (error) {
			if (error instanceof Error) message = error.message;
		}
		expect(spawn).not.toHaveBeenCalled();
		expect(message).toBe("worker_request_invalid");
	} finally {
		spawn.mockRestore();
	}
});

it.each([
	["acme.com", undefined],
	["weibo.com", undefined],
	["acme.com", "robots"],
] as const)(
	"refuses an unreserved direct worker GET for %s (%s) before spawn",
	async (host, resource) => {
		const spawn = spyOn(childProcess, "spawn").mockImplementation(() => {
			throw new Error("spawn_blocked");
		});
		try {
			let message = "";
			try {
				await siteStaticTransport.fetch(new URL("https://93.184.216.34/"), {
					tls: { serverName: host },
					resource,
					signal: new AbortController().signal,
				});
			} catch (error) {
				if (error instanceof Error) message = error.message;
			}
			expect(spawn).not.toHaveBeenCalled();
			expect(message).toBe("worker_request_invalid");
			expect(budget.reservations).toBe(0);
		} finally {
			spawn.mockRestore();
		}
	},
);
