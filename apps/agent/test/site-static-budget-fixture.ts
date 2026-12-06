import { afterAll, afterEach, beforeEach, expect } from "bun:test";
import {
	siteStaticTransport,
	siteStaticTransportDefaults,
} from "../agent/lib/site-static-transport";

const original = siteStaticTransportDefaults;

export function fakeStaticBudget() {
	const state = { reservations: 0 };
	beforeEach(() => {
		expect(siteStaticTransport.reserve).toBe(original.reserve);
		state.reservations = 0;
		siteStaticTransport.reserve = async () => {
			state.reservations++;
			return true;
		};
	});
	afterEach(() => {
		siteStaticTransport.reserve = original.reserve;
	});
	afterAll(() => {
		expect(siteStaticTransport).toEqual(original);
	});
	return state;
}
