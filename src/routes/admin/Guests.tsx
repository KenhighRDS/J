// Admin › Guests: one-time invite links for WhatsApp, each guest's access and watching, the videos, and the Kreyòl
// message bank the pushes are picked from.
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Button, Card, Empty, Field, Notice, Toggle } from "../../components/ui";
import { callFunction, supabase } from "../../lib/supabase";
import { agoShort } from "../../lib/format";
import { cleanHlsUrl, clock, showCode, timeLeft } from "../../lib/guest";
import { siteUrl } from "../../lib/platform";

interface Invite { id: string; code: string; name: string; guest_id: string | null; created_at: string; expires_at: string }
interface Progress { video_id: string; title: string; position: number; duration: number | null; watched: number; finished_at: string | null; updated_at: string }
export interface GuestRow {
  user_id: string; name: string; claimed_at: string; access_until: string; platform: string | null; installed: boolean; last_seen: string | null;
  banned_at: string | null; ban_reason: string | null; devices: number; pushes: number; opened: number; last_push_at: string | null; progress: Progress[];
}
export interface Video { id: string; title: string; hls_url: string; position: number; active: boolean }
export interface Message { id: string; kind: string; title: string; body: string; active: boolean; sent: number }

const KINDS: [string, string][] = [
  ["welcome", "Right after they open the link"], ["morning", "Morning, 7–9 am New York"], ["evening", "Evening, 7–9 pm New York"],
  ["win", "A trade closed in profit"], ["loss", "A trade closed at a loss"], ["day_up", "Evening total, day in profit (after 3 result pushes)"],
  ["day_down", "Evening total, day at a loss"], ["weekly_up", "Friday evening, week in profit"], ["weekly_down", "Friday evening, week at a loss"],
  ["stall", "Video paused for 12 hours"], ["finished", "Finished a video"], ["expired", "Their 3 days ended"],
];
const PLATFORM: Record<string, string> = { ios: "iPhone app", android_app: "Android app", android_web: "Android web app", other: "Browser" };
const link = (code: string) => `${siteUrl}/g/${code}`;
const whatsapp = (name: string, code: string) => `https://wa.me/?text=${encodeURIComponent(`${name.split(" ")[0]}, men aksè w pou videyo J yo 👇\n${link(code)}\n\nOuvri l sou telefòn ou. Lyen an mache yon sèl fwa.`)}`;

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export function AdminGuests({ preview }: { preview?: { invites: Invite[]; guests: GuestRow[]; videos: Video[]; messages: Message[] } }) {
  const [tab, setTab] = useState<"guests" | "videos" | "messages">("guests");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (key: string, fn: () => Promise<unknown>, ok?: string, after?: () => Promise<void>) => {
    setBusy(key); setMsg(null);
    try { await fn(); if (ok) setMsg({ ok: true, text: ok }); await after?.(); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Failed" }); }
    setBusy(null);
  };
  const ctx = { busy, act };
  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Guests sections" className="inline-flex rounded-[12px] border border-border p-1 text-[14px]">
        {(["guests", "videos", "messages"] as const).map((t) => (
          <button key={t} role="tab" type="button" aria-selected={tab === t} onClick={() => { setTab(t); setMsg(null); }} className={`focus-ring rounded-[9px] px-3.5 py-1.5 capitalize ${tab === t ? "bg-surface-2 text-text" : "text-muted"}`}>{t}</button>
        ))}
      </div>
      {msg && <Notice tone={msg.ok ? "ok" : "warn"}>{msg.text}</Notice>}
      {tab === "guests" ? <GuestsTab {...ctx} preview={preview} /> : tab === "videos" ? <VideosTab {...ctx} preview={preview?.videos} /> : <MessagesTab {...ctx} preview={preview?.messages} />}
    </div>
  );
}

/** A compact action (the kit's Button is a full-height control). */
function Small({ children, tone = "ghost", busy, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "ghost" | "quiet" | "danger"; busy?: boolean }) {
  const look = { ghost: "border border-border text-text", quiet: "text-muted hover:text-text", danger: "border border-sell/50 text-sell" }[tone];
  return <button type="button" disabled={busy || rest.disabled} className={`focus-ring inline-flex h-9 items-center justify-center rounded-[12px] px-3 text-[14px] transition active:scale-[0.98] disabled:opacity-40 ${look}`} {...rest}><span className="text-[14px]">{busy ? "…" : children}</span></button>;
}

type Ctx = { busy: string | null; act: (key: string, fn: () => Promise<unknown>, ok?: string, after?: () => Promise<void>) => Promise<void> };

function CopyLink({ code, name }: { code: string; name: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap gap-2">
      <Small onClick={() => void navigator.clipboard.writeText(link(code)).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); })}>{copied ? "Copied" : "Copy link"}</Small>
      <a href={whatsapp(name, code)} target="_blank" rel="noreferrer" className="focus-ring inline-flex h-9 items-center rounded-[12px] border border-border px-3 text-[14px]">Send on WhatsApp</a>
    </div>
  );
}

function GuestsTab({ busy, act, preview }: Ctx & { preview?: { invites: Invite[]; guests: GuestRow[] } }) {
  const [data, setData] = useState<{ invites: Invite[]; guests: GuestRow[] } | null>(preview ?? null);
  const [name, setName] = useState("");
  const [made, setMade] = useState<{ code: string; name: string } | null>(null);
  const load = useCallback(async () => { if (!preview) setData(await rpc("admin_guests")); }, [preview]);
  useEffect(() => { void load(); }, [load]);
  const create = (e: FormEvent) => {
    e.preventDefault();
    void act("new", async () => { const r = await rpc<{ code: string; name: string }>("admin_guest_invite", { p_name: name.trim() }); setMade(r); setName(""); }, undefined, load);
  };
  const relink = (g: GuestRow) => act(`l${g.user_id}`, async () => { const r = await rpc<{ code: string; name: string }>("admin_guest_invite", { p_name: g.name, p_guest: g.user_id }); setMade(r); }, `New link for ${g.name}. Their old phone is signed out when they open it.`, load);
  if (!data) return null;
  return (
    <>
      <form onSubmit={create} className="space-y-3">
        <div className="grid grid-cols-[1fr_auto] items-end gap-3">
          <Field label="New guest" value={name} onChange={(e) => setName(e.target.value)} placeholder="Their name" maxLength={60} required />
          <Button type="submit" busy={busy === "new"} disabled={!name.trim()}>Make link</Button>
        </div>
        <p className="text-[13px] text-muted">The link works once, on one phone, for 7 days. Their 3 days start when they open it.</p>
      </form>
      {made && (
        <Card className="space-y-3 p-4">
          <p className="text-[15px]">Link for <b className="font-medium">{made.name}</b></p>
          <p className="break-all font-mono text-[13px] text-muted">{link(made.code)}</p>
          <CopyLink code={made.code} name={made.name} />
        </Card>
      )}
      {data.invites.length > 0 && (
        <section>
          <h2 className="mb-2 text-[15px] font-semibold">Links not opened yet</h2>
          <Card>
            {data.invites.map((i) => (
              <div key={i.id} className="space-y-2 border-b border-border px-4 py-3 last:border-b-0">
                <div className="flex items-baseline gap-2">
                  <p className="min-w-0 flex-1 truncate text-[15px]">{i.name}{i.guest_id && <span className="text-muted"> · new phone</span>}</p>
                  <span className="font-mono text-[13px] text-muted">{showCode(i.code)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <CopyLink code={i.code} name={i.name} />
                  <Small tone="quiet" busy={busy === `v${i.id}`} onClick={() => act(`v${i.id}`, () => rpc("admin_guest_revoke_invite", { p_id: i.id }), "Link cancelled", load)}>Cancel link</Small>
                  <span className="ml-auto text-[12px] text-muted">expires in {timeLeft(new Date(i.expires_at).getTime() - Date.now())}</span>
                </div>
              </div>
            ))}
          </Card>
        </section>
      )}
      <section>
        <h2 className="mb-2 text-[15px] font-semibold">Guests</h2>
        {data.guests.length === 0 ? <Card><Empty title="No guests yet" body="Make a link above and send it on WhatsApp." /></Card> : (
          <div className="space-y-3">{data.guests.map((g) => <GuestCard key={g.user_id} g={g} busy={busy} act={act} load={load} relink={relink} />)}</div>
        )}
      </section>
    </>
  );
}

function GuestCard({ g, busy, act, load, relink }: Ctx & { g: GuestRow; load: () => Promise<void>; relink: (g: GuestRow) => Promise<void> }) {
  const left = new Date(g.access_until).getTime() - Date.now();
  const status = g.banned_at ? `Removed${g.ban_reason && g.ban_reason !== "admin" ? ` (${g.ban_reason})` : ""}` : left > 0 ? `${timeLeft(left)} left` : "Expired";
  return (
    <Card className="p-4">
      <div className="flex items-baseline gap-2">
        <p className="min-w-0 flex-1 truncate text-[17px] font-medium">{g.name}</p>
        <span className={`text-[13px] ${g.banned_at ? "text-sell" : left > 0 ? "text-buy" : "text-muted"}`}>{status}</span>
      </div>
      <p className="mt-1 text-[13px] text-muted">
        {PLATFORM[g.platform ?? "other"] ?? "Browser"} · notifications {g.devices > 0 ? "on" : "off"} · opened {g.opened} of {g.pushes} pushes · seen {agoShort(g.last_seen)}
      </p>
      {g.progress.length > 0 && (
        <ul className="mt-3 space-y-2">
          {g.progress.map((p) => (
            <li key={p.video_id}>
              <div className="flex justify-between text-[13px]"><span className="truncate">{p.title}</span><span className="ml-2 shrink-0 text-muted tabular">{p.finished_at ? "Finished" : `${clock(p.position)}${p.duration ? ` / ${clock(p.duration)}` : ""}`}</span></div>
              <div className="mt-1 h-[3px] rounded-full bg-white/10"><div className="chrome-bg h-full rounded-full" style={{ width: `${p.finished_at ? 100 : p.duration ? Math.min(100, (p.position / p.duration) * 100) : 0}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Small busy={busy === `e3${g.user_id}`} onClick={() => act(`e3${g.user_id}`, () => rpc("admin_guest_extend", { p_user: g.user_id, p_days: 3 }), `${g.name}: 3 more days`, load)}>+3 days</Small>
        <Small busy={busy === `e7${g.user_id}`} onClick={() => act(`e7${g.user_id}`, () => rpc("admin_guest_extend", { p_user: g.user_id, p_days: 7 }), `${g.name}: 7 more days`, load)}>+7 days</Small>
        <Small busy={busy === `l${g.user_id}`} onClick={() => void relink(g)}>Link for a new phone</Small>
        <Small tone={g.banned_at ? "ghost" : "danger"} busy={busy === `b${g.user_id}`} onClick={() => act(`b${g.user_id}`, () => rpc("admin_guest_ban", { p_user: g.user_id, p_on: !g.banned_at }), g.banned_at ? `${g.name} can watch again` : `${g.name} removed`, load)}>{g.banned_at ? "Give access back" : "Remove access"}</Small>
        <Small tone="quiet" busy={busy === `d${g.user_id}`}
          onClick={() => { if (window.confirm(`Delete ${g.name}? Their pushes stop and their history is erased.`)) void act(`d${g.user_id}`, () => callFunction("guest", { action: "remove", user_id: g.user_id }), `${g.name} deleted`, load); }}>Delete</Small>
      </div>
    </Card>
  );
}

function VideosTab({ busy, act, preview }: Ctx & { preview?: Video[] }) {
  const [videos, setVideos] = useState<Video[] | null>(preview ?? null);
  const [signed, setSigned] = useState<boolean | null>(preview ? false : null);
  const [edit, setEdit] = useState<{ id: string | null; title: string; url: string } | null>(null);
  const load = useCallback(async () => { if (!preview) setVideos(await rpc("admin_guest_videos")); }, [preview]);
  useEffect(() => { void load(); if (!preview) void callFunction<{ signed_links: boolean }>("guest", { action: "status" }).then((s) => setSigned(s.signed_links)).catch(() => setSigned(null)); }, [load, preview]);
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    void act("save", () => rpc("admin_guest_video_save", { p_id: edit.id, p_title: edit.title, p_url: tidyUrl(edit.url), p_active: true }), edit.id ? "Video saved" : "Video added", async () => { setEdit(null); await load(); });
  };
  if (!videos) return null;
  return (
    <>
      {signed === false && <Notice tone="warn">Video links are not signed yet, so a copied link keeps working. Turn on token authentication in Bunny and add the key as the Supabase secret BUNNY_TOKEN_KEY.</Notice>}
      {signed === true && <Notice tone="ok">Video links are signed and stop working after 6 hours.</Notice>}
      {edit ? (
        <form onSubmit={save} className="space-y-3">
          <Field label="Title" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} maxLength={120} required />
          <Field label="HLS link" hint="From Bunny Stream: the video's HLS playlist URL (ends in playlist.m3u8)." value={edit.url} onChange={(e) => setEdit({ ...edit, url: e.target.value })} inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="https://vz-….b-cdn.net/…/playlist.m3u8" required />
          <div className="flex gap-2"><Button type="submit" busy={busy === "save"}>{edit.id ? "Save video" : "Add video"}</Button><Button type="button" variant="quiet" onClick={() => setEdit(null)}>Cancel</Button></div>
        </form>
      ) : <Button type="button" onClick={() => setEdit({ id: null, title: "", url: "" })}>Add a video</Button>}
      {videos.length === 0 ? <Card><Empty title="No videos yet" body="Guests see the videos in this order." /></Card> : (
        <Card>
          {videos.map((v, i) => (
            <div key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-3 last:border-b-0">
              <span className="w-5 font-mono text-[13px] text-muted">{i + 1}</span>
              <div className="min-w-0 flex-1 basis-[55%]">
                <p className={`truncate text-[15px] ${v.active ? "" : "text-muted line-through"}`}>{v.title}</p>
                <p className="truncate font-mono text-[12px] text-muted">{v.hls_url}</p>
              </div>
              <div className="ml-auto flex items-center gap-1">
                <button type="button" aria-label={`Move ${v.title} up`} disabled={i === 0 || busy !== null} className="focus-ring grid h-9 w-9 place-items-center rounded-full text-muted disabled:opacity-30" onClick={() => act(`u${v.id}`, () => rpc("admin_guest_video_move", { p_id: v.id, p_up: true }), undefined, load)}>↑</button>
                <button type="button" aria-label={`Move ${v.title} down`} disabled={i === videos.length - 1 || busy !== null} className="focus-ring grid h-9 w-9 place-items-center rounded-full text-muted disabled:opacity-30" onClick={() => act(`n${v.id}`, () => rpc("admin_guest_video_move", { p_id: v.id, p_up: false }), undefined, load)}>↓</button>
                <Toggle on={v.active} label={`Show ${v.title}`} onChange={(on) => void act(`t${v.id}`, () => rpc("admin_guest_video_save", { p_id: v.id, p_title: v.title, p_url: v.hls_url, p_active: on }), on ? "Shown to guests" : "Hidden from guests", load)} />
                <Small tone="quiet" onClick={() => setEdit({ id: v.id, title: v.title, url: v.hls_url })}>Edit</Small>
                <Small tone="quiet" onClick={() => { if (window.confirm(`Delete ${v.title}? Guests' progress on it is erased.`)) void act(`x${v.id}`, () => rpc("admin_guest_video_delete", { p_id: v.id }), "Video deleted", load); }}>Delete</Small>
              </div>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}

function MessagesTab({ busy, act, preview }: Ctx & { preview?: Message[] }) {
  const [messages, setMessages] = useState<Message[] | null>(preview ?? null);
  const [edit, setEdit] = useState<{ id: string | null; kind: string; title: string; body: string } | null>(null);
  const load = useCallback(async () => { if (!preview) setMessages(await rpc("admin_guest_messages")); }, [preview]);
  useEffect(() => { void load(); }, [load]);
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    void act("msave", () => rpc("admin_guest_message_save", { p_id: edit.id, p_kind: edit.kind, p_title: edit.title, p_body: edit.body, p_active: true }), "Message saved", async () => { setEdit(null); await load(); });
  };
  if (!messages) return null;
  return (
    <>
      <p className="text-[14px] leading-relaxed text-muted">
        Pushes are picked from here, never the same one to a guest within 2 weeks. You can use {"{name}"}, {"{pips}"} (52.5), {"{signed}"} (+52.5 or -32), {"{symbol}"} (Gold), {"{wins}"}, {"{losses}"} and {"{video}"}.
      </p>
      {KINDS.map(([kind, when]) => {
        const list = messages.filter((m) => m.kind === kind);
        return (
          <section key={kind}>
            <div className="mb-2 flex items-baseline gap-2">
              <h2 className="text-[15px] font-semibold">{when} <span className="whitespace-nowrap text-[13px] font-normal text-muted">{list.filter((m) => m.active).length} on</span></h2>
              <button type="button" className="focus-ring ml-auto rounded-[8px] px-2 py-1 text-[14px] text-muted" onClick={() => setEdit({ id: null, kind, title: "", body: "" })}>Add</button>
            </div>
            {(list.length > 0 || (edit?.kind === kind && edit.id === null)) && <Card>
              {edit && edit.kind === kind && edit.id === null && <Editor edit={edit} setEdit={setEdit} save={save} busy={busy === "msave"} />}
              {list.map((m) => edit?.id === m.id ? <Editor key={m.id} edit={edit} setEdit={setEdit} save={save} busy={busy === "msave"} /> : (
                <div key={m.id} className="border-b border-border px-4 py-3 last:border-b-0">
                  <div className="flex items-start gap-3">
                    <div className={`min-w-0 flex-1 ${m.active ? "" : "opacity-50"}`}>
                      <p className="text-[15px] font-medium">{m.title}</p>
                      <p className="mt-0.5 text-[14px] leading-snug text-muted">{m.body}</p>
                    </div>
                    <Toggle on={m.active} label={`Use "${m.title}"`} onChange={(on) => void act(`m${m.id}`, () => rpc("admin_guest_message_save", { p_id: m.id, p_kind: m.kind, p_title: m.title, p_body: m.body, p_active: on }), undefined, load)} />
                  </div>
                  <div className="mt-2 flex items-center gap-3 text-[13px] text-muted">
                    <span>sent {m.sent}×</span>
                    <button type="button" className="focus-ring rounded-[6px] underline-offset-4 hover:underline" onClick={() => setEdit({ id: m.id, kind: m.kind, title: m.title, body: m.body })}>Edit</button>
                    <button type="button" className="focus-ring rounded-[6px] underline-offset-4 hover:underline" disabled={busy === `s${m.id}`} onClick={() => void act(`s${m.id}`, () => callFunction("guest", { action: "sample", message_id: m.id }), "Sent to your phone")}>Send to my phone</button>
                  </div>
                </div>
              ))}
            </Card>}
          </section>
        );
      })}
    </>
  );
}

function Editor({ edit, setEdit, save, busy }: { edit: { id: string | null; kind: string; title: string; body: string }; setEdit: (e: typeof edit | null) => void; save: (e: FormEvent) => void; busy: boolean }) {
  return (
    <form onSubmit={save} className="space-y-3 border-b border-border p-4 last:border-b-0">
      <Field label="Title" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} maxLength={80} required />
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-muted">Message</span>
        <textarea value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} maxLength={400} rows={3} required className="focus-ring w-full rounded-[14px] border border-border bg-surface-2 px-4 py-3 text-[15px] text-text" />
      </label>
      <div className="flex gap-2"><Button type="submit" busy={busy}>Save</Button><Button type="button" variant="quiet" onClick={() => setEdit(null)}>Cancel</Button></div>
    </form>
  );
}

/** A link copied from Bunny's dashboard may carry a short-lived token; the app signs its own. */
function tidyUrl(url: string): string {
  try { return cleanHlsUrl(url); } catch { return url.trim(); }
}
