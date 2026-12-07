# Triage — Missing Items & Improvements

**Created:** 2026-12-05 · Source: [docs/CODE_REVIEW_2026-12.md](docs/CODE_REVIEW_2026-12.md) (review IDs in brackets) · Design: [DESIGN.md](DESIGN.md)

**Priority:** **P0** = fix before any more paid users or marketing (security, money, or a broken core flow) · **P1** = this sprint · **P2** = next sprint · **P3** = backlog
**Effort:** S ≤ ½ day · M ≈ 1–2 days · L ≈ 3–5 days

## P0 — Stop the bleeding

| ID | Item | Review | Effort | Done when |
|---|---|---|---|---|
| T-01 | **Verify Firebase ID tokens on every API route.** Add a `requireUser()` helper, send the Bearer token from an `authedFetch` client wrapper, and drop `userId` from bodies and queries | C1 | M | A request with no token or a forged `userId` gets 401. All 19 non-webhook routes use the helper |
| T-02 | **Ownership check on `/api/export-manuscript`** (comes free with T-01 plus an owner check) | C2 | S | Another user's projectId/manuscriptId returns 403 |
| T-03 | **Fix new-user doc creation.** Drop `subscriptionTier`, `isPremium`, and `operationsCount` from the client `setDoc`, and add try/catch/finally so `setLoading(false)` always runs | C3 | S | A fresh email signup against prod rules reaches the dashboard. Test with the rules emulator |
| T-04 | **Atomic, fair quota.** Use `runTransaction` for the check and increment, run access checks before charging, refund on failure, and stop charging approve/validate/complete/extract-style | C4, M10 | M | 10 parallel requests at limit−1 allow exactly 1. A failed generation leaves usage unchanged |
| T-05 | **Quota and auth on Amazon search and Trends**, plus a 24-hour keyword cache | C1, H6 | M | A repeat search within 24h makes 0 Decodo calls. Searches count against a tier limit |

## P1 — Correctness and billing integrity

| ID | Item | Review | Effort | Done when |
|---|---|---|---|---|
| T-06 | **Server-owned workflow state.** Lock `status`, `chapterNumber`, `sectionPlan`, and the counters in the rules, move manuscript creation to an API route, and cap Creator at 1 manuscript (or count chapters across manuscripts) | C5, M4 | L | A client write of `status:'approved'` is denied. A Creator cannot write a second "Chapter 1" |
| T-07 | **Generation lease and transactional transitions** for write, approve, and revise. Use a `generationStartedAt` lease that expires after 3 minutes, and recompute counters instead of `+1` | H1, H2 | M | Killing the process mid-generation lets the user retry after 3 minutes. Double-click produces one generation and one charge |
| T-08 | **First automated tests.** Add Vitest for `usage.ts`, `tiers`, `html-marks`, `extractJson`, and `isIndieBook`, plus `@firebase/rules-unit-testing` for `firestore.rules`. Wire them into `npm run verify` | — | M | CI and pre-commit run the tests. The rules tests cover T-03 and T-06 |
| T-09 | **Live tier in AuthContext** using `onSnapshot` on `users/{uid}` | H3 | S | Book Writer unlocks without a reload after the webhook lands |
| T-10 | **Stripe Customer Portal** route and "Manage plan" button | H4 | S | A user can cancel, and the webhook downgrades them |
| T-11 | **Webhook hardening.** Handle `canceled`, `incomplete_expired`, and `paused`, plus a `past_due` grace period. Use `set(..., {merge:true})`, add event-id idempotency, and remove the localhost URL fallbacks | H5 | S | Each subscription status maps to a defined tier. Replaying an event is a no-op |
| T-12 | **Generic error responses.** Stop returning `error.message`/`details` to clients, and log them server-side with a request id | H8 | S | No vendor or stack text appears in any 4xx or 5xx body |

## P2 — Quality, cost, UX

| ID | Item | Review | Effort | Done when |
|---|---|---|---|---|
| T-13 | Input validation with zod and max lengths on every route | M1 | M | Oversized `authorNotes` or comments get 400 |
| T-14 | Insights: pick a model, log the model actually used, and run cover analysis in parallel | H7 | S | `generationLogs.model` matches the call. p50 research latency drops |
| T-15 | Timeouts on Decodo, Trends, and model calls, and run the Trends calls in parallel instead of with a 2s sleep | H6 | S | No external call can hang past its timeout |
| T-16 | Evaluate current Claude models (Sonnet/Haiku 5.5) for draft and revise on 10 fixed sections, and replace `extractJson` with forced tool-use or structured JSON | M5 | M | A side-by-side quality and cost note exists. JSON parse failures are 0 |
| T-17 | `app/error.tsx` plus per-section error boundaries | M6 | S | A thrown error in one section leaves the others usable |
| T-18 | Comment resolution by `id` only | M2 | S | Duplicate quoted text does not resolve unrelated comments |
| T-19 | Replace `alert`/`confirm` with Sonner or a dialog, and remove `console.log` calls that print personal data | M8, M9 | S | `grep` finds no `alert(`, `confirm(`, or project-data logs |
| T-20 | Pin `userId` on project update in the rules | M7 | S | The rules test shows an ownership transfer is denied |
| T-21 | Replace the approve-section N+1 query with a count aggregation or counter | M3 | S | One query regardless of chapter count |
| T-22 | **Decision needed:** Social Media. Either ship the UI (form → `/api/social-media` → per-platform cards → save to project) or delete the backend and the `social` quota | L4 | M / S | Either the feature is reachable from the nav or no social code remains |
| T-23 | **Decision needed:** Creator plan value. Today it is "Chapter 1 only" with "full book coming soon". Define the paid path to chapter 2+ (the $99/book idea in `usage.ts:65`, or a higher tier) | — | M | Pricing page and gate copy describe a purchasable path to a full book |

## P3 — Cleanup and backlog

| ID | Item | Review | Effort |
|---|---|---|---|
| T-24 | Delete dead components, the 20 unused `services.ts` functions, and dead routes (`write-chapter`, `my-book`, `generate-website`, `validate-section`, `complete-chapter` if still unused, `.rapid_api` leftovers) | L1 | S |
| T-25 | Remove `functions/node_modules` from git (plus the empty `functions/` and `insights/` scaffolds if they are unused) and purge the history | L2 | S |
| T-26 | Refresh CLAUDE.md. Archive `CODE_REVIEW.md`, `IMPROVEMENTS_SUMMARY.md`, and `plan.md` into `docs/archive/`, and remove stray `no/` and `data/` | L3 | S |
| T-27 | Move to App Router URLs (`/projects`, `/research`, `/outline`, `/write/[pid]/[msid]`, `/pricing`) | L5 | L |
| T-28 | Swap Plotly for a light SVG or Recharts sparkline, finish removing Tremor, and migrate `next lint` to the ESLint CLI | L6 | M |
| T-29 | Extract data hooks from the 800–1,300-line section components when next touched | L7 | — |
| T-30 | Observability: Sentry or Cloud Error Reporting, plus a per-user daily AI-cost metric from `generationLogs` (log Book Writer calls too, which are not logged today) | — | M |
| T-31 | Rate limit per uid per minute (Firestore token bucket or App Hosting/Cloud Armor) as defense in depth beyond monthly quotas | — | M |

## Suggested sequencing

1. **Week 1:** T-03 (minutes, and possibly blocking all signups), then T-01 + T-02 together, then T-04, then T-05.
2. **Week 2:** T-08 first, so T-06 and T-07 land with tests. Then T-09–T-12.
3. **Then:** decisions T-22 and T-23, then P2 by cost impact (T-14, T-15, T-16).
