# Site observation extraction

`apps/agent/agent/lib/site-extraction.ts` accepts supplied HTML, a final URL, and an expected domain.
It returns observations, same-kind conflicts, or an explicit typed refusal.
It performs no network, database, filesystem, or clock operations.
It never writes Company values.

## Binding and privacy

An Organization node needs an absolute HTTP(S) `url` or `@id` on the expected site.
An explicit `url` takes priority over `@id`.
An off-site, relative, empty, malformed, or non-string `url` rejects the node.
Fragment-only identifiers, blank-node identifiers, and relative identifiers do not establish binding.
The host comparison removes `www.` and terminal dots before applying the blocked-host list.

Plan section 2.4 drops personal mailboxes.
The extractor therefore permits only configured role mailboxes across JSON-LD, contact points, and `mailto:` links.
The mailbox domain must match the company domain.
This deliberately applies the stricter privacy rule despite section 5.2 naming role mailboxes only for `mailto:`.
Phone and email observations remain source claims, not permission to fill Company fields.

## Pinned vocabularies

`site-vocabulary.json` contains static code and type lists.
Its provenance fields record the source version and source checksum.

- Schema.org release: `30.1`.
- Source: `https://raw.githubusercontent.com/schemaorg/schemaorg/main/data/releases/30.1/schemaorg-current-https.jsonld`.
- SHA-256: `0a4b8c4c910fc831ec8695196510973390906a5ee34dc6b862dfec4d21a12f74`.
- Selection: start with `schema:Organization`, then follow `rdfs:subClassOf` edges only through nodes typed `rdfs:Class` until closure.
- Result: Organization and 166 descendants, including multiple-inheritance paths.
- `HomeAndConstructionBusiness` and `HVACBusiness` are accepted classes.
- Non-class values do not enter the closure, even with `rdfs:subClassOf` edges in the release data.
- This excludes 21 `MedicalSpecialty` values, including `Physiotherapy` and `Dermatology`.
- These values describe specialties, not Organization classes. A mechanical closure across all edges is not this policy.
- Accepted spellings: bare terms, `schema:` terms, and exact HTTP(S) `schema.org/` term URLs.
- Context aliases and remote JSON-LD contexts are not resolved.

The country list contains 249 assigned ISO 3166-1 alpha-2 codes.
Its generation source is the public-domain IANA tzdb `iso3166.tab`, dated ISO/TC 46 N1127, February 29, 2024.
The operating-system file is not a runtime dependency.
`UK`, `EU`, `ZZ`, `QO`, and other unassigned codes are refused.
English `Intl.DisplayNames` creates code-to-name and exact-name-to-code maps once at module initialization.
An unrecognized country name remains the site's literal country claim, without an invented country code.
English name matching follows the runtime's ICU data.

## Bounds and normalization

`SITE_EXTRACTION` owns the limits, kind priority, profile hosts and paths, icon patterns, and accepted vocabularies.

| Bound | Limit |
| --- | --- |
| UTF-8 document bytes | 2 MiB |
| JSON-LD script blocks per page | 32 |
| UTF-8 content bytes per JSON-LD block | 64 KiB |
| JSON-LD traversal depth per block | 16 |
| JSON-LD traversal entries per block, including array containers | 512 |
| Items per JSON-LD root or graph array | 512 |
| Recognized Organization-type nodes across all blocks | 64 |
| Items per `@type`, `sameAs`, `telephone`, `email`, `contactPoint`, or `address` array | 32 |
| Source-backed direct head elements | 256 |
| Supported head icon links, across both media groups | 64 |
| Source-backed anchors | 2048 |
| Candidate observations across all fields and kinds | 512 |
| Observations in one returned conflict | 16 |
| Total returned observations, including observations inside conflicts | 128 |

Nested contact-point `telephone` and `email` arrays have the same 32-item bound.
Known array bounds apply before optional-field parsing, also on unbound or malformed nodes reached by traversal.
Unbound and malformed recognized Organization-type nodes consume the Organization limit.
Traversal follows root arrays and `@graph` containers. It does not resolve arbitrary JSON-LD references.

Exceeding any structural, array, candidate, or output bound rejects the complete page result.
The result is then `{ refusal: reason, observations: [], conflicts: [] }`.
No partial prefix, weaker-kind fallback, or truncated conflict list survives an exceeded bound.
Thus an uninspected late contradiction never makes an earlier value eligible for selection.
Duplicate candidates consume bounds too. Exactly-at-limit inputs remain eligible.
`SiteExtractionResult` separates refused results from ordinary results through `refusal`.
The refused branch types both evidence arrays as empty tuples.
The ordinary branch omits `refusal`, including valid pages with no usable declarations.
An ordinary empty result remains `{ observations: [], conflicts: [] }`.
Callers must check `refusal` before interpreting an empty result as no usable declarations.
Refusal does not establish that the page declares nothing.

`SiteExtractionRefusalReason` derives from the stable identifiers in `SITE_EXTRACTION.refusals`.
Reasons contain no raw input, URLs, parser errors, or extracted values.

| Reason | Meaning |
| --- | --- |
| `input_limit` | Document or JSON-LD block exceeds its byte bound. |
| `structural_limit` | Block count, graph depth or entries, Organization nodes, head elements, icons, or anchors exceed their bound. |
| `array_limit` | A known per-node or nested contact array exceeds its item bound. |
| `candidate_limit` | Candidate observations exceed their bound. |
| `evidence_limit` | One returned conflict or total returned evidence exceeds its bound. |
| `unsafe_page` | The final page URL fails the existing URL safety rules, including scheme and blocked hosts. |
| `domain_mismatch` | The safe final page host does not match the normalized expected domain. |

Final URL safety precedes domain matching. Both precede the document byte check.
Reasons identify the stopping guard, not every problem within the supplied page.
Invalid JSON within the byte bound remains ignored. A later valid block remains eligible.
Individual overlength field values remain refused, not truncated.
Ignored declarations and rejected individual links or bases do not produce a page refusal.

Text loses control and Unicode bidi-control characters.
Emoji joiners and variation selectors remain intact.
URLs lose outer whitespace before validation.
Embedded whitespace, control characters, and format characters reject URLs.

The comparator mirrors the existing `facts.ts` canonical rule without importing its database dependencies.
Text comparison lowercases and collapses whitespace.
URL comparison removes scheme, `www.`, terminal slashes, and query strings. Twitter host aliases compare as `x.com`.
The stored observation keeps source text after control removal.
Every web URL value is the exact validated, resolved `URL.href`, including absolute spellings.
Reparsing a returned URL without a base preserves the checked target.
Locators retain access to the raw source spelling, not the accepted URL value.
Phone comparison does not remove punctuation, infer a country, or add a country prefix.
For example, `+14085550100` and `+1 (408) 555-0100` remain a conflict.
This is the existing canonical limitation, not a claim that those strings identify different phone numbers.
Phone and email values remain review-only source claims under the plan.

`stateCode` accepts only uppercase ASCII strings of two or three letters.
This is a shape heuristic, not subdivision membership validation.
There is no approved subdivision table. An uppercase name can still match the heuristic.
Later suggestion and review work must keep this limitation visible. This extractor adds no automatic write path.

## HTML base resolution

The first direct head `base` element with an `href` controls relative head links and anchors.
An earlier `base` without `href` has no effect. Later bases never rescue or replace the first `href` base.
The base itself resolves against the final page URL. An empty or whitespace-only base means the final page URL.
The extractor collects head elements before resolving anchors and icons, including links before the base in source order.
An accepted off-site base remains off-site. It never changes the expected company host or source attribution.
Resolved navigation must still match the expected company host.
Existing off-site social and job-board rules remain separate from same-site navigation.
The blocked-host and URL safety rules apply to the base and every resolved target.
A rejected base disables relative HTML web links instead of falling back to the final page URL.
Explicit absolute safe URLs and direct `mailto:` or `tel:` links still pass their own checks.
Body bases and template contents have no effect.
JSON-LD binding still requires an absolute same-site identifier. JSON-LD image URLs still resolve against the final page URL.
JSON-LD social profiles use the same standalone URL interpretation for validation, profile classification, and output.
Neither the final page URL nor an HTML base reinterprets these profile URLs.

## Icon selection

Icon ranking uses the largest valid declared size in each light or dark media group.
The shorter dimension ranks rectangular sizes.
An unspecified size ranks zero.
The declared `any` size ranks at the configured scalable size, currently 4096.
Unsafe URLs do not compete in ranking.
When all eligible icons are unsized, `rel=icon` takes priority over Apple touch icons in that media group.
This preference does not break ties between distinct favicon URLs.
Equal best sizes with different resolved hrefs remain conflicts, including different query strings.
Icon comparison uses the complete resolved URL, unlike other URL fields.
No guessed favicon path or image request is added.

## Source locators

Each observation carries the validated final page `URL.href` as `sourceUrl`, not the HTML base URL.
HTML locators use `html:<startOffset>:<endOffset>`.
Offsets index UTF-16 code units in the exact input JavaScript string, not UTF-8 bytes or rendered text.
The start is inclusive. The end is exclusive. `html.slice(startOffset, endOffset)` returns the source element.
Offsets include the complete source element, including attributes and closing tags where present.
CRLF sequences, a leading BOM, and emoji retain their original offsets. No preprocessing rewrites the input.

JSON-LD locators append `;json:<pointer>`, for example `html:0:120;json:/@graph/0/name`.
Slice the exact script element first. Parse only its text content as JSON.
The pointer is relative to that parsed block, not the complete HTML document or a merged graph.
Pointer tokens use JSON Pointer escaping: `~1` represents `/`, and `~0` represents `~`.
Array indexes identify the original array position. Object graph containers retain their original property path.
The pointer identifies the raw source value. Documented text, country, and URL normalization explains any observation difference.
Non-JSON-LD locators omit the JSON suffix and identify the source `meta`, `link`, or anchor element.

## Local evidence

The initial repair keeps local evidence in `.scratch/t3-repair/`.
The regression suite is `apps/agent/test/site-extraction.spec.ts`.
Locator assertions first require the expected observation count, then dereference the JSON pointer within the exact source script.
They compare the source value with the observation after the documented normalization.
