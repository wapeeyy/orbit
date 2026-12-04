// Test doubles: an in-memory Upstash Redis REST server and a fetch router. No real network, no real keys.
type Val = string | Set<string> | string[];
export const db = new Map<string, Val>();

function redis(args: (string | number)[]): unknown {
  const [cmd0, key, ...rest] = args.map(String);
  const cmd = cmd0.toUpperCase();
  switch (cmd) {
    case "GET":
      return typeof db.get(key) === "string" ? db.get(key) : null;
    case "SET": {
      if (rest.includes("NX") && db.has(key)) return null;
      db.set(key, rest[0]);
      return "OK";
    }
    case "DEL":
      return db.delete(key) ? 1 : 0;
    case "INCR": {
      const n = Number(db.get(key) ?? 0) + 1;
      db.set(key, String(n));
      return n;
    }
    case "EXPIRE":
      return 1;
    case "SADD": {
      const s = (db.get(key) as Set<string>) ?? new Set<string>();
      rest.forEach((m) => s.add(m));
      db.set(key, s);
      return rest.length;
    }
    case "SREM":
      (db.get(key) as Set<string> | undefined)?.delete(rest[0]);
      return 1;
    case "SMEMBERS":
      return [...((db.get(key) as Set<string>) ?? [])];
    case "KEYS": {
      const re = new RegExp("^" + key.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
      return [...db.keys()].filter((k) => re.test(k));
    }
    case "LPUSH": {
      const l = (db.get(key) as string[]) ?? [];
      l.unshift(...rest);
      db.set(key, l);
      return l.length;
    }
    case "LTRIM":
      return "OK";
    case "LRANGE":
      return (db.get(key) as string[]) ?? [];
    default:
      throw new Error("fake redis: unsupported " + cmd);
  }
}

export type Route = (url: string, init: RequestInit) => Promise<Response> | Response | null;
export const calls: string[] = [];
let routes: Route[] = [];
export const onFetch = (r: Route) => routes.push(r);
export const resetFetch = () => {
  routes = [];
  calls.length = 0;
};

export const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });

export function install() {
  process.env.KV_REST_API_URL = "http://kv.test";
  process.env.KV_REST_API_TOKEN = "test-token";
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    if (url.startsWith("http://kv.test")) {
      const body = JSON.parse(String(init.body));
      if (url.endsWith("/pipeline")) return json((body as (string | number)[][]).map((c) => ({ result: redis(c) })));
      return json({ result: redis(body) });
    }
    for (const r of routes) {
      const res = await r(url, init);
      if (res) return res;
    }
    throw new Error("unexpected fetch in test: " + url);
  }) as typeof fetch;
}

/** A fetch that never answers until its AbortSignal fires */
export const hang = (init: RequestInit) =>
  new Promise<Response>((_, rej) => {
    // AbortSignal.timeout's timer doesn't keep Node alive; hold the loop open until it fires
    const keep = setInterval(() => {}, 50);
    init.signal?.addEventListener("abort", () => (clearInterval(keep), rej(init.signal!.reason)));
  });
