const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isDisposableLoopbackTestDatabase(
	url: string | undefined,
): boolean {
	if (!url) return false;
	try {
		const database = new URL(url);
		return (
			LOOPBACK_HOSTS.has(database.hostname) &&
			database.pathname.replace(/^\//, "").endsWith("_test")
		);
	} catch {
		return false;
	}
}
