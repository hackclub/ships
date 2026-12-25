# Ships API v2

Status: phases 1 to 3 are built as of 2026-12-24, but not deployed. `config/openapi/v2.yml` has the exact fields and parameters.

v2 lives at `/api/v2/` next to v1. It covers what v1 does today, plus duplicate checking from [Manifest](https://github.com/hackclub/manifest), and search, user profiles, filtering and fines from [Otter](https://github.com/ImShyMike/otter). The goal is that both could run as thin clients of this API, or not need to exist.

v2 only returns data that is already public through v1, Otter or HCB. The exceptions are a user's own email and mentions, which only they can see.

Numbers below come from the live v1 `ysws_entries` response (last 3 months, 17,866 entries) on 2026-12-24.

## What v1 gets wrong

- Missing values are the string `"null"`. Otter ships custom deserializers to undo this.
- There is no pagination. The options are 3 months of data or all of it, and all of it is a 29 MB gzipped download. An uncached 3-month request took 12.8 seconds.
- There is no way to ask what changed, so Otter downloads the full export every 3 hours.
- `screenshot_url` is a signed Airtable URL that expires in about 2 hours.
- The same field has different types in different endpoints. `approved_at` is a Unix integer in `ysws_entries` and an ISO string in `me`; `id` is an Airtable ID in one and a database ID in another.
- `country` mixes codes and names: 2,584 entries say `US` and 2,012 say `United States`.
- Rate limits are invisible until the 429, and unknown paths return an HTML 404.
- Browsers on other origins can't call it, because there are no CORS headers.
- The docs page is written by hand and has drifted. It lists `heard_through`, which the API doesn't return, and a 5 minute cache that is really 10.

## Resources

| Resource | What it is | ID |
| --- | --- | --- |
| ship | One approved submission to one program | Airtable record ID |
| program | A YSWS program | Slug of its name, like `high-seas` |
| user | A person, by Slack ID or GitHub username | Slack ID |
| fine | A transaction on the public HCB fines ledger | HCB transaction ID |

Ship IDs are the `rec...` ones that v1, Otter and Manifest already use, so existing data lines up with v2. Programs use a slug because the sync only gets their name, so renaming a program changes its ID.

A project can be shipped more than once. In the last 3 months 2,254 projects have more than one ship, and 82 went to more than one program. There is no separate project resource; ships of the same codebase share a `canonical_code_url`.

### Ship

```json
{
  "id": "recXXXXXXXXXXXXXX",
  "name": "cool-thing",
  "description": "A thing that is cool",
  "program": { "id": "stardance", "name": "Stardance" },
  "code_url": "https://github.com/acme/cool-thing",
  "canonical_code_url": "github.com/acme/cool-thing",
  "demo_url": "https://cool-thing.example.com",
  "archive": { "code_url": null, "demo_url": null },
  "screenshots": [
    { "url": "https://ships.hackclub.com/api/v2/ships/recXXXXXXXXXXXXXX/screenshots/0", "width": 1280, "height": 720 }
  ],
  "author": {
    "display_name": "Ada",
    "slack_id": "U012ABCDEF",
    "github_username": "acme",
    "github_username_source": "code_url"
  },
  "country": { "code": "US", "name": "United States" },
  "hours": 12.5,
  "github_stars": 3,
  "approved_at": "2026-12-20T00:00:00Z",
  "created_at": "2026-12-20T03:00:00Z",
  "updated_at": "2026-12-21T03:00:00Z"
}
```

- `github_username_source` is `airtable` or `code_url`. About half of recent entries have no username in Airtable, so we infer it from the repo owner like Otter does. The owner isn't always the author (`hackclub/sprig`), so clients need to know which one they got.
- `hours` is a float and comes from Airtable's `Hours Spent`, which already includes any override. Airtable sends it as a list when it is the program's default, so the sync unwraps it.
- `screenshots[].url` is permanent and redirects to a fresh Airtable URL. `?size=small|large|full` picks an Airtable thumbnail. We store attachment metadata, never files.
- Email, address, coordinates and hours justification are never returned.

## Conventions

- Every success body is `{ "data": ... }`. Lists add `"pagination"`.
- Missing values are `null`, and every documented key is always present.
- Timestamps are ISO 8601 in UTC. Keys are `snake_case`.
- Unknown query parameters are a 400, so a typo in a filter can't silently return everything.
- CORS allows any origin, without credentials.
- `ETag` is set on every GET.

### Pagination

Cursor based: `?limit=50&cursor=...`, with a maximum limit of 100.

```json
{ "data": [], "pagination": { "next_cursor": "eyJ...", "has_more": true } }
```

There is no total count on lists, because counting is slow and `/stats` has the totals. Search is the exception.

### Errors

Every error is JSON, including 404s for unknown paths and 429s.

```json
{
  "error": {
    "code": "invalid_parameter",
    "message": "limit must be between 1 and 100",
    "param": "limit",
    "request_id": "6aee0e57-ec68-4be4-9730-88f982f1fb6f"
  }
}
```

`code` is stable and safe to match on; `message` can change. Codes: `invalid_parameter` (400), `unauthenticated` (401), `forbidden` (403), `not_found` (404), `validation_failed` (422), `rate_limited` (429), `internal` (500), `unavailable` (503).

## Endpoints

Auth is "none" for public and "key" for any API key.

### Ships

| Endpoint | Auth | Notes |
| --- | --- | --- |
| `GET /ships` | none | Newest first |
| `GET /ships/:id` | none | |
| `GET /ships/:id/screenshots/:index` | none | 302 to Airtable |
| `GET /ships/:id/mentions` | key | Online mentions, own ships only. 503 with `Retry-After` while they load |
| `GET /ships/changes` | none | Created, updated and removed ships since a cursor |

Filters on `GET /ships`: `program`, `country`, `slack_id`, `github_username`, `code_host`, `approved_at`, `updated_at`, `hours`, `github_stars`, `has_demo`, `has_screenshot`. Ranges use suffixes, as in `?hours[gte]=10&approved_at[lt]=2026-12-01`. Repeating a value with commas means "any of", and a leading `-` on `program` excludes it: `?program=-Boba Drops` replaces `boba=false`. Sort with `sort=approved_at|hours|github_stars|updated_at` and `order=asc|desc`.

This replaces Otter's `POST /query` for everything except substring matching on arbitrary fields, which `/search` covers. A GET can be linked and cached.

`GET /ships/changes` is how mirrors stay current:

```json
{
  "data": [
    { "type": "upsert", "id": "recXXXXXXXXXXXXXX", "ship": { "id": "recXXXXXXXXXXXXXX" } },
    { "type": "remove", "id": "recZZZZZZZZZZZZZZ" }
  ],
  "pagination": { "next_cursor": "eyJ...", "has_more": false }
}
```

The cursor is always returned, even at the end, so a client stores it and asks again later. (`ship` is shortened here; it is the full object.)

### Has this already been shipped?

| Endpoint | Auth | Notes |
| --- | --- | --- |
| `GET /ships/lookup?code_url=` | none | One URL |
| `POST /ships/lookup` | key | Up to 100 `code_urls`, results in the same order |

```json
{
  "data": {
    "code_url": "https://github.com/Acme/cool-thing.git",
    "canonical_code_url": "github.com/acme/cool-thing",
    "exists": true,
    "ships": [],
    "related": [],
    "synced_at": "2026-12-24T15:00:00Z"
  }
}
```

`ships` holds every full ship with that canonical URL, in any program. `related` holds ships from the same repo at a different path (up to 20), which don't count towards `exists`. A URL we have never seen is a 200 with `exists: false`, because "no" is a normal answer here.

`synced_at` says how fresh the answer is. Manifest asks Airtable on every lookup, but if that request fails it logs a warning and answers from its local copy, so a caller can't tell a stale "not found" from a real one.

Only approved projects are in the database, so this can't see a project that is still under review somewhere else. Manifest's drafts exist for that case, and v2 leaves them out on purpose: nobody uses them, and there is no claiming or reserving a project.

### Search

| Endpoint | Auth | Notes |
| --- | --- | --- |
| `GET /search?q=` | none | Ranked ships, takes every `/ships` filter |
| `GET /autocomplete?q=&type=user\|program\|project` | none | Up to 25 suggestions |

Search combines Postgres full text search and `pg_trgm` for typos, over name, description, program, author and repo. Each result is a ship plus `score`. Pages are numbered (`page`, `per_page`, `total`), because ranked results don't have a stable cursor. `user:` and `slack:` inside `q` work as they do in Otter.

Otter also does semantic search with pgvector. That is left for phase 4 behind `semantic=true`, using a hosted embedding API: the production pod has 2 GB of memory shared between web and jobs, and it was OOM-killed repeatedly this week, so a local model is out.

### Users, programs and stats

| Endpoint | Auth | Notes |
| --- | --- | --- |
| `GET /users/:slack_id` | none | Profile and totals |
| `GET /users/lookup?github_username=` | none | Same body |
| `GET /users/:slack_id/ships` | none | Paginated |
| `GET /programs` | none | With ship, hour and shipper totals |
| `GET /programs/:id` | none | Adds country breakdown |
| `GET /stats` | none | Totals, by program, by country |
| `GET /stats/timeseries` | none | `interval=day\|week\|month`, optional `program` |
| `GET /status` | none | Last sync time and ship count |

We only know a Slack ID for people who have signed in to Ships, which is 2,214 of the 17,866 recent entries. Most profiles will only be reachable by GitHub username. When a username maps to more than one Slack account, the response sets `ambiguous: true` and lists them, as Otter does.

### Fines

`GET /fines`, no auth, paginated, with `program` and `date` filters. This is API only, with no page on the site.

```json
{
  "id": "txn_a8HVem9",
  "amount_cents": -5950,
  "program": { "id": "expedition", "name": "Expedition" },
  "memo": "Transfer from Fines to YSWS - Expedition",
  "date": "2026-12-17",
  "possible_ships": []
}
```

An hourly job reads the public HCB ledger Otter uses (`org_NOuVez`). Fines are charged to programs, not people. A negative amount is money going back to a program.

- `program` is worked out from the memo, which is typed by hand, so it is `null` when nothing matches. Otter keeps a list of 10 aliases for this, and we need one too.
- `possible_ships` lists ships of that program removed within a day of the fine. That is a guess, as it is in Otter, so the name says so.
- HCB also returns who made each transfer. We don't pass that on.

### Me and webhooks

| Endpoint | Auth | Notes |
| --- | --- | --- |
| `GET /me` | key | Profile, scopes, and own email |
| `GET /me/ships` | key | |
| `GET /webhooks`, `POST /webhooks` | key | |
| `GET`, `PATCH`, `DELETE /webhooks/:id` | key | |
| `GET /webhooks/:id/deliveries` | key | Last 7 days, with response codes |
| `POST /webhooks/:id/test` | key | Sends a `ping` |

Events are `ship.approved`, `ship.updated` and `ship.removed`, with `scope` set to `mine` or `all` and an optional `program` filter. A webhook has either a `url` or `slack_dm: true`, which sends the owner a Slack DM and only works with `mine`. Events fire from the sync's change detection, about 90 seconds after a change. If one run finds more than 2,000 changes, webhooks with the scope `all` are skipped for that run, so a bulk edit can't flood them; `/ships/changes` still has everything. v1 webhooks depend on Airtable calling `/webhooks/airtable`, and `todo.md` still lists that setup as not done.

Deliveries carry `Ships-Event`, `Ships-Delivery` and `Ships-Signature: t=TIME,v1=SIGNATURE`, an HMAC-SHA256 over `TIME.BODY`. Failures are retried 6 times over about a day. URLs must be `https` and must not resolve to a private address, checked when saving and again at delivery. v1 webhooks have had the same address check since 2026-12-24.

### Bulk export

`GET /exports/ships.ndjson.gz` returns every approved ship, one JSON object per line, rebuilt after each sync. A client loads it once, then follows `/ships/changes` using the cursor in the `X-Changes-Cursor` header.

## Authentication

Reads are public. Webhooks, batch lookups and personal data need `Authorization: Bearer ships_...`.

- Users can have several keys, each with a name, scopes, an optional expiry and `last_used_at`.
- Only a SHA-256 digest is stored, and the key is shown once. v1 stores its one key per user in plaintext.
- Scopes are `read` and `webhooks`.
- v2 ignores session cookies. v1 keys don't work on v2.

## Rate limits

| Bucket | Anonymous, per IP | Key, per user |
| --- | --- | --- |
| Default | 60/min | 600/min |
| Search and autocomplete | 30/min | 120/min |
| Exports | 10/hour | 10/hour |

600 is Manifest's current lookup limit. The rest are guesses to adjust once we have traffic.

Every rate limited response carries GitHub's header names:

```
X-RateLimit-Limit: 600
X-RateLimit-Remaining: 597
X-RateLimit-Reset: 1798124940
X-RateLimit-Resource: default
```

A 429 adds `Retry-After` in seconds and the normal error body. Each request counts against one bucket only.

Implementation, in `config/initializers/rack_attack.rb`:

- Rack::Attack puts its counters in `rack.attack.throttle_data`. A small middleware outside it turns those into headers, so 404s and 429s get them too.
- An unknown key counts against the IP. Bucketing on the raw header would let anyone reset their limit by sending a new random key.
- `cloudflare-rails` makes `req.ip` the visitor's address when the nearest proxy is Cloudflare. Today it changes nothing: on 2026-12-24 none of 158 logged production requests had a Cloudflare address, so our ingress already passes on the real one. It covers us if that changes.
- Don't add the gem's suggested `!req.cloudflare?` blocklist. Our ingress hides the Cloudflare hop, so that would block everyone.
- Only exports are cached at Cloudflare. An edge cache would replay one client's rate limit headers to everyone, so everything else uses `ETag` and `Rails.cache`. Exports omit the headers on success.
- Counters live in memory, because writing them to the database took about 50 ms per request. That assumes one web process: with more, each would count on its own.
- Rack::Attack is off outside production, so tests need it on with a memory store.

## Versioning

- The major version is in the path. New endpoints, optional parameters, response fields and enum values can appear in v2 at any time, and clients must ignore what they don't recognize.
- Removing or renaming a field, changing a type, or tightening a limit on an existing parameter needs v3.
- v1 is frozen when v2 ships. It then sends `Deprecation` and `Link: <...>; rel="successor-version"` headers, and gets a `Sunset` date at least 6 months out once known users have moved.
- v2 is marked beta until phase 3 is done, and may break before then.
- `config/openapi/v2.yml` is the source of truth, served at `/api/v2/openapi.json` and rendered at `/docs` with [Scalar](https://scalar.com). API keys are managed at `/api_keys`. Tests validate real responses against it, which keeps the docs from drifting again.

## Speed

- `/stats`, `/programs`, `/status` and the unfiltered timeseries are computed by `RefreshShipStatsJob` after every sync, so no request waits for them.
- Jobs can run in their own deployment of the same image with `WORKER=1`. It waits for the web app to migrate the database, then runs `bin/jobs`. The web app stops running jobs once `SOLID_QUEUE_IN_PUMA` is removed.

## Data changes

The new columns are filled by the sync, so v2 answers 503 on everything that reads ships until one full sync has finished after the first deploy.

### Sync

1. The sync sets `updated_at` on every row every time, and uses that to find deleted ones. Move that job to a new `synced_at`, and only touch `updated_at` when a column really changed. `screenshot_url` has to be left out of that comparison because Airtable signs a new one on each fetch.
2. Add a `change_seq` from a Postgres sequence for the changes cursor. A timestamp isn't enough, since a sync writes for about 15 minutes with one timestamp. The feed holds back the last minute so an uncommitted row can't be skipped.
3. Add a job every few minutes that fetches recently approved records, since a 3 hour delay is too slow for lookups. Manifest does this every minute with the newest 200.
4. Blank Airtable fields currently keep the old value, so a description cleared in Airtable stays public here. v2 should let blanks clear, except where we know Airtable drops data.

### Tables

- `ysws_project_entries`: add `canonical_code_url` (indexed), `repo_key` (indexed, for `related`), `program_slug`, `country_code`, `synced_at`, `change_seq`, and screenshot metadata.
- `fines`, `api_keys`, `webhook_deliveries`.

### Canonical code URLs

Manifest matches the exact string, so `.git` or a trailing slash hides a duplicate. In the last 3 months, 32 projects appear under more than one spelling.

Rules: drop the scheme, `www.`, trailing slash and `.git`; drop the query and fragment on GitHub, GitLab and Codeberg only, because sites like `strudel.cc` keep the whole project in the fragment; lowercase the host; lowercase owner and repo on GitHub; treat `/tree/main` and `/tree/master` as the repo root.

Any other path stays. 933 recent GitHub URLs point inside a repo, and collapsing those to `owner/repo` would turn about 600 separate `hackclub/bakebuild` submissions into one project. `related` still shows them to a reviewer.

### Tests

Tests need a local Postgres, because v2 uses `pg_trgm`, `tsvector` and sequences.

## Where existing endpoints go

| Today | v2 |
| --- | --- |
| v1 `ysws_entries` | `/ships`, `/ships/changes`, `/exports/ships.ndjson.gz` |
| v1 `me`, `dashboard` | `/me`, `/me/ships` |
| v1 `screenshots/:id`, `cached_images/:id` | `/ships/:id/screenshots/:index` |
| v1 `stats` | `/stats` |
| v1 `webhook_subscriptions` | `/webhooks` |
| v1 `voting/*`, `admin/*` | Not in v2. Voting was built for the site (check the logs for other callers), and `admin/users` returns every email in one response |
| Manifest `GET /api/lookup` | `/ships/lookup` |
| Manifest `POST /api/draft` | Not in v2 |
| Otter `/search`, `/autocomplete/*` | `/search`, `/autocomplete` |
| Otter `/query`, `/recent` | `/ships` |
| Otter `/project/:id`, `/media/:id` | `/ships/:id` |
| Otter `/user/:id` | `/users/:slack_id`, `/users/lookup` |
| Otter `/ysws/list`, `/ysws/list/details` | `/programs` |
| Otter `/stats/*`, `/status` | `/stats`, `/stats/timeseries`, `/programs/:id`, `/status` |
| Otter `/fines` | `/fines` |

Otter is AGPL and this repo has no license file, so we reimplement its ideas and don't copy its code. Otter's image blurhashes are left out because making them means downloading every screenshot.

## Phases

1. Postgres tests, sync changes, keys, rate limits, errors, OpenAPI, then `/ships`, `/ships/lookup`, `/ships/changes`, exports, `/programs`, `/stats`, `/status` and `/me`. Otter can drop its full download, and Manifest's lookup is replaced.
2. Search, autocomplete and users.
3. Fines and webhooks.
4. Semantic search and v1 deprecation.
