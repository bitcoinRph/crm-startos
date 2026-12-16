import type { ComboboxOption } from "@crm/ui/components/combobox";

const FALLBACK_TIME_ZONE = "UTC";

export function browserTimeZone(): string | null {
	return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
}

export function timeZoneOptions(): ComboboxOption[] {
	const zones = Intl.supportedValuesOf("timeZone");

	return [...new Set([FALLBACK_TIME_ZONE, ...zones])].map((zone) => ({
		value: zone,
		label: zone.replaceAll("_", " "),
		keywords: [zone],
	}));
}
