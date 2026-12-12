const LOOPBACK_DATABASE_HOSTS = new Set([
	"localhost",
	"127.0.0.1",
	"::1",
	"[::1]",
]);

const LOCAL_DATABASE_HOSTS = new Set([...LOOPBACK_DATABASE_HOSTS, "0.0.0.0"]);

export function databaseUrlHost(url: string): string | null {
	try {
		return new URL(url).hostname;
	} catch {
		return null;
	}
}

export function databaseUrlName(url: string): string | null {
	try {
		const name = new URL(url).pathname.replace(/^\//, "");
		return name === "" ? null : name;
	} catch {
		return null;
	}
}

export function isLocalDatabaseUrl(url: string): boolean {
	const host = databaseUrlHost(url);
	return host !== null && LOCAL_DATABASE_HOSTS.has(host);
}

export function isDisposableLoopbackTestDatabase(
	url: string | undefined,
): boolean {
	if (!url) return false;
	const host = databaseUrlHost(url);
	const name = databaseUrlName(url);
	return (
		host !== null &&
		LOOPBACK_DATABASE_HOSTS.has(host) &&
		name !== null &&
		name.endsWith("_test")
	);
}
