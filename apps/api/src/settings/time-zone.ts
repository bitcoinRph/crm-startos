import type { Db } from "@crm/db";
import { readWorkspaceTimeZone } from "@crm/db/settings";
import { ACTIVITIES } from "../activities/activities-config";

export async function resolveTimeZone(
	db: Db,
	explicit?: string,
): Promise<string> {
	return (
		explicit ?? (await readWorkspaceTimeZone(db)) ?? ACTIVITIES.defaultTimeZone
	);
}
