# Offline site target guard

## State

This slice does not enable a live reader.
The source approval list remains frozen and empty.
The public SITE selector remains unavailable.
No environment value changes either condition.

`inspectSiteTarget` rejects invalid origins and listed platforms before any DNS request.
It keeps an exhausted daily budget PENDING.
It refuses every remaining target because public-suffix validation is unavailable.
`siteTargetGuardSelfCheck` reports `failed` with `public_suffix_validation_unavailable`.
This result is available for a later interlock integration.
The shipped interlock retains its existing unavailable-guard hold.

`normalizeSiteTarget` validates syntax only.
Its URL result does not establish company ownership, registrability, source approval, or permission to connect.
Unicode hosts become ASCII IDNA hosts through the URL parser.
One terminal DNS dot is removed.
IP literals, credentials, non-HTTPS schemes, custom ports, paths, queries, fragments, and ambiguous input are refused.
The platform list uses exact host matches and subdomain matches.
A TLD or language never defines a platform exclusion.

## Public-suffix blocker

The agent declares no public-suffix library.
The lock contains transitive `tldts@6.1.86` for another package.
This slice does not import that transitive package, promote it, copy its data, or guess suffixes.
No dependency or lockfile changes occur.

Full platform-list suffix validation and registrable-domain acceptance remain blocked.
They need approval for a declared dependency or a reviewed, maintained public-suffix dataset.
An approval must include private suffixes and wildcard/exception handling.
Until then, `co.uk`, `github.io`, and ordinary company domains all fail target admission.

The cheap configuration check rejects single labels, IP literals, and noncanonical host entries.
An invalid entry adds `blocked_hosts_invalid` to the self-check and refuses connection primitives.
This check is not public-suffix validation.
It does not establish that a multi-label entry such as `co.uk` is a platform domain.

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

The primitive uses mocked `safeFetchTransport` in tests.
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
- The decoded response body is limited to 512 KiB of received bytes.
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

Robots 4xx responses allow the robots stage, including 401, 403, 404, 410, and 429.
This follows the accepted robots contract; page-response handling has a different contract.
Robots 5xx responses and deadline failures produce retryable FAILED decisions.
A robots disallow produces a non-retryable SKIPPED decision.
Unknown transport failures produce retryable FAILED decisions.

## Remaining work

These functions return decisions only.
They do not persist company statuses or owner-visible messages.
No page-read adapter, final-page processing, atomic daily-budget reservation, or production orchestration is added.
Those steps remain blocked on public-suffix validation and the separate reader contract.
A browser reader also requires independent reader-kind binding and demonstrated reader-side platform blocking.
Risk acceptance cannot waive the platform exclusion.
A passing CRM guard cannot authorize a browser read.
