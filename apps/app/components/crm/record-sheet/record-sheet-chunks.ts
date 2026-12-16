import type { RecordRef } from "./record-stack";

export const loadCompanySheet = () =>
	import("./company-sheet").then((module) => module.CompanySheet);

export const loadContactSheet = () =>
	import("./contact-sheet").then((module) => module.ContactSheet);

export const loadDealSheet = () =>
	import("./deal-sheet").then((module) => module.DealSheet);

const LOADERS = {
	company: loadCompanySheet,
	contact: loadContactSheet,
	deal: loadDealSheet,
} as const satisfies Record<RecordRef["kind"], () => Promise<unknown>>;

export function preloadSheet(kind: RecordRef["kind"]): void {
	void LOADERS[kind]();
}
