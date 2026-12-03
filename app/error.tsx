"use client";

import { useEffect } from "react";
import { reportError } from "./wallet";

// Render crash: report it, show a plain message (never the raw error)
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => reportError(error, "render"), [error]);
  return (
    <main className="wrap" style={{ padding: "40px 16px", textAlign: "center" }}>
      <h2>Something went wrong on this screen.</h2>
      <p className="small muted">If you opened ORBIT from X, Telegram or Instagram, try Phantom or your normal browser.</p>
      <button className="tier-btn pro" onClick={() => retry()} style={{ marginTop: 12 }}>Try again</button>
    </main>
  );
}
