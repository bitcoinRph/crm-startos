"use client";

import { SelectItem } from "@crm/ui/components/select";
import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "@/lib/trpc/client";

export function OwnerOptions() {
	const trpc = useTRPC();
	const users = useQuery(trpc.users.list.queryOptions());

	return (users.data ?? []).map((user) => (
		<SelectItem key={user.id} value={user.id}>
			{user.name}
		</SelectItem>
	));
}
