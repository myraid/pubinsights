# Code Review — 2026-12-05

**Scope:** `main` @ `c2647ef` — all of `app/`, `components/`, `firestore.rules`, config, and repo hygiene.
**Supersedes:** `CODE_REVIEW.md` (Jan 2026) and the "Code Assessment" in the March DESIGN.md. Most of those items are fixed or no longer apply. For example, the outline title bug is fixed (`BookOutline.tsx:147-150` now captures `bookTitle`), and BookResearch already uses AbortController.
**Build health:** `npm run verify` passes (2 unused-var warnings in `BookResearch.tsx:83,107`). There are no tests.

Severity: 🔴 critical (security, money, or data loss) · 🟠 high (broken flow or user-visible bug) · 🟡 medium · ⚪ low/cleanup. Each finding has a matching ID in [TRIAGE.md](../TRIAGE.md).

---

## 🔴 Critical

### C1. API routes do not authenticate the caller — `userId` is taken on trust
Every route reads `userId` from the JSON body or query string (`app/api/*/route.ts`). `adminAuth` is exported from `app/lib/firebase/admin.ts:52` but never used, and no route verifies an ID token. Because routes use the Admin SDK, Firestore rules do not apply. As a result:
- **Unlimited free AI spend.** Send any random string as `userId`. `checkAndIncrementUsage` (`app/lib/billing/usage.ts:26-35`) auto-creates a fresh free-tier user doc, so every new string gets a new quota. This affects `/api/insights` (gpt-4o vision plus completion), `/api/generate-outline`, `/api/validate-outline`, and `/api/social-media`.
- **No quota at all** on `/api/amazon-books/search` and `/api/trends`. Any non-empty `userId` passes, and each search makes about 31 paid Decodo calls.
- **Impersonation.** If someone knows a beta user's uid, they get unlimited everything. If they know a victim's uid, they can drain that victim's quota.
- **Privacy leak.** `/api/usage?userId=<any>` returns any user's tier and usage, and creates a user doc for unknown ids.

**Fix:** add a shared `requireUser(req)` helper that calls `adminAuth.verifyIdToken(bearer)` and returns the uid. Use it in every route except the Stripe webhook, and ignore `userId` in bodies. On the client, add a `authedFetch` wrapper that attaches `await user.getIdToken()`.

### C2. `/api/export-manuscript` has no ownership check
`app/api/export-manuscript/route.ts:10-23` reads `projects/{projectId}/manuscripts/{manuscriptId}` without comparing the project owner to the caller. Anyone with the two ids can download the full manuscript as `.docx`. This is independent of C1: even a correct `userId` is never checked against the project.

### C3. New-user signup likely fails against the deployed rules
`app/context/AuthContext.tsx:54-62` creates `users/{uid}` with `subscriptionTier: 'free'`. `firestore.rules:10-15` denies any client create that contains `subscriptionTier`, so the `setDoc` rejects with permission-denied. The rejection happens inside the async `onAuthStateChanged` callback, so `setLoading(false)` never runs and `page.tsx:81-83` keeps rendering `null` (a blank screen). The exception is a user whose doc an API route already created, which cannot happen before first sign-in.
**Verify:** sign up with a fresh email against production. **Fix:** remove `subscriptionTier` (and `isPremium`, `operationsCount`) from the client create, and wrap it in try/catch with `finally { setLoading(false) }`.

### C4. Quota check is not atomic, and is charged at the wrong time
`checkAndIncrementUsage` (`usage.ts:18-59`) reads, compares, then increments in separate calls. Concurrent requests can all pass the check and exceed the limit. Usage is also:
- **charged before the work and never refunded** when the model or route fails (every route);
- **charged before the access check that then denies the call.** In `plan-sections/route.ts`, usage is charged at :39 and the chapter-access check runs at :64. In `revise-section/route.ts`, usage is charged at :37 and the access check runs at :52. A Free user is denied but still loses quota;
- **charged for background or non-generative operations.** `approve-section`, `validate-section`, `complete-chapter`, and `extract-style` all charge the same `sections` counter, and `extract-style` fires automatically (`BookWriter.tsx:369-371`). Users silently burn quota.

**Fix:** use `runTransaction` for the check and increment. Charge only on success, or refund in `catch`. Run access checks before charging. Charge only write, regenerate, and revise.

### C5. Tier gate and workflow invariants can be bypassed through client writes
`firestore.rules:33-36` lets the owner write anything under `manuscripts/**`. The client creates chapters with a client-chosen `chapterNumber` (`services.ts:691`) and writes `status` directly (`BookWriter.tsx:431,518`). `checkChapterAccess` (`usage.ts:67-89`) trusts that stored `chapterNumber`, so:
- a Creator can write a "Chapter 1" as many times as they like, either by creating new manuscripts or by renumbering chapters, which bypasses the "Chapter 1 only" gate;
- a client can set a section to `approved` without the summarization step, which breaks downstream context.

**Fix:** move manuscript and chapter creation to an API route. Make `status`, `chapterNumber`, `sectionPlan`, `completed*`, and `totalSections` server-only in the rules, using `request.resource.data.diff(resource.data).affectedKeys().hasOnly([...])`. Limit the Creator plan to one manuscript, or count chapters across manuscripts.

---

## 🟠 High

### H1. A section stuck in `generating` can never recover
`write-section/route.ts:62-67` returns 409 while the status is `generating`. The status is reset only in the route's own `catch` (:181-188). If the instance is killed (maxDuration 120s, a Cloud Run timeout, or a deploy), the status stays `generating` forever. The client "stale reset" (`BookWriter.tsx:210-218`) changes local state only and never writes Firestore, so the next attempt still gets 409.
**Fix:** store `generationStartedAt` in the doc and let the server treat a lease older than 3 minutes as expired. Set the status in a transaction, which also fixes H2.

### H2. Double-submit races on write, approve, and revise
Each route checks status and then writes non-transactionally. A double-click on "Write" runs two Sonnet generations and charges twice. A double-click on "Approve" can increment `completedSections` twice (`approve-section/route.ts:87`), which marks the chapter complete early. **Fix:** do the status transition in `runTransaction`, and compute counters from a fresh query instead of `+1`.

### H3. The UI does not reflect an upgrade until reload
`AuthContext` reads `subscriptionTier` once, at sign-in (`AuthContext.tsx:64-67`). After Stripe redirects back, `Pricing.tsx:156-157` shows "You're now on the Creator plan", but Book Writer stays locked until a hard refresh, and the webhook may not have landed yet. **Fix:** subscribe to `users/{uid}` with `onSnapshot` in AuthContext.

### H4. Users have no way to cancel or manage their subscription
There is no Stripe Customer Portal route or button. Canceling is required by Stripe and by consumer protection rules, and its absence drives support load. **Fix:** add a `/api/billing-portal` route that calls `stripe.billingPortal.sessions.create`, and a "Manage plan" button.

### H5. Stripe webhook gaps
- In `customer.subscription.updated` (`webhooks/stripe/route.ts:56-74`), the statuses `canceled`, `incomplete_expired`, and `paused` are ignored, and `past_due`/`unpaid` keep the `creator` tier indefinitely.
- `checkout.session.completed` uses `update()`, which throws if the user doc does not exist (see C3).
- There is no event-id idempotency.

The checkout route also falls back to `http://localhost:3000` for the success and cancel URLs (`checkout/route.ts:67-68`), and it trusts `userId` and `email` from the body.

### H6. External calls have no timeouts or caching
In `amazon-scraper.ts:101-118`, `fetch` has no `AbortSignal.timeout`, and one search makes 1 search call plus up to ~30 product-detail calls, none of them cached. In `trends/route.ts:61-98`, the two Trends calls run sequentially with a fixed 2s sleep and use the unofficial `google-trends-api`, which is often rate-limited from cloud IPs. **Fix:** add a 24-hour `researchCache` keyed by the normalized keyword, add timeouts, and count Amazon searches against quota.

### H7. Insights model and logging do not match reality
`insights-agent.ts:305-309` defaults to variant **B (gpt-4o-mini)**, while the comment says "random 50/50" and the docs and pricing copy say GPT-4o. `insights/route.ts:81` always logs the model as `'gpt-4o'`. The cover analysis (`insights-agent.ts:316`) is labeled "parallel — non-blocking" but is awaited before the main call, which adds latency to every research run. **Fix:** decide on the model, log the model actually used, and run the cover analysis with `Promise.all`.

### H8. Internal error details are returned to clients
Many routes return `error.message` or `details`, for example `export-manuscript/route.ts:124` (`String(error)`), `insights`, `amazon-books/search` (raw Decodo error text), and `checkout`. These can leak vendor responses and internal paths. Return a generic message plus a request id, and log the full details server-side.

---

## 🟡 Medium

- **M1. No input size limits.** `authorNotes`, `comments[]`, `aiContext`, `keyword`, and `title` go straight into prompts. Large payloads inflate token cost and can push requests past `maxDuration`. Add a zod schema per route with max lengths.
- **M2. Comment resolution matches on `selectedText`** (`revise-section/route.ts:111-114`). Any other comment that quotes the same text is also marked resolved. Match on `id` only.
- **M3. N+1 queries on every approval** (`approve-section/route.ts:172-181`): one query per chapter to count approved sections. Use a `count()` aggregation over a `collectionGroup('sections')`, or keep a counter on the manuscript.
- **M4. Manuscript creation is not atomic** (`services.ts:673-707`). It runs 1 + N sequential `addDoc` calls, so a failure partway through leaves a half-built manuscript. Use a batch or move it to the server (C5).
- **M5. Anthropic integration.** The models are pinned to `claude-sonnet-4-6` and `claude-haiku-4-5` (`anthropic-client.ts:7-8`). Evaluate the current Claude models (Sonnet 5.5 and Haiku 5.5) on a fixed set of sections before switching. `extractJson` uses regex to parse prose. Prefer forced tool use or structured output so the JSON shape is guaranteed. The client is also built eagerly, unlike the lazy OpenAI client.
- **M6. No error boundaries.** There is no `app/error.tsx` or `global-error.tsx`. Because all sections are mounted at once, one render error blanks the whole dashboard.
- **M7. Projects rule allows ownership transfer.** The `update` rule does not pin `request.resource.data.userId == resource.data.userId` (`firestore.rules:26-27`).
- **M8. `alert()` and `window.confirm()` are still in use** (`MyProjects.tsx:199,201,231,258`; `BookOutline.tsx:231`). CLAUDE.md says to use Sonner for these.
- **M9. Personal data logged in the browser console** (`services.ts:52,125,141`, which logs full project objects). 39 `console.log` calls in total.
- **M10. Pricing transparency.** The "sections" quota counts every operation (§C4), so "200" sections really means about 60–100 written sections. Either rename the quota to something like "AI actions", or charge only drafts.

## ⚪ Low / cleanup

- **L1. Dead code (about 2,000 lines).**
  - Components with no importers: `SocialMedia`, `ContentGenerator`, `GeneratedContent` (only imported by dead code), `BookDetails`, `Analytics`, `AuthButtons`, `book-writer/ChapterEditor`, `ChapterSidebar`, `ContextPanel`, `SectionEditor`.
  - 20 of the 35 functions in `services.ts` are unused, including `createBookOutline`, `saveContentHistory`, and `addRelatedBook`, which write to collections the rules deny (`bookOutlines`, `contentHistory`, `relatedBooks`), and `migrateToMainCollections`.
  - Routes with no live caller: `write-chapter` (legacy whole-chapter writer, still charging quota), `my-book`, `social-media`, `validate-section`, `complete-chapter`, and `generate-website`, which is a stub that returns a fake `example.com` URL.
  - Leftover files: `app/api/amazon-books/search/route.ts.rapid_api` and `example_rapidapi_response.json`.
- **L2. `functions/node_modules` is committed** (11,478 files, and `.git` is 110 MB). `functions/` and `insights/` are empty Cloud Functions scaffolds. Remove them or add them to `.gitignore`, then purge the history.
- **L3. Stale docs.** CLAUDE.md describes a 4-card nav with Social Media, routes "with no auth check", a "known" outline bug that is already fixed, and outdated env vars. `CODE_REVIEW.md`, `IMPROVEMENTS_SUMMARY.md`, and `plan.md` are obsolete, `BookWriter.md` and `llms.txt` (64 KB) are at the repo root, and there are stray `no/` and `data/` folders.
- **L4. Social feature is half-removed.** The `social` tier quota and backend exist, but there is no UI. Either ship the UI (backed by `social-agent.ts`) or remove the quota and the route.
- **L5. Single-page nav.** All sections are mounted and toggled by `display`, so there are no URLs, no back button, no shareable links, and every section's effects run at load.
- **L6.** `next lint` is deprecated (migrate to the ESLint CLI). Tremor is still a dependency even though it is being phased out. Plotly (~1 MB) is used only for small trend charts.
- **L7.** The large components (`BookResearch` 1,282 lines, `MyProjects` 1,104, `SectionBlock` 940, `BookWriter` 857, `BookOutline` 840) mix data fetching and UI. Extract hooks such as `useResearch` and `useManuscript` only when you next touch them.

## What's good

- The Book Writer context design is solid: rolling summaries, the last paragraph for transitions, sibling briefs fenced off in the prompt, and a style profile. It keeps prompts small and coherent.
- The revision agent edits only the commented passage (±200 words of context), skips overlapping comments, and reports skipped ones. This is a safe, minimal-diff approach.
- The lazy Admin and OpenAI clients fix secrets-at-build. Private-key parsing is robust. The pre-commit verify hook mirrors CI.
- The rules default to deny, billing fields are server-only (by intent), and `generationLogs` is server-write.
- The empty-draft guard and revision history cap (10) in `write-section` are thoughtful.
