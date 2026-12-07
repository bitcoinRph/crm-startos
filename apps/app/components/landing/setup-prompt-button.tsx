"use client";

import Checkmark from "@carbon/icons-react/es/Checkmark";
import Copy from "@carbon/icons-react/es/Copy";
import ClaudeLogo from "@crm/ui/components/brand-logos/claude";
import { Button } from "@crm/ui/components/button";
import { useState } from "react";
import { type CtaLocation, captureLanding } from "./analytics";

const SETUP_PROMPT =
	"Set up trycompai/crm — install the dependencies, start Postgres, create my .env, and tell me which keys I still need.";

export function SetupPromptButton({ location }: { location: CtaLocation }) {
	const [copied, setCopied] = useState(false);

	async function copy() {
		await navigator.clipboard.writeText(SETUP_PROMPT);
		captureLanding("setup_prompt_copied", location);
		setCopied(true);
		setTimeout(() => setCopied(false), 2000);
	}

	return (
		<Button
			variant="outline"
			size="xl"
			onClick={copy}
			aria-label="Copy the setup prompt"
		>
			<ClaudeLogo data-icon="inline-start" className="size-4" />
			{copied ? "Copied to clipboard" : "Copy the setup prompt"}
			{copied ? (
				<Checkmark
					data-icon="inline-end"
					className="ml-1.5 size-3.5 text-primary"
				/>
			) : (
				<Copy
					data-icon="inline-end"
					className="ml-1.5 size-3.5 text-muted-foreground"
				/>
			)}
		</Button>
	);
}
