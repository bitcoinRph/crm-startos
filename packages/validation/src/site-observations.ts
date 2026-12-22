import { z } from "zod";

export const siteObservations = z
	.array(
		z.object({
			field: z.enum([
				"name",
				"description",
				"logoUrl",
				"iconUrl",
				"iconDarkUrl",
				"brandColor",
				"city",
				"stateCode",
				"country",
				"countryCode",
				"phone",
				"email",
				"linkedinUrl",
				"twitterUrl",
				"githubUrl",
				"pricingUrl",
				"careersUrl",
			]),
			value: z.string().min(1).max(4000),
			kind: z.enum([
				"site.jsonld",
				"site.meta",
				"site.nav",
				"site.anchor",
				"site.theme",
			]),
			sourceUrl: z.url().max(2048),
			locator: z.string().min(1).max(2048),
		}),
	)
	.max(128);

export type SiteObservations = z.infer<typeof siteObservations>;
