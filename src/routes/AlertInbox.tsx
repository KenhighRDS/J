// Alerts: what the terminal sent. A price that was reached, or a chart shape found on a watched timeframe.
// Members see what was sent to them and, with the Alerts switch on, what was sent to everyone.
import { useEffect, useState } from "react";
import { Empty, PageTitle, Spinner } from "../components/ui";
import { supabase } from "../lib/supabase";
import type { Notice } from "../lib/terminal/api";   // the type only: the terminal's code stays out of the app's first load

const fromServer = async (): Promise<Notice[]> => {
  const { data, error } = await supabase.rpc("terminal_notices_list");
  if (error) throw new Error(error.message);
  return (data ?? []) as Notice[];
};

const when = (iso: string) => new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function AlertInbox({ load = fromServer }: { load?: () => Promise<Notice[]> }) {
  const [rows, setRows] = useState<Notice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const get = () => { if (!document.hidden) load().then((r) => { if (alive) { setRows(r); setError(null); } }).catch((e) => { if (alive) setError(e instanceof Error ? e.message : "No connection."); }); };
    get();
    const t = setInterval(get, 20_000);
    return () => { alive = false; clearInterval(t); };
  }, [load]);
  return (
    <div className="mx-auto w-full max-w-md lg:max-w-3xl pb-6">
      <PageTitle>Alerts</PageTitle>
      {rows == null && !error ? <div className="flex justify-center py-16"><Spinner /></div> : null}
      {rows == null && error ? <p role="alert" className="px-4 text-[15px] text-muted">Could not load the alerts: {error}</p> : null}
      {rows?.length === 0 ? <Empty title="No alerts yet" body="When a watched price is reached or a chart shape appears, it is listed here and sent as a notification." /> : null}
      {rows?.length ? (
        <ul className="mx-4 divide-y divide-border rounded-[16px] border border-border bg-surface">
          {rows.map((n) => (
            <li key={n.id} className="flex gap-3 px-4 py-3">
              <span aria-hidden className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${n.kind === "price" ? "bg-[#e8c468]" : "bg-chrome-2"}`} />
              <div className="min-w-0 flex-1">
                <p className="text-[15px]">{n.title}</p>
                <p className="break-words text-[13px] leading-snug text-muted">{n.body}</p>
                <p className="mt-1 text-[12px] text-muted">{n.kind === "price" ? "Price alert" : "Pattern"}, {when(n.at)}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {rows?.length ? <p className="mx-4 mt-3 text-[12px] leading-relaxed text-muted">Alerts tell you what happened on a chart. They are not trade signals.</p> : null}
    </div>
  );
}
