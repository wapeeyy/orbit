// Time limits for calls to outside services, so a slow upstream can't keep a function (2 GB on Hobby) busy.

const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};

/** Per-request limit for upstream APIs (env UPSTREAM_TIMEOUT_MS, default 8000 ms) */
export const upstreamMs = () => num(process.env.UPSTREAM_TIMEOUT_MS, 8000);
/** Total wait allowed for 429 / "deprioritized" retries in rpc() (env RPC_BACKOFF_MAX_MS, default 6000 ms) */
export const rpcBackoffMaxMs = () => num(process.env.RPC_BACKOFF_MAX_MS, 6000);

/** AbortSignal that fires after the upstream limit */
export const upstream = (ms = upstreamMs()) => AbortSignal.timeout(ms);

/** True for the error fetch throws when an AbortSignal.timeout fires */
export const isTimeout = (e: unknown) => {
  const n = (e as { name?: string })?.name;
  return n === "TimeoutError" || n === "AbortError";
};
