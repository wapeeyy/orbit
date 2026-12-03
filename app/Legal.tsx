import { ADMIN_WA_DISPLAY, adminWa } from "./contact";

/** Shared frame for the Privacy and Terms pages */
export default function Legal({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <main className="legal">
      <p className="small">
        <a href="/">← Back to ORBIT</a>
      </p>
      <h1>{title}</h1>
      <p className="muted small">Last updated: {updated}</p>
      <div className="card">{children}</div>
      <p className="muted small">
        Questions? WhatsApp the ORBIT admin: <a href={adminWa()}>{ADMIN_WA_DISPLAY}</a>
      </p>
      <footer className="muted small">
        <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a>
      </footer>
    </main>
  );
}
