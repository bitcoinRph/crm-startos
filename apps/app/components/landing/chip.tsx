import { cn } from "@crm/ui/lib/utils";
import type * as React from "react";

export function Chip({
	className,
	children,
}: {
	className?: string;
	children: React.ReactNode;
}) {
	return (
		<span
			className={cn(
				"inline-flex shrink-0 items-center gap-[5px] rounded-full bg-card px-1.5 font-medium text-[13px]/[22px] tracking-[-0.225px]",
				className,
			)}
		>
			{children}
		</span>
	);
}
