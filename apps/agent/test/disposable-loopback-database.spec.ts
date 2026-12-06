import { expect, test } from "bun:test";
import { isDisposableLoopbackTestDatabase } from "./disposable-loopback-database";

const ciUrl =
	"postgresql://postgres:postgres@localhost:5432/crm_test?schema=public";

test("accepts the CI test database on localhost", () => {
	expect(isDisposableLoopbackTestDatabase(ciUrl)).toBe(true);
});

test("accepts the IPv4 and IPv6 loopback names", () => {
	expect(
		isDisposableLoopbackTestDatabase(
			"postgresql://postgres:postgres@127.0.0.1:5432/crm_test",
		),
	).toBe(true);
	expect(
		isDisposableLoopbackTestDatabase(
			"postgresql://postgres:postgres@[::1]:5432/crm_test",
		),
	).toBe(true);
});

test("refuses a remote host even when the name ends in _test", () => {
	expect(
		isDisposableLoopbackTestDatabase(
			"postgresql://postgres:postgres@db.example.com:5432/crm_test",
		),
	).toBe(false);
});

test("refuses a loopback database that is not a _test database", () => {
	expect(
		isDisposableLoopbackTestDatabase(
			"postgresql://postgres:postgres@127.0.0.1:5432/crm",
		),
	).toBe(false);
});

test("refuses a missing or unparsable URL", () => {
	expect(isDisposableLoopbackTestDatabase(undefined)).toBe(false);
	expect(isDisposableLoopbackTestDatabase("not-a-url")).toBe(false);
});
