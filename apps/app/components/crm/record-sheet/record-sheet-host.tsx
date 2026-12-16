"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { FieldsSheetHost } from "@/components/crm/fields/fields-sheet";
import { CloseReasonDialog } from "@/components/crm/stage-change";
import { DetailSheet } from "@/components/detail-sheet";
import {
	loadCompanySheet,
	loadContactSheet,
	loadDealSheet,
} from "./record-sheet-chunks";
import { type RecordRef, recordKey, useRecordStack } from "./record-stack";

const CompanySheet = dynamic(loadCompanySheet);
const ContactSheet = dynamic(loadContactSheet);
const DealSheet = dynamic(loadDealSheet);

export function RecordSheetHost() {
	const { stack, top, closeAll } = useRecordStack();

	const [shown, setShown] = useState<RecordRef | null>(top);
	if (top && (!shown || recordKey(shown) !== recordKey(top))) {
		setShown(top);
	}

	return (
		<>
			<DetailSheet
				open={stack.length > 0}
				onOpenChange={(next) => {
					if (!next) closeAll();
				}}
			>
				{shown?.kind === "company" ? (
					<CompanySheet key={recordKey(shown)} companyId={shown.id} />
				) : null}

				{shown?.kind === "contact" ? (
					<ContactSheet key={recordKey(shown)} contactId={shown.id} />
				) : null}

				{shown?.kind === "deal" ? (
					<DealSheet key={recordKey(shown)} dealId={shown.id} />
				) : null}
			</DetailSheet>

			<FieldsSheetHost />

			<CloseReasonDialog />
		</>
	);
}
