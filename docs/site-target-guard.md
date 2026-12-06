# Offline site target guard

## State

This slice does not enable a live reader.
The source approval list remains frozen and empty.
The public SITE selector remains unavailable.
No environment value changes either condition.

`inspectSiteTarget` checks syntax, its offline self-check, registrability, platform exclusions, and the daily count.
It keeps an exhausted or invalid daily count PENDING.
A passing result returns `outcome: "admitted"`, a normalized target URL, and its registrable domain.
This result proves local domain admission only.
It proves neither company ownership nor permission to connect.
No DNS request, robots request, certificate preflight, or page read occurs.

`siteTargetGuardSelfCheck` validates every configured platform host and executes fixed domain probes from `site-target-config.ts`.
The probes cover ICANN and private suffixes, wildcard rules, exceptions, IDNA, unknown suffixes, and invalid origins.
A failing probe, invalid platform entry, or empty platform list reports a failed self-check.
Target admission stays PENDING on that failure.
The normal live-read interlock consumes this current status before each reader attempt.
A passing self-check does not authorize any URL.
Normal live-read readiness also reports `target_admission_not_wired` unconditionally.
A matching source entry and owner approval cannot remove this blocker.
`siteReaderAccess.read` rechecks readiness and refuses before reader health or page calls.
The test-only fake and offline Crawl4AI paths remain separate.
The offline Crawl4AI seam requires the active Bun test runner before every health or page operation.
It accepts literal loopback bridge origins and synthetic HTTPS `.test` targets only.
Neither test path authorizes a normal live reader.
Full per-URL admission, DNS, robots, and atomic budget reservation remain unwired.
A future integration must enforce those checks at each outbound read before removing this blocker.

`normalizeSiteTarget` validates syntax only.
Its URL result does not establish company ownership, registrability, source approval, or permission to connect.
Unicode hosts become ASCII IDNA hosts through the URL parser.
One terminal DNS dot is removed.
IP literals, credentials, non-HTTPS schemes, custom ports, paths, and ambiguous input are refused.
Nonempty queries and fragments are refused.
Empty query or fragment delimiters are removed from the returned canonical HTTPS origin-root URL.
The platform list uses exact host matches and subdomain matches.
A TLD or language never defines a platform exclusion.

## Public-suffix admission

The agent declares the owner-approved dependency `tldts@6.1.86` directly.
Its bundled suffix data runs locally with `allowPrivateDomains: true`.
No suffix update or lookup uses the network.
Admission requires a registrable domain under an ICANN or private suffix in that pinned dataset.
An unknown suffix fails closed.
This is dataset membership, not a DNS registration or ownership check.

`co.uk`, `github.io`, and wildcard suffix `a.ck` are refused.
`tenant.github.io`, `b.a.ck`, and exception `www.ck` have registrable domains and pass that stage.
A platform exclusion still refuses a matching host or subdomain.
The loader rejects public suffixes, private suffixes, wildcard suffixes, and noncanonical platform entries.
It accepts canonical platform subdomains such as `weixin.qq.com`.
A `.cn` company host passes the same rules as any other company host.
No TLD or language becomes a platform exclusion.

The self-check does not certify the complete target-read pipeline.
Pinned data becomes stale without reviewed dependency updates.

## Tested connection primitives

`siteConnectionAllowed` is a connection-policy primitive, not an admission or approval check.
It requires the same normalized HTTPS origin and excludes configured platform hosts.
It refuses even another subdomain of the same registrable domain.
`isPublicSiteAddress` applies a conservative address filter.
It excludes private, loopback, link-local, shared, multicast, reserved, documentation, and transition ranges.
Some globally usable special-purpose addresses are also refused.
It does not claim an exhaustive dynamic IANA registry classification.

`safeFetch` gains optional target and address policies, manual redirect return, caller cancellation, and transport-error propagation.
Existing callers retain automatic redirects and null-on-error defaults.
DNS rejection, timeout, and empty answers propagate only with `throwOnError`.
Non-public answers and policy refusals still return null without transport.
Opted-in callers retry only recognized connection-error codes across already vetted addresses.
Certificate failures and unrecognized errors never trigger an alternate address for opted-in callers.
Policy evaluation remains outside the transport retry loop.
Legacy callers retain retries for uncoded Error objects, but unknown typed errors stop without another address.
The last connection error propagates after all vetted addresses fail.
A target policy runs before DNS at every hop.
Every resolved address must pass both the existing filter and the additional address policy.
The connection uses a checked IP address with the original Host header and TLS server name.
Cancellation after DNS prevents a later connection.

The shared filter also refuses `64:ff9b::/96`, `2002::/16`, and `2001::/32`.
It refuses `192.0.0.0/24` except the public `.9` and `.10` addresses.
IPv4-mapped addresses use the same IPv4 filter, including those exceptions.
These repairs do not replace the shared filter with the stricter site-only filter.
Network-specific translation prefixes and exhaustive special-purpose registry classification remain outside this repair.

## Robots primitive

`inspectSiteRobots` is an unwired transport primitive.
Only offline tests call it in this slice.
It does not call a page reader or fetch a company page.
Its `allowed` result refers only to robots rules.
It never represents live-read authorization or public-suffix acceptance.
Future orchestration must check source approval and full target admission before calling it.

The primitive uses the isolated Node24 one-shot worker through `fetchStaticRobots`,
not shared `safeFetch` or global fetch. Portable tests mock `siteStaticTransport`.
The same transport retains the original Host/SNI, public-IP pin and TLS checks.
Its robots-only packet adds `resource: "robots"`; no caller headers, CA, proxy,
executable, or larger cap can be supplied in that packet.
It checks every redirect destination before destination DNS or transport.
It rechecks all DNS answers and pins each same-origin hop.
It validates certificates through the transport and never retries plain HTTP.
Known certificate errors produce a non-retryable SKIPPED decision.
The connection-retry code list lives in `packages/db/src/safe-fetch-config.ts`.
DNS failures produce retryable FAILED decisions; non-public answers produce SKIPPED decisions.
Malformed redirect locations produce non-retryable `robots_redirect_invalid` decisions.

Limits live in `site-target-config.ts`:

- One five-second deadline covers DNS, fetches, redirects, and body consumption.
- Three robots redirects are allowed.
- The native uncompressed response body is limited to 512 KiB before decoding or retaining an over-limit chunk.
- Only absent Content-Encoding or one `identity` token is accepted, before status handling; no decompressor exists.
- Successful bodies require `text/plain` with no charset or one UTF-8 charset. Missing, duplicate, HTML, and other media fail closed.
- Bodyless 204/205, redirects, 4xx and 5xx destroy bodies without a reader. Their unused media is not interpreted.
- Other successful 2xx bodies are checked and parsed, never silently replaced with an empty robots file.
- Parent IPC length and decoded-body caps use the robots limit independently of the document reader's two-MiB limit.
- The parser permits at most 16,384 lines and 1,000,000 matcher steps.
- Oversized bodies are cancelled, not truncated into an apparent allow result.
- Invalid UTF-8 produces a refusal.

The rule evaluator covers case-insensitive product-token selection, merged matching groups, and wildcard-group fallback.
Unrelated user-agent values can contain digits, spaces, and product versions without invalidating the file.
Nonstandard values containing the CRM token remain unsupported because their group selection is ambiguous.
It uses case-sensitive path matching, longest matches, and allow-on-equal-length ties.
It supports comments, empty rules, wildcard patterns, terminal anchors, UTF-8, and percent-encoded octets.
It evaluates redirected robots against the original requested path.
It treats `/robots.txt` as implicitly allowed after successful parsing.
It does not cache robots results.

## Deliberate RFC 9309 restrictions

This is not a full RFC-compliance claim.
The reference is RFC 9309, especially sections 2.2 and 2.3.

Section 2.3.1.2 recommends at least five redirects, including redirects across authorities.
This policy permits only three redirects and only the original normalized origin.
Blocked, private, off-origin, credential-bearing, and insecure destinations never receive a follow-up request.
Redirect overflow produces a non-retryable SKIPPED decision.
Malformed rules, unsupported text, and parser limits cause refusal instead of permissive recovery.
Oversized robots documents cause refusal instead of partial parsing.
These restrictions deliberately reduce reads.

Robots 4xx responses allow the robots stage only after transport and Content-Encoding validation.
This includes 401, 403, 404, 410, and 429 with absent encoding or one case-insensitive `identity` token.
This follows the accepted robots contract; page-response handling has a different contract.
Robots 5xx responses produce retryable FAILED decisions only after those same checks, with no immediate retry.
Unsupported encodings on 4xx/5xx fail closed as non-retryable `robots_unsupported` before status handling or body-reader installation.
Unused Content-Type values on accepted 4xx/5xx do not affect status classification.
A robots disallow produces a non-retryable SKIPPED decision.
Apart from accepted 5xx statuses, only DNS errors/empty results and recognized pre-TLS connection failures remain retryable.
Up to three distinct vetted pins may be attempted per hop; all answers are checked first.
After secure-connect, GET may have been sent: resets, partial responses and worker
deadlines are uncertain and cannot authorize another pin or a future blind retry.
Parent deadlines, unknown failures, and invalid IPC also produce non-retryable
`robots_unreachable` SKIPPED decisions. A deadline during DNS is conservatively non-retryable.
Native media/encoding refusals map to `robots_unsupported`; body overflow maps to
`robots_limit`. Rule evaluation remains unchanged; encoded 4xx/5xx no longer reach the inherited status decisions.

Synthetic Node24 TLS/resource evidence and limitations are described in
`site-static-reader.md` and `/opt/data/artifacts/crm-crawl4ai/s3-robots-transport/REPORT.md`.
This transport repair does not supply atomic budget or final-URL authorization.

## Remaining work

These functions return decisions only.
They do not persist company statuses or owner-visible messages.
The separate offline page-read adapter uses local mocks only. See `site-crawl4ai-reader.md`.
Live final-page processing, atomic daily-budget reservation, and production orchestration remain unwired.
A browser reader also requires independent reader-kind binding and demonstrated reader-side platform blocking.
Risk acceptance cannot waive the platform exclusion.
A passing CRM guard cannot authorize a browser read.
