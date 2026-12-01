"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Bell } from "lucide-react";
import { markNotificationsReadAction } from "@/app/report-actions";

export type NotificationItem = { id: string; kind: string; title: string; body: string; href: string | null; read: boolean; createdAt: string };

/** In-app notifications: delivered reports, finished or failed agent tasks. */
export function NotificationsCard({ unread, items }: { unread: number; items: NotificationItem[] }) {
  const router = useRouter(); const [busy, setBusy] = useState(false);
  return (
    <section id="notifications" aria-label="Notifications" className="mw-card">
      <h2 style={{ display: "flex", alignItems: "center", gap: 6 }}><Bell size={15} />Notifications{unread ? <span className="mw-status" aria-label={`${unread} unread`}>{unread}</span> : null}
        <span style={{ flex: 1 }} />
        {unread > 0 && <button type="button" className="p-tbtn" style={{ height: 24, fontSize: 12 }} disabled={busy} onClick={async () => { setBusy(true); await markNotificationsReadAction(); setBusy(false); router.refresh(); }}>Mark all read</button>}
      </h2>
      {!items.length && <p className="mw-muted">Scheduled reports and finished agent tasks show up here.</p>}
      <ul className="n-list">{items.slice(0, 10).map((n) => (
        <li key={n.id} className={n.read ? "" : "unread"}>
          <Link href={n.href ?? "#"} onClick={() => { if (!n.read) markNotificationsReadAction([n.id]); }}>
            <strong>{n.title}</strong>{n.body && <span className="mw-quote">{n.body}</span>}
            <span>{new Date(n.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
          </Link>
        </li>))}</ul>
    </section>
  );
}
