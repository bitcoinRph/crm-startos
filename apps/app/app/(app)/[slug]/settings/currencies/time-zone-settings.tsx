"use client";

import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@crm/ui/components/card";
import { Combobox } from "@crm/ui/components/combobox";
import { Field, FieldDescription, FieldLabel } from "@crm/ui/components/field";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useId, useMemo } from "react";
import { toast } from "sonner";
import { timeZoneOptions } from "@/lib/time-zones";
import { useCrmCache } from "@/lib/trpc/cache";
import { useTRPC } from "@/lib/trpc/client";

export function TimeZoneSettings() {
	const trpc = useTRPC();
	const cache = useCrmCache();
	const zoneId = useId();

	const current = useQuery(trpc.settings.workspaceTimeZone.queryOptions());
	const options = useMemo(() => timeZoneOptions(), []);

	const save = useMutation(
		trpc.settings.setWorkspaceTimeZone.mutationOptions({
			onSuccess: async (next) => {
				await cache.timeZone();
				toast.success(`Months and due dates now follow ${next.effective}.`);
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	if (!current.data) return null;

	const { effective, canManage } = current.data;

	return (
		<Card>
			<CardHeader>
				<CardTitle>Time zone</CardTitle>
				<CardDescription>
					Where a month starts, what counts as this month, and when a due date
					is overdue.
				</CardDescription>
			</CardHeader>

			<CardContent>
				<Field>
					<FieldLabel htmlFor={zoneId}>Workspace time zone</FieldLabel>
					<Combobox
						id={zoneId}
						className="w-full max-w-sm"
						value={effective}
						options={options}
						disabled={!canManage || save.isPending}
						searchPlaceholder="Search time zones…"
						empty="No time zone matches."
						onValueChange={(timeZone) => save.mutate({ timeZone })}
					/>
					<FieldDescription>
						{canManage
							? "Reports for everyone, including AI agents, use this zone."
							: "Only an owner or an admin can change how months are reported."}
					</FieldDescription>
				</Field>
			</CardContent>
		</Card>
	);
}
