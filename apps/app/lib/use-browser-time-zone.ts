import { useSyncExternalStore } from "react";

const SERVER_TIME_ZONE = "UTC";

const subscribe = () => () => undefined;

const browserTimeZone = () =>
	Intl.DateTimeFormat().resolvedOptions().timeZone || SERVER_TIME_ZONE;

export function useBrowserTimeZone(): string {
	return useSyncExternalStore(
		subscribe,
		browserTimeZone,
		() => SERVER_TIME_ZONE,
	);
}
