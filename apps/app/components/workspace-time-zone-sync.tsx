"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { browserTimeZone } from "@/lib/time-zones";
import { useCrmCache } from "@/lib/trpc/cache";
import { useTRPC } from "@/lib/trpc/client";

export function WorkspaceTimeZoneSync() {
	const trpc = useTRPC();
	const cache = useCrmCache();
	const sent = useRef(false);

	const current = useQuery(trpc.settings.workspaceTimeZone.queryOptions());

	const save = useMutation(
		trpc.settings.setWorkspaceTimeZone.mutationOptions({
			onSuccess: () => cache.timeZone(),
		}),
	);

	const { mutate } = save;
	const needed = current.data?.timeZone === null && current.data.canManage;

	useEffect(() => {
		if (!needed || sent.current) return;
		const timeZone = browserTimeZone();
		if (!timeZone) return;
		sent.current = true;
		mutate({ timeZone });
	}, [needed, mutate]);

	return null;
}
