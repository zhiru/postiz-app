# Mali compatibility port

The original evaluation was based on PostQueen v3.6.179. The isolated approval pilot uses upstream v3.6.204 at `d53b862d064c` plus the changes from the four Mali commits ending in `eda1fec633`. The compatibility API and Instagram worker activities are opt-in with `MALI_COMPATIBILITY_PORT=true`. Use a dedicated database, Redis instance and Temporal namespace for evaluation. Do not point this build at a live Mali database or live webhooks.

## Scope

- Profiles keep Mali IDs and memberships. The scoped endpoints use the session organization and a validated `showprofile` header or cookie. In compatibility mode, ordinary workspace members cannot use private routes without profile scoping.
- The compatibility API exposes `/profiles`, `/flows`, `/automations` and `/integrations/neuraltalk`. The rail opens Perfis, Automações and NeuralTalk. Profile selection is local to the browser tab. Comment and story-reply automations have a wizard, visual editor and execution history. The comment inbox and media aliases are profile scoped. Automatic story repost is a separate capability and is outside this port.
- NeuralTalk has a profile-scoped composer, scheduler and per-recipient history. Its dedicated workflow passes only scope, post ID and scheduled time to Temporal. It uses the existing durable delivery receipts and leaves uncertain sends reserved. NeuralTalk posts are handled on the dedicated screen. Attachments must come from the selected profile and be reachable over public HTTPS for the real provider.
- The language picker offers Portuguese (Brazil) alongside Portuguese. It combines the Mali catalog with the existing PostQueen strings and uses the configured language fallback for keys outside the translated catalog.
- Legacy Mali token ciphertext can be read alongside PostQueen ciphertext. Bulk token rewrites are disabled in compatibility mode. Set the original Mali encryption key only when validating a controlled copy of existing records.
- Legacy metrics remain in `PostMetricSnapshot`. PostQueen's daily metrics use `PostQueenDailyPostMetric`. The normal schema command refuses destructive changes.

## Isolated verification

1. Build the backend and orchestrator with a generated Prisma client.
2. Create a disposable PostgreSQL database and Temporal server on a private network without external credentials. Register the text search attribute `organizationId` on the test namespace.
3. Exercise two organizations, two profiles and a viewer-only membership. Verify access denial across profiles and the absence of credentials from profile and NeuralTalk responses.
4. Simulate a signed Instagram comment against a graph with trigger and delay only. Verify Temporal completion, execution history and idempotency when the same comment is sent twice.
5. Use fictional NeuralTalk accounts and an in-memory transport double. Verify connection persistence, encryption and recipient statuses. Use no live posting endpoint.
6. Generate a schema diff from the existing Mali schema to this branch. Check for destructive DDL and apply it only to disposable test data. Existing orders, profiles, flows, connections and history need staged wider acceptance before a production migration.

## Local preview

The isolated preview uses its own database, Redis and Temporal server. It sets `MALI_COMPATIBILITY_PORT=true`, `MALI_NEURALTALK_SIMULATION=true` and `MALI_AUTOMATION_SIMULATION=true`. The Docker network is internal. The NeuralTalk simulator rejects all but the fictional connection and never invokes the external transport. The Instagram media fixture is available only for the explicitly seeded fictional channel.

- Select **Settings → Language → Português (Brasil)** and verify the language persists after reload.
- Create a second profile, switch profiles and verify the Instagram channel and automation history do not follow it.
- Open the seeded comment automation to inspect a signed fictional execution. In the creation wizard, select the fictitious Instagram channel, open the post chooser and save in paused mode.
- Select **NeuralTalk → Simulate delivery** with a fictional contact and group. Verify two confirmed receipts, including one run with a future schedule. Replay the same request ID and verify there is still only one workflow and one receipt per target.

## Mobile approval pilot on 3.6.204

### Unreleased

The opt-in studio adds draft review, brand and persona settings, repost rules,
Instagram simulation, imported posts, comment review, reports, service status,
credentials, team access and channel management. The compatibility API still
checks organization, profile and role. This branch does not migrate production
or grant permission to publish.

The isolated pilot has seven services. Only the gateway is reachable through
the HTTPS reverse proxy. The backend, frontend, PostgreSQL, Redis, Temporal
and an offline worker stay on internal networks. The worker excludes social
providers and clipping. Keep the network isolation even with simulation flags
enabled. Use test media, test accounts and synthetic channels only. Leave
SMTP, real webhooks, platform credentials and production data out.

A review is attached to the selected draft. The backend checks membership,
profile, batch, simulated channel, state and revision. Reviewing a draft and
editing its caption do not enqueue a publication. A proposed time is metadata.
Imported demo entries can appear as published history without any delivery.
Do not enable account purge for the compatibility database.

### Operating the isolated deployment

1. Copy `ops/mali-pilot/compose.yaml` to a private release root. Use a distinct
   Compose project for each stack. Keep the environment, database and media
   out of Git. Configure `PILOT_ORIGIN` as the exact HTTPS origin without a
   trailing slash, `PILOT_DB` as `postqueen_qa` or `postqueen_hml`,
   `PILOT_PROFILE` as a UUID, `PILOT_BATCH` with an `hml-` prefix, and
   `PILOT_CACHE` and `PILOT_NAMESPACE` for the isolated services. Generate
   fresh secrets for `PILOT_DB_PASSWORD` (URL-safe), `PILOT_JWT` and `PILOT_KEY`.
   Set `PILOT_REVIEWERS` to exactly two unique comma-separated lowercase
   aliases. The first reviewer owns the sample profile and the second manages it.
2. Use Node 26 and the frozen pnpm lockfile. Generate Prisma and build the
   backend and orchestrator. Run `bash ops/mali-pilot/build-web` with the same
   origin. The full studio uses `NEXT_PUBLIC_MALI_STUDIO=true` and
   `NEXT_PUBLIC_MALI_PILOT=false`. Server pilot and simulation flags stay on.
   Keep the schema, generated client, compiled code and static assets together.
3. Follow the relative bind sources in Compose. Supply the application tree in
   `release/app`, the frontend's `.next` output in `release/web`, the compiled
   orchestrator in `release/worker`, and the pilot JS, HTML and CSS files in
   `release/studio`. Provide private comparison assets in `comparativo`.
   Prepare the data directories and place seven numbered JPEGs (`01.jpg`
   through `07.jpg`), `reel.mp4` and `capa.jpg` in `data/media/pilot`.
   Confirm all three networks are internal and no host ports are published.
4. Initialize only an empty QA or HML database with the matching Prisma
   schema. Never accept data loss. Supply sample captions as `carrossel.txt`
   and `reel.txt` inside `release/studio/fixture` for the seed only. Feed a
   private JSON object mapping each alias to its bcrypt hash on standard
   input to `docker compose exec -T backend node ops/mali-pilot/seed.cjs seed`.
   The seed refuses a nonempty database. Run without the final `seed` to
   verify the initial two drafts before importing any demo history.
5. Proxy HTTPS to the gateway on port 8080. Preserve the request origin and
   reject cross-origin writes. Verify unauthenticated requests are denied,
   then check login, media byte ranges, calendar and both reviewers. Exercise
   edits, stale decisions and approval simulations in disposable QA only.
   Sessions are held in the gateway. Feedback persists in PostgreSQL.
6. Back up the isolated database before schema changes. To roll back a UI
   release, restore the previous compatible frontend bind and configuration,
   then recreate only the frontend. Verify the build ID, assets, sign-in and
   access controls. Keep the database and media volumes intact.
