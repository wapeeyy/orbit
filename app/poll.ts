"use client";

/**
 * Repeat `run` every `ms` while the tab is visible. Hidden tab: nothing runs; when it becomes visible
 * again, `run` goes once at once and the timer restarts. `run` returning false (e.g. 429 / 5xx) doubles
 * the wait, up to 8×, until a call succeeds. Returns a stop function.
 */
export function pollVisible(run: () => unknown, ms: number | (() => number), opts: { now?: boolean } = {}): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let backoff = 1;
  const every = () => (typeof ms === "function" ? ms() : ms);
  const hidden = () => typeof document !== "undefined" && document.hidden;
  const schedule = () => {
    if (stopped || hidden()) return;
    timer = setTimeout(go, every() * backoff);
  };
  const go = async () => {
    timer = null;
    if (stopped) return;
    if (hidden()) return; // resumes on visibilitychange
    let ok: unknown = true;
    try {
      ok = await run();
    } catch {
      ok = false;
    }
    backoff = ok === false ? Math.min(backoff * 2, 8) : 1;
    schedule();
  };
  const onVis = () => {
    if (stopped || hidden()) return;
    if (timer) clearTimeout(timer);
    timer = null;
    go();
  };
  document.addEventListener("visibilitychange", onVis);
  if (opts.now) go();
  else schedule();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVis);
  };
}

/** false for a response that should slow the poll down (rate limit or server error) */
export const okStatus = (status: number) => !(status === 429 || status >= 500);
