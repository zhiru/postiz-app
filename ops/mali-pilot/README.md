# Pilot account reads

The base Compose stack stays offline. The optional `compose.reader.yaml` overlay grants outbound access only to a separate reader. It has no HTTP port, database connection or job queue. The backend sees a Unix socket and never receives provider credentials. Keep publishing and automation workers disabled. Never place live grants in the pilot application database.

## Active brand in the workspace

In compatibility mode the brand belongs to the tab. Only the profile picker and
workspace administration need the full list of accessible profiles. Until a
profile is resolved, the dashboard must not load its channels or content. The
gateway refuses a missing selection on brand routes. The API verifies membership
and organization before binding the profile to a request. Existing workspace
administrator checks still apply. Workers and public review links keep their own
authorization paths.

Deploy the gateway, API and web build together. Keep the previous artifacts as a
set for rollback. Restarting the pilot gateway expires its in-memory sessions.
After signing in again, check two brands in separate tabs and an empty brand.
Switch on the post list and verify the date stays, the old filters disappear,
and a post from the previous brand is unavailable. Check the channel list,
calendar, approval list and media library in each tab. A cached tab missing a
selection must be reloaded. Do not send a test publication.

The notification stream requests a refresh of the selected brand's inbox.
Workspace notifications without an attributed profile are omitted from that
inbox. The upstream last-read timestamp is still per user. Review attribution
of background notifications before enabling production workers.

## Deployment

1. Use an isolated pilot project with only approved test users. Match the backend and reader user IDs. Set the same Compose project name for the base file and override.
2. Install `reader.cjs` as `release/reader.cjs` under the deployment root. Keep that root outside any public web directory. Under its private, access-controlled `private/connection-read` directory, provision `reader.key` and `accounts.safe` as read-only files for the reader. Create an empty `run` directory accessible only to the reader and backend user. Never commit these files, log their contents or expose them in container environment variables.
3. The trusted provisioner should verify provider ownership first. Enroll only the required provider fields per account, indexed by the pilot organization, profile and channel IDs. Use a fresh 32-byte deployment key and an authenticated AES-256-GCM envelope. The file contains a 12-byte random nonce, the encrypted UTF-8 JSON array and the 16-byte tag. The associated data is `pilot/read/v1`. See the synthetic test in `reader.spec.cjs`. Use independent test grants where possible. Do not copy the source application's encryption key.
4. Validate the merged configuration and mounts before enabling the overlay. Only the reader joins the outbound network. Never put another application on it. The socket directory is mounted read-only by the backend. Preserve read-only mounts for both credential files. Deploy the matching frontend, backend and reader together.
5. Run `node --test ops/mali-pilot/reader.spec.cjs` and the studio tests. Check access as a manager, reject a mismatched brand and verify the publication queues remain idle. The local readiness check never contacts a provider.

## Operation

Managers explicitly request an account read. Each connection is enrolled for exactly one brand. Returned values are limited to status, timestamps and numeric counts. The reader uses fixed endpoints and returns no captions, inbox contents or business locations. Google can obtain a short-lived access token via the OAuth token endpoint. No other refresh flow is enabled. Incomplete connections can verify the account without selecting a business or social profile. Expired grants remain disconnected until separately authorized.

For a Google Business Profile, keep the verified Google user ID in `subject`. Enroll the selected business location's numeric ID as a string in `location` only after confirming the owner and brand. A successful identity lookup alone leaves the record in setup. With a selection, the reader checks the exact resource name using the Business Information API. No location details are returned.

For TikTok, use a separate sandbox with only `user.info.basic`, `user.info.profile` and `user.info.stats`. Verify the account with that sandbox before enrolling it. Set `provider` to `tiktok`, `subject` to the sandbox's open ID, `username` to the expected handle without @, `token` to the sandbox access grant and `expiresAt` to the UTC expiry in Unix milliseconds. Open IDs are app-specific. Never reuse a shared refresh grant. The reader requests only profile identity and counters. Enroll a new grant after expiry.

The reader coalesces concurrent checks. It caches normal results for two minutes, rate limits for fifteen minutes and paid requests for a day in memory. X lookups require explicit confirmation when there is no cached result. Recreating the reader clears this cache. Never use a paid connection for automated probes.

For a credential change, replace the encrypted manifest and key together through the trusted provisioner and recreate the reader. To disable network reads, return to the base Compose configuration, recreate only the backend without the socket, then stop the isolated reader. Do not revoke shared credentials. Local media and simulated reviews work independently of the reader.

## Public sign-in help

Ship `public-info.cjs` and `robots.txt` alongside `gateway.cjs` and `login.html` in the gateway
directory. The read-only routes `/como-entrar`, `/privacidade` and
`/exclusao-de-dados` contain no identity data or scripts. Verify GET and HEAD
from outside the application, including after a sign-in. Use the deletion page
only as a **data deletion instructions URL**. A signed callback for a shared
provider is a separate integration. Never point its webhook at this page.

The public HTTPS host may intercept `/robots.txt` before it reaches the
gateway. In that case serve this same file with HTTP 200 as `text/plain`
at that host only. Keep the shared crawler policy intact. Only
`facebookexternalhit` can crawl the two exact notice paths, with or
without a trailing slash. Keep the wildcard group closed. This is a
crawler preference, never an access control. Return identical notice
content to visitors and validators. Never use the user agent to grant
a session, API access, or media access.

If Apache adds a site-wide `X-Robots-Tag`, include `meta-notices.conf`
only in this pilot's TLS virtual host, after the default header rules.
It removes both copies of the indexing hint for the validator's GET and
HEAD requests to the two notices without a query string. Keep all
authentication, cache and content security rules in place. Validate the
configuration before a graceful reload. Compare the response bodies with
and without the validator user agent. Only the validator should receive
the notices without the indexing hint. Check that the hint remains on
query strings, nested paths and sign-in pages, and for other agents.
To roll back, remove the include and restore the host's prior robots policy.

Compare the served file with the versioned copy after every host change.
Check the notices in Meta's Sharing Debugger and the actual deletion URL
field separately. A 200 in the origin log does not prove acceptance.
Confirm that signed-out pilot routes still require authentication.

## Optional sign-in with existing identities

Keep the two original pilot member IDs and role assignments. For email sign-in,
set PILOT_EMAIL_MAP on the gateway to the path of a private, read-only JSON file
mapping each configured reviewer alias to the corresponding lowercase email.
The default without that file is the original fixture-only login. Import local
password verifiers through a trusted operator on the host. Keep provider
identities attached to the matching account. Do not copy sessions or admin flags.

For Google sign-in, register the public HTTPS origin in the web client. Configure
PILOT_GOOGLE_CLIENT_ID with its public identifier on the gateway and backend,
PILOT_GOOGLE_REVIEWER with the existing pilot user ID on the backend, and
PILOT_GOOGLE_CERTS=true on the isolated reader. Keep the account reader, local
studio and simulation switches enabled. The reader retrieves public signing
certificates only for this flow. The backend validates the Google signature,
audience, issuer, expiry, one-time challenge, verified email and existing subject.
It never creates accounts. The Google script runs on a dedicated page separate
from the password form. Verify individual logins and the original roles, keep
registration closed, and confirm the queues remain empty before switching hosts.

## Optional single sign-on

Apply `compose.sso.yaml` after the reader overlay. The base stack keeps its existing sign-in methods. Install `sso.cjs` next to the gateway in the release directory and update the reader and API together. Register the public web client `mali-posts` with the issuer `https://login.grupomali.com.br/` and the one exact redirect URI `https://posts.grupomali.com.br/entrar/mali/retorno`. Require authorization code, PKCE S256, form_post and scopes `openid email`. Leave registration and social publishing disabled.

The private file `private/sso-members.json` must be readable only by the backend account. Each array entry contains the exact issuer subject in `sub`, lower-case verified workspace address in `email`, existing pilot ID in `userId` and lower-case local address in `localEmail`. Confirm both identities and the intended owner before enrollment. Replace the binding and recreate the backend when the user changes. An unbound, deactivated, elevated or deleted user cannot enter. Changing an email requires a new review. The gateway never receives the provider tokens. Its five-minute challenge, cookie and intended destination are tied to the initiating browser. Sessions live in gateway memory. Recreating it signs reviewers out.

The reader permits one additional socket operation for this flow, `POST /identity/exchange`. Only the fixed issuer can receive the authorization code and verifier. The reader checks the ID token against the issuer's signing keys and requires a matching verified subject from UserInfo. For a first login use Workspace and link secondary providers from the SSO account page. Login grants no social publishing rights.

Run `node --test ops/mali-pilot/*.spec.cjs` and `pnpm exec tsx --test apps/backend/src/api/routes/pilot-google.spec.ts`. Verify the correct brand is retained, a missing browser cookie and replay fail, manual login remains available, and queues stay empty. To roll back, remove the SSO overlay and recreate just the reader, backend and gateway using the previous release. Keep the original domain and publishing controls in place.

## Preparing a second reviewer

`prepare_binding.py` is an offline check for an operator who already has
a verified corporate identity and an approved, existing pilot member.
Use the fixture in `test_binding.py` for the record shape. Provide the
operator-approved address, authorized domains, active members, verified
identities, and current mapping through private pipes. The result is a
candidate for review only. It is not installed automatically. Do not
log either snapshot, put identities in the repository, or expose the
helper as an HTTP endpoint. Run `python3 -B -m unittest test_binding.py`
from this directory using synthetic data.

## Production photo Stories

The workspace can run in production while its generic worker stays limited
to local media. Use `MALI_PRODUCTION=true` with `build-web`. Merge
`compose.stories.yaml` after the workspace overlays, pointing the gateway,
backend and frontend at the matching build. Reuse the existing internal
workspace identity and storage settings. Keep registration closed. The
workspace API and web service run with `MALI_PILOT=false`. The offline
worker, automation tests and NeuralTalk simulation have no delivery rights.

Provision a dedicated publisher envelope, a distinct reader envelope, two
empty socket directories and a durable, private journal. All use the
service UID, directories 0700, secrets 0400. `STORY_PRIVATE` contains the
requests, assets and send directories, delivery.key and delivery.safe.
`STORY_JOURNAL` must persist across releases. Never put it into an image.
`STORY_CODE` contains story-publisher.cjs, instagram-feed.cjs and reader.cjs. Regenerate the
reader's mounts to point at its separate reader.key and reader.safe.
Install `provision-stories.cjs` adjacent to the trusted connection-reader.cjs.
Supply a reviewed policy via a private pipe. The live array binds org,
profile, channel, username and operators. The review list contains the
test identities to exclude. Provisioning returns two private sets in
delivery and reader order, each containing a base64 key, envelope and
account count. Use only a protected operator pipe. Never log the result.
Keep the review user disabled and separate until an explicit review.

In the selected brand, open Instagram Stories, choose a vertical photo,
check the username, then review and confirm publication. No schedule or
review decision can trigger a Story. The API reads only brand-owned local
images. The gateway can read only an ephemeral random JPEG during
processing. The publisher is the only service with outbound delivery.
The Story endpoint accepts a single photo without captions, URLs or tokens.
The publisher locks the image per Instagram identity on disk before the
single publish operation. A matching receipt can be reconciled without
another publish. An ambiguous response must be checked against active
Stories and the private journal. Never clear a lock to retry a live post.

For rollback, block the sender, preserve the journal, restore the prior
web/API/gateway/reader combination and check identities and queue counts.
Do not restore an old database over live changes or resend existing posts.
An Instagram publication already confirmed is independent of a rollback.
Run the socket specs, API access tests and production build before enabling
the new button. Confirm the public page requires sign-in and inactive
temporary media return 404.

## Instagram feed and scheduled delivery

The existing composer uses the authenticated `/studio/instagram` endpoint.
Only a currently authorized manager or owner with workspace admin access
and an explicit channel/operator match in the delivery vault can submit.
An account marked `feedOnly: true` is not available for Stories. Do not
enroll test, duplicate, disabled or review accounts. Do not copy credentials
to the application database. Keep the original provider queues disabled.

Set `MALI_INSTAGRAM_DELIVERY=true` for the matching gateway, API and
publisher only after checking the live accounts, storage, receipt journal
and pending jobs. Bind the same private `send` directory writable for the
API and read-only for the publisher. Never serve it as public storage.
Use one Instagram channel at a time. A picture, up to twenty ordered carousel
items or a single MP4 Reel can go out immediately or at a future UTC time.
The sender checks the selected account and quota. The public proxy can
only stream a short-lived, opaque JPEG or MP4 URL during the transaction.
The regular Story workflow remains independent.

A specific confirmation creates a QUEUE row using a server-owned
`ig1:pending:` publish claim. It binds the user, brand, destination,
content, files, slot and request. No database migration, automatic promotion
of drafts, wholesale replay or change to the upstream workflows is needed.
A five-second poll claims only these rows and rechecks the actor, channel,
media and approval state. Scheduled posts can be moved or returned to drafts
before the claim is taken. An active client approval requires the reviewed
version. A changed version needs a new approval. No link approves a send
by itself. Other channels remain on their existing paths.

Check the calendar, receipt and account after an error. A missing response
after submission is a manual reconciliation case. Retain all journal files.
Use the intent stored immediately after `ig1:uncertain:` with the account subject
to locate the private journal record by SHA-256 of subject, colon and intent.
Never clear an uncertain claim or retry a timed-out publication blindly.
An interrupted sender is flagged after twelve minutes. A publication
over fifteen minutes late is flagged for a new decision. For maintenance
stop taking new submissions, wait for in-flight claims to settle and retain
both the database and the private journal. Disable the delivery switch
on all three services before restoring a previous release.

## Optional studio channels and MCP

See the [Mali Posts deployment guide](../../docs/operations/RUNBOOK-release.md).
The [channel overlay](compose.channels.yaml) targets a prepared production
studio with a reader. Keep the base pilot isolated. The overlay requires a
sealed account registry, two separate private socket directories and the
Instagram signing secret. Mount read-only inputs. The API uses the read
socket. Only the restricted worker uses the delivery socket. The publisher
for feed and Stories remains separate. Existing paused flows stay paused.

The connector adds a second socket to the channel reader for scoped Instagram
operations. Prepare a separate private `mcp-providers` directory owned by the
service user (mode 0700). Mount it read-only in the API. Only the media service
may write there. Install the compiled API in `release/api` and the reviewed
scripts in `release/studio`. Include `studio-outlet.cjs`, `studio-social.cjs`
and `studio-web.cjs`. Keep the media service off the data network, with no
database credentials, channel registry, uploads, TCP listeners or public ports.
Its Unix socket and the channel MCP socket both answer `GET /ready` with 204.
The existing read and delivery sockets still answer 200. Keep the five
`MALI_MCP_*` action flags in the overlay off. Check the actual service
configuration and the authenticated tool list before accepting a release.

Run the fixture from the repository root, with the compiled backend, generated
Prisma client, FFmpeg, ffprobe and an isolated test database. Use the project's
[database safety checks](../../docs/policies/test-database-safety.md).
The fixture requires a disposable localhost PostgreSQL database ending in
`_test` with the current schema. It inserts synthetic rows. Keep the processes
off external networks, use an isolated temporary directory and inject
`DATABASE_URL` only for that fixture. Run `MALI_FIXTURE_ONLY=true node ops/mali-pilot/verify-mcp.cjs`
and `node --test ops/mali-pilot/*.spec.cjs`. The tests bind loopback and Unix
sockets, simulate upstream responses and do not require a provider key.

For OAuth clients migrated from another installation, set
`MALI_MCP_LEGACY_ORIGIN` on the reader to that trusted HTTPS origin, without
a path. Keep revocation checks active there while imported grants depend on
it. See [the connector contract](../../docs/integrations/INTEGRATION-chatgpt.md)
and [negative checks](../../docs/operations/RUNBOOK-diagnostics.md).

### Optional transition utilities

Read the [transition runbook](../../docs/operations/RUNBOOK-transition.md)
before selecting any overlay. The default stack does not change ownership
of collectors or retire imported grants. A private index is required for
shared links. Provider reconnection writes a sealed candidate only. Keep
the live vault outside that service. Use the isolated fixtures for tests.
Configuration generation, deployment, user consent and retirement of the
old service are separate actions.
