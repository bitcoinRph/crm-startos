import { expect, test } from "bun:test";
import {
	databaseUrlHost,
	isDisposableLoopbackTestDatabase,
	isLocalDatabaseUrl,
} from "../src/local-database";

const ciUrl =
	"postgresql://postgres:postgres@localhost:5432/crm_test?schema=public";

test("accepts the CI test database on localhost", () => {
	expect(isDisposableLoopbackTestDatabase(ciUrl)).toBe(true);
	expect(isLocalDatabaseUrl(ciUrl)).toBe(true);
	expect(databaseUrlHost(ciUrl)).toBe("localhost");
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

test("treats 0.0.0.0 as local for migrate scripts, not as a disposable test database", () => {
	const url = "postgresql://postgres:postgres@0.0.0.0:5432/crm";
	expect(isLocalDatabaseUrl(url)).toBe(true);
	expect(isDisposableLoopbackTestDatabase(url)).toBe(false);
	expect(
		isDisposableLoopbackTestDatabase(
			"postgresql://postgres:postgres@0.0.0.0:5432/crm_test",
		),
	).toBe(false);
});

test("refuses a remote host even when the name ends in _test", () => {
	const url = "postgresql://postgres:postgres@db.example.com:5432/crm_test";
	expect(isDisposableLoopbackTestDatabase(url)).toBe(false);
	expect(isLocalDatabaseUrl(url)).toBe(false);
});

test("refuses a loopback database that is not a _test database", () => {
	expect(
		isDisposableLoopbackTestDatabase(
			"postgresql://postgres:postgres@127.0.0.1:5432/crm",
		),
	).toBe(false);
	expect(
		isLocalDatabaseUrl("postgresql://postgres:postgres@127.0.0.1:5432/crm"),
	).toBe(true);
});

test("refuses a missing database name or unparsable URL", () => {
	expect(isDisposableLoopbackTestDatabase(undefined)).toBe(false);
	expect(
		isDisposableLoopbackTestDatabase(
			"postgresql://postgres:***@localhost:5432/",
		),
	).toBe(false);
	expect(isDisposableLoopbackTestDatabase("not-a-url")).toBe(false);
	expect(isLocalDatabaseUrl("not-a-url")).toBe(false);
	expect(databaseUrlHost("not-a-url")).toBeNull();
});
