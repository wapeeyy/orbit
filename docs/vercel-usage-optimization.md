# Vercel usage optimisation (Hobby, Fluid compute)

Goal: cut **provisioned memory (GB-hrs)**. Memory per instance is fixed (2 GB) on Hobby, so the only free lever is
**how long instances stay busy**. Every change below shortens busy time or skips work; prices, payments, gating
(free = 3 coins), trials and alerts are unchanged.

Branch `perf/vercel-memory-reduction` · backup tag `backup-pre-vercel-opt-2026-12-04` (= main at cc3f16a).

## Changes

| # | Change | Files | Expected effect |
|---|---|---|---|
| 1 | Whale watcher: **one pass per cron tick** (was a 48 s loop) with a short budget | `lib/whalewatch.ts`, `app/api/cron/route.ts` | biggest: ~45 s less busy time per minute |
| 2 | Discover list + verification built in the cron tick and stored in Redis (`discover:data`, 90 s); `/api/discover` only reads | `lib/discover.ts`, `app/api/discover/route.ts` | page views no longer start 15–60 s scans |
| 3 | Time limit on every upstream fetch (DexScreener, GeckoTerminal, Helius RPC, Telegram, Upstash); RPC 429 backoff capped in total | `lib/net.ts`, `lib/holders.ts`, `lib/dex.ts`, `lib/kv.ts`, `lib/telegram.ts`, chart/price/pairs/trades routes | no function hangs until `maxDuration` |
| 4 | `maxDuration` on every route (15–30 s; cron/picks keep theirs) | `app/api/**/route.ts` | worst case bounded |
| 5 | Optional `CRON_SECRET` (constant-time compare) on `/api/cron` and `/api/picks/refresh`; GitHub workflow sends it | `lib/cronauth.ts`, `.github/workflows/alerts.yml` | stops outside callers triggering paid work |
| 6 | `/api/token` result cached in Redis 90 s (after the access check) | `app/api/token/route.ts` | repeat scans of the same CA are instant |
| 7 | Picks: Redis set index instead of `KEYS`; Scalp rebuild every 10 min (env), budget env | `lib/picks.ts`, `app/api/picks/refresh/route.ts` | less Redis scan + RPC work |
| 8 | CDN cache headers on public data (pairs 20 s, trades 5 s, community 300 s) | pairs/trades/community routes | many viewers = one function call |
| 9 | Browser polling only while the tab is visible, with backoff on errors; Discover 60→90 s | `app/poll.ts`, Discover/Signals/Demo/AlertWatcher/Subscribe | hidden tabs stop calling the API |
| 10 | Tests | `tests/`, `npm run test:usage` | — |

## Environment variables (all optional)

| Name | Default | Meaning |
|---|---|---|
| `CRON_SECRET` | unset = routes open as before | Bearer token for the scheduler |
| `WHALE_BUDGET_MS` | 3000 (max 20000) | time the whale pass may spend sending alerts |
| `UPSTREAM_TIMEOUT_MS` | 8000 | per-request time limit for upstream APIs |
| `RPC_BACKOFF_MAX_MS` | 6000 | total wait allowed for RPC 429 retries |
| `PICKS_SCALP_EVERY_MIN` | 10 (min 3) | Scalp rebuild interval |
| `PICKS_BUDGET_MS` | 20000 (12000–45000) | time budget of one picks rebuild |

## Install

1. Merge the PR (after review), deploy as usual.
2. Optional but recommended: set `CRON_SECRET` in Vercel (Production + Preview) → redeploy → add
   `Authorization: Bearer <CRON_SECRET>` to the cron-job.org jobs and the same value as GitHub Actions secret.
3. Keep **one** scheduler (recommended: cron-job.org; disable the GitHub `ORBIT alerts` workflow). See README.

## Known trade-offs

- Whale alerts: one check per tick → alert delay up to ~1–2 min (was ~30 s).
- In-app smart-money check (AlertWatcher) pauses while the tab is hidden; Telegram alerts still run on the server.
- Scalp picks rebuild every 10 min (was 5). Set `PICKS_SCALP_EVERY_MIN=5` to restore.
- Not done: skipping picks when there are no Ultra users (no reliable count of web Ultra users; risk of stale picks).
- Watchlist, Chart and Txns call third-party APIs from the browser directly, so they don't use Vercel functions and were left alone.

## Tests run

- `npx tsc --noEmit`, `npm run build`: pass.
- `npm run test:usage` (mocked fetch + in-memory Redis, no network): 11/11 pass — CRON_SECRET compare,
  401 without bearer, single whale pass + lock release, rpc timeout and capped backoff, discover from Redis
  (free 3 + locked, paid full), cache headers.
- `next start` with a fake local Redis: cron 401/200, picks 401, discover 200 (3 coins + 5 locked) in ~7 ms.

## Cannot be verified without Vercel data

Actual GB-hrs saved, cold-start counts, real upstream latency/429 rates, CDN hit ratio. Check Vercel → Usage →
Fluid Provisioned Memory and Function Duration for 24–48 h after deploy and compare with the week before.

## Rollback

- Whole change: redeploy the previous production deployment in Vercel (instant), or `git revert` the merge commit.
- One part: `git revert <commit>` (commits are small and independent), or reset to tag `backup-pre-vercel-opt-2026-12-04`.
- Tunables: change the env vars above, no code change needed.
