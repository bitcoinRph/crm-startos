import { describe, expect, it } from "bun:test";
import {
	dehydrate,
	HydrationBoundary,
	QueryClient,
	useQuery,
} from "@tanstack/react-query";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CreateCompanySheet } from "../app/(app)/[slug]/companies/create-company-sheet";
import { CreateContactSheet } from "../app/(app)/[slug]/contacts/create-contact-sheet";
import { CreateDealSheet } from "../app/(app)/[slug]/deals/create-deal-sheet";
import { TRPCReactProvider, useTRPC } from "../lib/trpc/client";
import type { RouterOutputs } from "../lib/trpc/types";

const USERS: RouterOutputs["users"]["list"] = [
	{ id: "user-ada", name: "Ada Okafor", email: "ada@example.com", image: null },
	{ id: "user-ben", name: "Ben Ortiz", email: "ben@example.com", image: null },
];

function ServerPrefetch({ children }: { children: ReactNode }) {
	const trpc = useTRPC();
	const server = new QueryClient();
	server.setQueryData(trpc.users.list.queryKey(), USERS);
	return (
		<HydrationBoundary state={dehydrate(server)}>{children}</HydrationBoundary>
	);
}

function OwnerFacet() {
	const trpc = useTRPC();
	const users = useQuery(trpc.users.list.queryOptions());
	return (
		<output>
			{users.data ? `owners:${users.data.length}` : "owners:missing"}
		</output>
	);
}

function renderPage(header: ReactNode) {
	return renderToStaticMarkup(
		<NuqsTestingAdapter>
			<TRPCReactProvider>
				{header}
				<ServerPrefetch>
					<OwnerFacet />
				</ServerPrefetch>
			</TRPCReactProvider>
		</NuqsTestingAdapter>,
	);
}

describe("the page header does not race the server's user list", () => {
	it("hands the prefetched users to the table on its first render", () => {
		expect(renderPage(null)).toContain("owners:2");
	});

	it.each([
		["contacts", <CreateContactSheet key="contacts" />],
		["companies", <CreateCompanySheet key="companies" />],
		["deals", <CreateDealSheet key="deals" />],
	])(
		"a closed %s create sheet leaves the users to the hydrated table",
		(_, header) => {
			expect(renderPage(header)).toContain("owners:2");
		},
	);
});
