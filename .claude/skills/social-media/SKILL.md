---
name: social-media
description: "Operating manual for the SkilliZee Social Media Tool — a multi-account Instagram/Facebook content engine (Next.js 16, Gemini, Meta Graph v22.0). Use when working on content generation, the content calendar, the scheduler or publisher, Meta insights and analytics, account switching, or any /api/meta/* route. Also use before changing any AI agent prompt in src/lib/ai/."
argument-hint: "calendar | schedule | publish | insights | analytics | prompts | accounts | audit"
---

# Social Media Tool — Operating Manual

Next.js 16.2.3 (App Router) · React 19.2.4 · Tailwind v4 · Gemini via
`@google/genai` · Meta Graph API v22.0 · Firestore. Build with
`npm run build` (`next build --webpack`). React Compiler is **on**.

The app manages real Instagram and Facebook business accounts. Publishing is
irreversible and rate-limited. Read "Before You Touch Publishing" before
running anything that writes to Meta.

## Map

| Area | Path | Owns |
|---|---|---|
| Accounts | `src/lib/accounts.js` | `ACCOUNTS` registry, `resolveAccountId` |
| Meta auth | `src/lib/meta/meta-auth.js` | tokens, refresh, IG/FB credentials |
| Meta config | `src/lib/meta/meta-config.js` | Graph URLs, per-account env, rate limits |
| Reads | `src/lib/meta/deep-insights.js`, `instagram.js`, `facebook.js` | all Graph API reads |
| Writes | `src/lib/meta/publisher.js` | the only code that posts to Meta |
| Queue | `src/lib/meta/scheduler.js` | scheduled posts, cron sweep |
| Analytics | `src/lib/meta/analytics-store.js`, `unified-metrics.js` | snapshots, trends |
| AI agents | `src/lib/ai/*.js` | calendar, strategy, research, writer, editor, SEO |
| Shared context | `src/lib/ai/strategy-context.js`, `calendar-store.js` | strategy ↔ calendar alignment |
| Client storage | `src/lib/storage.js` | account-prefixed localStorage |
| UI | `src/components/*.jsx` | tabs routed by `activeTab` in `src/app/page.js` |

Tabs: `dashboard`, `research`, `studio`, `calendar`, `approval`, `composer`,
`discover`, `analytics`, `campaign-hub`, `instagram-analyzer`, `settings`, `admin`.

Access is role-gated (`linkedin`, `social_media`, `podcast`, `admin`) against a
user store shared with the sibling LinkedIn and Podcast tools. `AccessDenied.jsx`
links across to them via `NEXT_PUBLIC_*_URL`.

**Auth is server-side.** Login sets an httpOnly HMAC-signed cookie
(`SESSION_SECRET`, `src/lib/auth/session.js`). `src/proxy.js` rejects every
`/api/*` request without a session, except the endpoints that carry their own
credential. Those are listed in `isPublicApiRequest()` (`src/lib/auth/core.js`):
login, SSO exchange, cron, and the OAuth callback. A new route is protected
automatically. A route that writes to Meta or to the user store must also call
`requireSession(req)` itself. Never take identity from a header or the request
body, and never return `password`/`passwordHash` (use `toPublicUser`). The
plaintext `password` field still exists only because the sibling tools read it;
`passwordHash` is kept in step with it. Links to sibling tools go through
`openSiblingApp()`, which sends a 60-second signed token (`docs/sso-token.md`).
Run `npm test` after touching any of this.

## Five Invariants

Violating any of these breaks the tool quietly — no error, just wrong data.

**1. Every Meta call carries `accountId`.**
Two live accounts share this codebase: `skillizee` (@skillizee.io, env prefix
`META_`) and `ccis` (@ccisjaipur.official, prefix `CCIS_META_`). Every lib function takes
`accountId` with **no default**. The credential and storage layers call
`assertAccountId()` and throw on a missing one; routes call `parseAccountId()`
and answer a missing or unknown id with 400 "A valid accountId is required".
(The old `= "skillizee"` defaults silently queried CCIS's account with
Skillizee's token and fed the error into a `.catch()`.) Thread it through every
layer: route → agent → lib → `graphRequest`.

```js
parseAccountId(body.accountId)          // routes: strict; null → 400. resolveAccountId falls back to the default — UI only
graphRequest(path, params, accountId)   // 3rd arg is NOT optional in practice
fbGraphRequest(path, params, true, accountId)
```

Never read the active account from module state inside a prompt builder or
helper — pass it as an argument. Module-level defaults are how account bleed
gets in.

**2. Module state does not survive.** API routes run on serverless instances that
are recycled between requests. Anything held in a module-level variable is gone
by the next request. Persist through Firestore, with an in-memory fallback:
`scheduler.js`, `analytics-store.js`, `calendar-store.js`, `meta-auth.js` all
follow the same shape — copy it, don't invent a new one.

Collections: `skilizee_users`, `meta_tokens`, `meta_response_cache`, `scheduled_posts`,
`analytics_snapshots`, `youtube_snapshots`, `story_snapshots`, `post_performance_log`, `content_calendars`,
`workflow_items`, `login_attempts`.

**Daily history.** `POST /api/cron/daily-snapshot` (Bearer `CRON_SECRET`,
called each morning by the Sheet's Apps Script) saves yesterday's measured
Instagram account metrics to `analytics_snapshots/daily_<accountId>_<date>` and
YouTube channel totals to `youtube_snapshots/daily_<accountId>_<date>`. The
`daily_` prefix keeps them out of `getRecentSnapshots` (`snap_` ids only).
Running totals (followers, subscribers) are captured only for yesterday, never
backfilled. Read them through `GET /api/analytics/history`; helpers in
`history-utils.js` never bridge a missing day into a daily change.

**Weekly target report.** `/report` shows the Google Sheet's "Target Dashboard"
matrix (same columns, plus Unfollowers and Boosted post) for one Monday–Sunday
week and the last full calendar month before it ends (`lastFullMonth`; a
December week shows 1–30 November). Meta allows at most 30 days per totals
call, so months are fetched in parts (`splitRange`) and added up (`mergeTotals`). `src/lib/target-report.js` holds the rules,
`src/lib/meta/target-report-data.js` the fetching (about 12 Graph calls per
account, cached).
- Weekly and monthly Instagram numbers exclude boosted posts: Meta's `AD` share
  and the boosted post's own organic numbers when daily snapshots cover the
  dates. Boosted views and likes are shown apart, in the Boosted post column
  (`boostedTotals`). What couldn't be removed is said in a note.
- Boosts come from the ad account (needs `ads_read`, not in our OAuth scopes),
  else from `boost_ads_list` seen live and in the daily snapshots.
- Served to users by `GET /api/targets/report`, to the targets spreadsheet by
  `GET /api/cron/target-report` (Bearer `CRON_SECRET`; its own script,
  `docs/target-dashboard-apps-script.gs`, writes that one tab only. The other
  script in `docs/` belongs to a different spreadsheet), and to visitors by `GET /api/shared-report/<token>`.
- /report adds rows the sheet doesn't have (`extra: true`): Avg. engagement per
  post (total divided by the posts it counts, rounded), Likes, Comments,
  Saves and Shares & reposts under Engagement, and posts per format (Reels, Carousels, Static;
  YouTube Long and Shorts, Shorts = 60 s or less). The cron route leaves them
  out, so the sheet keeps its own rows. Each block also lists the week's posts
  with lifetime numbers and an average per post that leaves boosted posts out.
- Instagram engagement and its parts are the sum over the posts published in the
  week or month (`sumPostEngagement`), so they equal the post list: no stories,
  no older posts, no boosted posts. They keep rising while the posts do. Views
  are still Meta's account total, stories included.
- `src/lib/target-report-view.js` holds the display rules (target format, post
  counts on one line, "1 of 3 met", saved filters). It runs on public pages, so
  it must not import `target-report.js` or `targets-sheet.js` (sheet id).
- Shared links are **public**. Admins make them at `/admin/reports`
  (`report_shares` in Firestore). `toSharedReport` lists every field a visitor
  gets; add to it only what may leave the company.
- Read the sheet through `/export?format=csv&gid=`, never `gviz`: gviz blanks
  cells like "5k".

**Alerts and weekly report.** `GET /api/cron/digest` (Bearer `CRON_SECRET`,
read-only) returns alerts (token expired/expiring, missing or refused daily
snapshot, 7-day follower drop ≥ max(10, 1%), posts ≥2× or ≤0.5× the earlier
median) and a weekly summary per account built from stored history. The Sheet's
Apps Script emails them with MailApp to `SMT_REPORT_RECIPIENTS`; the app itself
sends no email. Rules live in `digest-rules.js`.

**Stories are only measurable while live.** Meta lists a story and its
insights for 24 hours only. `captureLiveStories` (`stories.js`) saves each live
story's latest numbers to `story_snapshots/story_<accountId>_<YYYYMMDDTHHMMSS>_<storyId>`;
it runs hourly from the Sheet (`POST /api/cron/stories-snapshot`) and whenever
`GET /api/meta/insights/stories` is opened (at most every 15 minutes). A story
that expired before a capture is gone for good.

**Per-post and per-video stats.** `GET /api/meta/insights/posts` returns the
account's own posts with `measured` views/reach/saves/shares (null when Meta
returned nothing; the older `insights` block zero-fills for the calendar agent)
and shares the `deep_posts` cache with the Sheet sync. YouTube per-video shares
and reach (`videoThumbnailImpressions`) come from Studio via
`fetchYouTubeVideoStats`, only for the connected channel's own uploads.
Firestore rejects `undefined` — strip it (`JSON.parse(JSON.stringify(x))`)
before writing.

**Team workflow data is shared, with localStorage as the cache.** Research,
scripts and their approval status, Instagram audits and saved strategies live
in `workflow_items` (doc id `<accountId>__<kind>__<itemId>`, range-scanned).
`storage.js` keeps its synchronous API: every mutation writes localStorage *and*
queues the item in `<prefix>_sync_outbox`; `workflow-sync.js` (mounted by the
header's `SyncStatus`) pushes the outbox and pulls on load, focus and every 60s.
Rules in `workflow-merge.js`: newest `updatedAt` wins per item, deletes are
tombstones, browser-only items are uploaded on first sync. **A new mutation in
`storage.js` must call `enqueueWorkflowWrite`**, or it stays on one device. There
is deliberately no in-memory fallback: without Firestore `/api/workflow` returns
503 `shared_storage_unavailable` and the header says "This device only".
Calendar edits are saved with `PUT /api/meta/calendar`, guarded by the
`cachedAt` the edit was made on (409 if the calendar changed meanwhile).

`strategy-context.js` is deliberately in-memory: it is a same-request prompt
cache, not storage. Read the durable store first, fall back to it.

**3. One response envelope.** Every `/api/meta/*` route returns
`{ ok: true, ...payload }` or `{ ok: false, error: string }` with a real status
code. Clients must check `res.ok` and surface `data.error` through
`useToast()` — never fire-and-forget a mutation.

**4. A post that cannot be published must not be queued.**
`validatePublishPayload()` in `publisher.js` is the single source of truth, used
by both `/api/meta/publish` and `/api/meta/schedule`. Rules: caption required;
at least one platform; platform must be `instagram` or `facebook`; **Instagram
requires a public `mediaUrl`**. Instagram publishes from a URL Meta's servers
fetch — a `blob:` URL or a local file will fail. If you add a platform or a
constraint, add it there, not in a route.

**5. Tailwind v4 class names must appear literally in source.** Tailwind scans
statically; `bg-${color}-50` never generates. Per-account styling lives as
fully-written strings under `ACCOUNTS[id].ui`.

## Where the Numbers Come From

The value of this tool is that its recommendations cite real account data. That
only holds if you know which numbers are real. Before adding a figure to a
prompt or a dashboard, classify it:

| Provenance | What | Source |
|---|---|---|
| **Measured** | reach, views, profile views, website clicks, follower count | `fetchAccountInsights` (v22.0 splits time-series vs `metric_type=total_value` — the split is deliberate, don't merge it) |
| **Measured** | per-post reach, saves, shares, total interactions, plays, Reel avg/total watch time | `fetchDeepPostInsights` — metric set varies by format, with fallback to smaller sets |
| **Measured** | follower city / country / age-gender | `fetchAudienceDemographics`, `follower_demographics` breakdowns |
| **Measured** | follower-online counts **by hour** | `online_followers` (lifetime) |
| **Measured** | hashtag reach/engagement averages, caption topic clusters | `buildSnapshotFromInsights`, `extractTopicClusters` |
| **Measured** | **day-of-week** performance | `computeDayOfWeekPerformance` — buckets real post timestamps |
| **Derived** | week-over-week trends | `computeTrends` over stored snapshots; `available: false` until ≥2 exist |
| **Synthesized** | the 7×24 heatmap grid and its `bestDays` | `buildOptimalPostingHeatmap` repeats the hourly curve across all 7 days with a 0.85 weekend multiplier. **Meta never exposes per-day follower activity.** These "best days" are an artifact of that multiplier, not a measurement — never present them as data |
| **Model estimate** | `estimatedReach` on a calendar entry | the LLM, anchored to format averages |

When a source is missing, the fetchers return `{}` / `[]` / `{ available: false }`
rather than throwing. A prompt that says "cite specific numbers" will happily
invent them to fill that hole — so gaps must be labelled, not silently empty.

## Prompt Discipline

These rules apply to every agent in `src/lib/ai/`. They are why the output is
usable rather than plausible-sounding.

1. **Label provenance in the prompt.** Head each block with `MEASURED —`,
   `DERIVED —`, or `NOT MEASURED:`. Where a section is empty, write
   `UNAVAILABLE —` plus what the model should do instead. Never emit a bare
   zero: `0` reads as a measurement.
2. **Give the model an out.** Pair every "cite specific numbers" instruction
   with "never invent a metric; where a section says UNAVAILABLE, say so in the
   relevant `reasoning` field." Without the escape hatch, the demand for
   citations manufactures them.
3. **Pass context as arguments.** Prompt builders take `activeStrategy`,
   `activeCalendar`, `dayPerformance` as parameters. A builder that reaches into
   module state reads the wrong account (invariant 1).
4. **Keep cross-agent context compact.** `getStrategyDigest()` and
   `getCalendarDigest()` produce bounded summaries for injection. Do not paste a
   whole calendar into a strategy prompt.
5. **Always normalize the response.** Use `jsonMode: true`, then pass the result
   through a normalizer (`parseCalendarResponse`, `normalizeStrategy`) that
   fills every field with a typed default. The model omits keys; the UI must
   never see `undefined`. `ai-client.js` already recovers JSON from markdown
   fences, so don't add your own unwrapping.
6. **Pick the tier deliberately.** `tier: "pro"` (`gemini-3.1-pro-preview`) for
   strategy, calendars, and research; `"flash"` (`gemini-3-flash-preview`) for
   short classification and rewriting. Both retry twice with linear backoff.

## Performance Rules

The Meta read path is latency-dominated, and its cost is measured in *round
trips*, not CPU. Three rules keep a calendar run in seconds rather than minutes.

**Never read a token inside a loop.** `graphRequest()` calls
`getInstagramSyncConfig()`, which calls `getValidAccessToken()` **and**
`getInstagramAccountId()` — both of which read the same `meta_tokens` document.
Uncached, that was two full Firestore round-trips per Graph call and 136-336 per
calendar run. `getTokenData()` is now read-through cached for 60s and
invalidated by `saveTokenData`/`deleteTokenData`; if you add another token
consumer, go through `getTokenData()` so it benefits, and call
`invalidateTokenCache(accountId)` after any write to the document.

**Fan out, with a bound.** Independent Graph calls run together —
`TOTAL_VALUE_METRIC_CONFIGS` via `Promise.all`, per-post insights via
`mapWithConcurrency(posts, POST_INSIGHT_CONCURRENCY, …)`. Keep the bound small
(6): Instagram allows 200 calls/hour and an unbounded `Promise.all` over 50
posts will trip the limiter, which fails *silently* into an empty data set.

**Count your calls against the quota.** One calendar run costs roughly
`13 + 4 + 1 + postsLimit` Graph calls — about 68 with the default
`postsLimit: 50`, against a 200/hour ceiling. That is three runs per hour, per
account. `fetchDeepPostInsights` remembers which metric set worked per format
(`workingMetricSet`) so the fallback ladder is climbed once rather than once per
post; without that the worst case was 168 calls and a single run could exhaust
most of the hour. Before adding a per-post request, ask what it does to that
budget.

**Cache Meta reads at both layers.** Dashboard, Campaigns, Insights, and
Settings read through `useCachedMeta` (`src/lib/meta-cache.js`, memory +
account-prefixed `localStorage`), while `/api/meta/instagram/scrape`,
`/api/meta/insights`, and `/api/meta/insights/deep` cache successful payloads in
`meta_response_cache` (`src/lib/meta/response-cache.js`, 5m / 15m TTL). Errors
and `needsManualInput` payloads are never cached; `saveTokenData` and
`deleteTokenData` clear both caches on reconnect/disconnect, and Sync/Refresh
buttons pass `forceRefresh` / `?refresh=true` to bypass.

## Why Output Looks Generic

"The strategy feels like a fallback" is almost always the model being handed an
empty account, not the model underperforming. Every fetcher degrades quietly —
`{}`, `[]`, `{ available: false }` — so the prompt still renders, with zeros.

Trace it in this order:

1. **Was the account resolvable?** `/api/meta/instagram/scrape` returns a fully
   zeroed profile with `needsManualInput: true`, `dataSource: "none"` and a
   `reason`. `fetchInstagramProfileFromMeta` throws when the requested username
   is not the *connected* one, which is the most common trigger.
2. **Did the guard fire?** `/api/meta/instagram/analyze` returns **422** when
   followers, posts and bio are all empty. A strategy built on that is generic
   by construction, so it refuses rather than producing one.
3. **Was the calendar degraded?** `_meta.dataQuality` and `_meta.degraded`
   carry the per-source reason. The UI warns when `degraded` is non-empty.
4. **Was it the rate limiter?** "rate limit exceeded" in `dataQuality.posts`
   means the hourly budget is gone and the run silently had no post data.
   Counters are per-instance and in-memory, so they reset on restart.

Recovery path when Meta cannot resolve the account: post
`{ manual: { username, followers, postCount, bio, recentPosts: [...] } }` to
`/api/meta/instagram/scrape`, which builds a real profile via
`buildManualProfile`. The Chrome extension in `extension/` posts the same shape.

**When you add a data source, make its failure legible.** A `.catch()` that
returns an empty value without recording why is how a generic strategy gets
presented as a data-driven one.

## Firestore Constraints

Three rules, each learned from a write or read that failed in production while
the app carried on as if nothing had happened.

**No `undefined`, and no array inside an array.** Firestore has no nested-array
type, so `Object.entries(obj)` — an array of `[key, value]` pairs — is rejected
with `INVALID_ARGUMENT: … contains an invalid nested entity`, and **the whole
document write fails**, not just that field. Store ranked breakdowns as arrays
of maps (`rankBreakdown()` → `[{ name, count }]`) and pass anything
hand-assembled through `toFirestoreSafe()`.

**A `where` plus an `orderBy` on a different field needs a composite index.**
`.where("accountId", "==", id).orderBy("timestamp", "desc")` throws
`FAILED_PRECONDITION` until someone visits the console. Instead, encode the
filter into the document id and range-scan it: ids are
`snap_<accountId>_<YYYY-MM-DD>` and `<accountId>_<mediaId>_<YYYY-MM-DD>`.

**Order by `__name__` ascending only.** Firestore auto-creates the document-id
index ascending; `orderBy(FieldPath.documentId(), "desc")` demands an index of
its own and fails exactly like the composite query it was meant to replace. Scan
a date-bounded range ascending (`SNAPSHOT_LOOKBACK_DAYS`) and reverse in memory.

These two failures are why week-over-week trends never worked: the save threw on
the demographics field, the read threw on the missing index, `computeTrends()`
always saw zero snapshots, and the calendar prompt permanently said "No
historical trends available". Both are silent — the `.catch()` logs and returns
an empty value. **Check the server log for `Firestore save failed` /
`Firestore read failed` before trusting any stored history.**

## Scheduling vs Publishing

These are two completely different code paths, and confusing them hides the most
common failure in this app.

**Publishing is synchronous.** `/api/meta/publish` calls Meta during the
request. It either works or returns an error you can see.

**Scheduling only writes a row.** `/api/meta/schedule` validates the payload and
saves it to `scheduled_posts` with `status: "scheduled"`. Nothing about that
request contacts Meta. The post is published later, by
`checkAndPublishPending()` — and *only* when something calls it.

That sweep runs from **`GET /api/cron/publish-due`**, triggered every 5
minutes by Google Cloud Scheduler (deployed on Firebase App Hosting via
`apphosting.yaml`). Without a working trigger the queue silently
accumulates: rows sit at `status: "scheduled"` with `error: null` and
`results: null` forever, which is indistinguishable from the app ignoring them.
If a user reports "instant posting works but scheduling does not", check for
overdue rows still in `scheduled` before looking anywhere else:

```bash
curl "$APP/api/meta/schedule?accountId=skillizee"
```

**The trigger is gated.** It publishes to live accounts, so both
`/api/cron/publish-due` and the legacy `/api/meta/schedule?check=true` require
`CRON_SECRET` (Bearer header or `?secret=`). Cloud Scheduler sends
`Authorization: Bearer <CRON_SECRET>`. In production, a missing `CRON_SECRET`
returns 503 rather than publishing unauthenticated; in development it runs with
a warning.

**Row lifecycle: `scheduled → publishing → published | partial | failed`.**

- **Claim is atomic.** `executeScheduledPost` moves a row from `scheduled` to
  `publishing` inside a Firestore transaction (`transitionPost`). Overlapping
  sweeps are normal — cron fires every 5 min and a sweep may run longer — and
  only one of them can claim a row. The loser reports it as `skipped`.
- **Only `scheduled` is ever claimed.** `failed` and `partial` rows are never
  retried automatically: part of the post may already be live, and posting twice
  is worse than not posting. `claimBlocker()` in `publish-rules.js` is the rule.
- **`partial`** means some platforms have the post. `errors: [{ platform, error }]`
  says which did not; `results` holds the permalinks of the ones that did.
- **Interrupted runs.** A row left in `publishing` for more than 15 minutes (the
  function died mid-publish) is marked `failed` with `interrupted: true` and a
  message saying it may already be live. Not retried.
- **Time budget.** A sweep stops *starting* posts after ~150s (a video post is
  estimated at 260s, an image post at 60s); the rest stay `scheduled` and are
  reported as `deferred`. The first due post always runs.
- **Re-validation.** The claimed row goes through `validatePublishPayload` again,
  because rows queued before validation existed can hold `blob:` handles. Those
  fail with the reason, without calling Meta.
- A row in `publishing` cannot be deleted (409).

## Publishing Media

Instagram publishing is **pull-based**: `POST /{ig-id}/media` takes an
`image_url` and Meta's servers download it. Nothing is uploaded to Meta
directly. Three consequences:

1. **A browser `blob:` URL can never be published.** `URL.createObjectURL(file)`
   produces a handle valid only inside that tab. Same for `data:` URIs and
   anything on `localhost` or a private IP. `validateMediaUrl()` in
   `publisher.js` rejects all of these up front — before this existed, they
   reached Meta and came back as an opaque 500.
2. **A picked file must be hosted first.** `POST /api/media/upload` puts it in
   Firebase Storage (`social-media/<accountId>/…`), calls `makePublic()`, and
   returns a `storage.googleapis.com` URL. That URL is what goes to
   `/api/meta/publish`. Files over 4 MB take the direct path instead (avoiding
   serverless request-body caps): JSON `{ action: "sign" }` returns a
   15-minute signed PUT URL under `social-media/<accountId>/incoming/`, the
   browser PUTs the file to Storage, and `{ action: "finalize", path }` checks
   type and size, converts images, and makes it public. This needs bucket CORS —
   `docs/storage-cors.md`. `finalize` only accepts the caller's own `incoming/`
   prefix.
3. **Instagram accepts JPEG only.** PNG and WebP are rejected at container
   creation, so `uploadPublicMedia()` converts with `sharp` (and caps width at
   1440). Feed aspect ratio must land between 0.8 and 1.91; outside that range
   the upload returns `aspectWarning` rather than blocking, since a
   Facebook-only post is not subject to the rule.

**Media kinds.** `normalizeMedia()` in `publish-rules.js` turns the payload
(`mediaUrl`, or `mediaUrls` + `mediaType`) into one of `none | image | video |
carousel`. An explicit `mediaType` wins; otherwise a single URL is a video only
when its path ends in `.mp4/.mov/.m4v`.

| Kind | Instagram | Facebook Page |
|---|---|---|
| image | container `image_url` | `/photos` |
| video | container `media_type=REELS`, `video_url` (polled up to 240s) | `/videos` `file_url` on graph-video host |
| carousel (2–10) | child containers `is_carousel_item`, then `media_type=CAROUSEL` | unpublished `/photos` + `/feed` `attached_media` — **images only** |
| none | refused | `/feed` text post |

Before creating an Instagram container the publisher reads
`/{ig-id}/content_publishing_limit` and refuses when the 24-hour API publishing
quota is used up (a carousel counts as one post).

`/api/meta/publish` returns `outcome: "published" | "partial"` with `ok: true`,
or `outcome: "failed"` with `ok: false` and status 502. All carry
`errors: [{ platform, error }]`. Show that array, not the status code — and on
`partial`, tell the user not to re-publish to the platforms that already have it.

## Format Playbook

What the platform actually supports, and what each format is optimized for.

| Format | Detected as | Metrics that matter | Publishable |
|---|---|---|---|
| **Reel** | `media_product_type = REELS` | reach, saves, shares, plays, avg watch time, total watch time | yes — one video URL |
| **Carousel** | `media_type = CAROUSEL_ALBUM` | saves, reach, total interactions | yes — 2–10 URLs (Facebook: images only) |
| **Static** | everything else | saves, reach, total interactions | yes (needs media URL) |
| **Story** | — | — | **no** |

**Story is a gap, not a feature.** The calendar agent can emit `"Story"` entries
and the calendar UI has an icon for them, but `publisher.js` has no Story path
and the insights pipeline never labels a post `Story`. A Story entry can be
planned and never scheduled, published, or measured. The calendar shows Story
entries as "Plan only" and refuses to schedule them; keep it that way until a
Story publish path exists.

Optimization targets, from `writer-agent.js`:

- **Reel** — stop rate then completion. Visual pattern-interrupt in the first
  second, text overlays for retention, a save-worthy takeaway. 30–90s.
- **Carousel** — swipe-through then saves. Slide 1 is a bold hook, max 25 words
  per slide, every slide owes the reader a reason to swipe. 8–12 slides.
- **Static** — saves. One idea, one image concept, one message.
- **Caption** — `extractHashtags` reads `#\w+`; hashtag performance is tracked
  per tag, so reuse tags that measure well rather than maximizing tag count.

## Common Tasks

**Add a `/api/meta/*` route.** `export const dynamic = "force-dynamic"` (still
valid — Cache Components is not enabled in `next.config.mjs`). Add
`maxDuration` if it calls Gemini or polls IG publishing. `parseAccountId` the
account first and return 400 when it is null. Return the invariant-3 envelope.

**Change what the calendar generates.** Prompt and normalizer both live in
`calendar-agent.js` — a new field needs adding in `buildCalendarPrompt`'s JSON
schema *and* in `parseCalendarResponse`, or it is silently dropped. If the UI
should edit it, add it to the edit modal in `ContentCalendar.jsx`.

**Add a platform.** `SUPPORTED_PLATFORMS` + `validatePublishPayload` in
`publish-rules.js`, a publish function in `publisher.js`, and a branch in
`publishToMultiplePlatforms`. The scheduler publishes through
`publishToMultiplePlatforms` too, so there is no second switch to keep in step.

**Add a per-account setting.** `ACCOUNTS` in `accounts.js`, with literal
Tailwind strings under `ui`, an env prefix under `metaEnvPrefix`, and a
`storagePrefix` for localStorage isolation. Brand voice lives under `brand`
(`tone`, `audience`, `values`, `avoidWords`; `null` = not configured).
`/api/generate` reads it server-side from `accountId` and ignores any brand
sent by the client; `buildBrandContext()` labels missing fields rather than
letting the model invent them. Anything the UI shows as the account's identity
(preview names and handles, placeholders, defaults, suggested hashtags) comes
from `activeAccount` or that account's measured data — never a hardcoded
Skillizee string, which is what CCIS users used to see.

**Debug empty analytics.** In order: is `getMetaConfig(accountId).ready` true;
is the token valid (`getValidAccessToken` throws with code 190 on expiry —
`graphRequest` flags it as `metaTokenExpired`); has the rate limit tripped
(IG 200/hr, FB 4800/day, counted **in memory per instance**, so the count resets
on restart and undercounts across instances — but `recordUsageHeaders()` also
reads Meta's `X-App-Usage` / `X-Business-Use-Case-Usage` / `X-Page-Usage` on
every Graph response and pauses that platform for the account at 95% or for
Meta's own `estimated_time_to_regain_access`; look for `[Meta Usage]` in the
log); is `accountId` actually reaching `graphRequest`.

## Before You Touch Publishing

- `/api/meta/publish` posts **immediately** to a live account. There is no dry-run.
- `POST /api/meta/schedule` writes to the shared `scheduled_posts` collection.
- `GET /api/meta/schedule?check=true` publishes everything already due, **across
  all accounts** (`getScheduledPosts(null)`). Never call it to "test the endpoint".
- `GET /api/cron/publish-due` (with `CRON_SECRET`) does the same, and is what
  `vercel.json` schedules. Never call either against a server that has real
  Meta tokens. To test a sweep locally, run `next start` with every `FIREBASE_*`,
  `META_*` and `CCIS_META_*` variable blanked and a media URL on
  `example.invalid`: the sweep then stops at "No valid Meta access token".
- Safe to exercise freely: every `GET`, and any `POST` you expect to be rejected
  by `validatePublishPayload`.

## Verification

1. `npm run build` — the React Compiler and Next 16 catch most mistakes here.
2. Probe the routes over HTTP: identical payloads must get identical answers
   from `/publish` and `/schedule`, and every response must carry `ok`.
3. Switch accounts in the UI and confirm the network calls carry the right
   `accountId` — this is the failure that looks like success.
4. Check the server log for `[Calendar Agent] [ccis]`-style prefixes; a missing
   account tag usually means a dropped argument.


---

## Dynamic Brand Accounts, Analytics-Only Roles & YouTube Analytics (Added Dec 2026)

### 1. Dynamic Brand Accounts (`meta_accounts` Firestore collection)
- Brand accounts are no longer fixed only to `BUILTIN_ACCOUNTS` (`skillizee`, `educators`). Admins can create, edit, and delete dynamic brand accounts from **Admin Control Center → Dynamic Accounts & Meta Setup** (`/api/admin/accounts`), backed by Firestore collection `meta_accounts` (`src/lib/meta/account-store.js`).
- **Rule for every API route:** Call `await resolveServerAccountId(rawId)` (which calls `ensureAccountsLoaded()` and `parseAccountId(...)`) instead of calling synchronous `parseAccountId()` directly so dynamic Firestore accounts resolve after cold starts.
- **Direct Meta credentials:** `saveDirectMetaCredentials(accountId, { accessToken, igAccountId, fbPageId })` validates credentials against Meta Graph API v22.0 and writes directly to `meta_tokens/<accountId>`, enabling instant analytics without waiting for OAuth per brand. Custom per-account `metaAppId`/`metaAppSecret` are also supported for OAuth.
- **Tailwind v4 literal class invariant:** All dynamic account styling MUST select one of the preset keys in `ACCOUNT_COLOR_PRESETS` (`indigo`, `emerald`, `purple`, `rose`, `amber`, `sky`) in `src/lib/accounts.js`.

### 2. Roles, Account Scoping & Target Sheet Alignment
- `src/lib/auth/roles.js` & `src/lib/auth/core.js` support 5 tool/analytics roles in `TOOL_ROLES`:
  - `superadmin` (`isAdmin: true`; protected Super Admins `PROTECTED_SUPER_ADMINS` in `src/lib/auth/roles.js`: pa1, pa2, tech@skillizee.io, aarna, shaliniccws@gmail.com; `db.js` forces `isAdmin` on their records and blocks deleting or demoting them): full tool + Admin user/ID creation (`/api/admin/*`) + Achieved Targets view
  - `sme` (and legacy alias `social_media`): complete tool (Home, Studio, Research, Composer, Approval, Calendar, Analytics, Meta Settings, Target Sheet) **except** Admin ID creation (`/api/admin/*`)
  - `auditor`: read-only analytics across Instagram, YouTube, and `/api/targets` (blocked `403` from studio/publishing/admin)
  - `analytics_instagram` / `analytics_youtube`: channel-specific read-only analytics
- **SME Target Sheet Alignment (`/api/targets`):** `src/lib/targets-sheet.js` parses the live Google Sheet `Target Dashboard` CSV (`16GwaJyfdHChIDUo45hpQIL3Q4eY4mJCutSdr-_6pXsY`) for `ccis`, `skillizee`, and `lata-maam` (`Instagram` & `YouTube`) and evaluates attainment against live Meta & YouTube measured metrics.
- **Per-user Account Scoping:** User documents in `skilizee_users` support `allowedAccounts: string[]` (enforced in JWT claims, `canAccessAccount`, `/api/accounts`, `AccountContext`, and API route `requireSession({ scope, accountId })`).
- **Target report access (separate from the roles above):** `src/lib/report-access.js` makes the permanent Super Admins the report admins (`REPORT_ADMINS`: every branch, and shared links at `/admin/reports`). Everyone else sees only `reportBranches: string[]` on their user document, ticked under "Report access" in Admin → Users; none means no `/report`. Tool Super Admins outside the list follow the picker too, and `allowedAccounts` doesn't grant report access. `/api/targets/report` and `/api/admin/report-shares` pass the proxy for any signed-in user and check access in the route with `requireReportUser` (`src/lib/report-auth.js`), read from the user store, so changes apply on the next request. `/api/targets` (the older Targets dashboard) keeps its `targets` scope and shows the same branches. Branches are the sheet's, CCWS (CCIS targets), and every account added in Admin that no branch covers (`addAccountBranches`: Instagram, plus YouTube when the account has `youtubeChannel`, without targets unless "Instagram targets same as CCIS" is ticked in Admin: `ccisInstagramTargets` on the account, Instagram only); the sheet sync passes `withAccounts: false`. The Report access picker lists them via `reportBrands` from `GET /api/admin/users`.
- **YouTube Studio on /report:** when an account has `youtubeChannel`, its Studio login is used only if it belongs to that channel (`studioMismatch`); otherwise the rows use the saved daily public totals and say so. Likes are then unavailable.
- **Revised targets:** `REVISED_TARGETS` in `src/lib/targets-sheet.js` replaces a target the tab still has at its old value (CCIS Instagram engagement: 4k to 800 weekly, 15k to 3000 monthly; Lata Ma'am's 2k to 500 weekly, 5k to 1250 monthly). Any other value typed in the tab wins; remove the entry once the tab is updated.
- **Targets set for one week or month:** `/admin/targets` (`GET`/`POST /api/admin/report-targets`), only for `TARGET_EDITORS` in `src/lib/report-access.js` (pa2, tech, aarna, shaliniccws; not pa1), covers the last, this and the next week and month. Saved in Firestore `report_targets/<weekly|monthly>_<start date>` and used by /report and shared links for those dates only, in place of the usual target (sheet, `REVISED_TARGETS`, posting targets). `reportRows` in `src/lib/target-report.js` applies them; branches that follow CCIS follow its set targets too unless they have their own. The sheet, the sheet sync and the older Targets dashboard don't use them.
- **Weekly posting targets on /report:** `WEEKLY_POSTING_TARGETS` in `src/lib/target-report.js` holds how many posts (Instagram) or videos (YouTube, Shorts included) each branch should publish a week. CCWS copies CCIS. A Posts or Videos row in the Target Dashboard tab replaces the built-in one; built-in rows carry `extra: true`, so the sheet sync leaves them out.
- **Podcasts on /report:** a section of its own, not a branch, but given, shared and hidden like one under the key `podcasts` (`PODCASTS_KEY`). `src/lib/podcast-report.js` holds the rules: the two channels read (`PODCAST_CHANNELS`: the group channel carries CCWS, CCHS and Playbox; the CCIS channel is CCIS only), what counts as a podcast (title words or a podcast playlist), episode or teaser, and the school (an admin's choice, else the title, else the playlist; a teaser follows its episode). Admin choices are in Firestore `podcast_schools/<videoId>` (`POST /api/targets/podcasts`, report admins). Numbers are public lifetime totals of episodes published in the dates, from the 50 newest uploads; older dates show "Not available". The channels' own YouTube rows still include podcast views, and the sheet sync leaves podcasts out. Targets are the tab's rows whose Brand says "podcast" (`Podcast - CCWS`, `Podcast - All`) with metric Episodes, Views, Likes or Comments, or those set on /admin/targets for one week or month (`podcastTargetRows`, ids `podcast__<school|total>__<metric>`), which win; `splitSheetRows` keeps them out of the schools' own targets, and only the weekly and monthly ones are used.

### 3. YouTube Analytics Endpoint (`/api/youtube/analytics` & `/api/youtube/auth`)
- `GET /api/youtube/analytics?accountId=<id>&channel=<handleOrId>` (gated by `scope: "youtube_analytics"` + `accountId`, cached 15m in `meta_response_cache`) returns:
  - **YouTube Data API v3** (`YOUTUBE_API_KEY`): public channel subscribers, total views, uploads, Shorts (`<= 60s`) vs Long averages, and engagement rate (`src/lib/youtube-analytics.js`).
  - **YouTube Analytics API v2** (`src/lib/youtube/youtube-analytics-v2.js`): private Creator Studio reports (watch time, avg view duration & %, subscriber gain/loss, traffic sources, countries, demographics, top videos by watch time) when the account has completed Google OAuth 2.0 (`youtube_tokens/<accountId>` via `/api/youtube/auth` & `/api/youtube/auth/callback`, scopes `yt-analytics.readonly` + `youtube.readonly`).
