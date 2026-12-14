// Linking an MT5 to J, and the limits and trailing rule the EA follows.
import { useEffect, useState } from "react";
import { connectionCode, webRequestUrl, type Account, type Settings, type TerminalApi } from "../../lib/terminal/api";
import { LINK_CODE_MAX } from "../../lib/terminal/math";
import { copyText } from "../../lib/clipboard";
import { Toggle } from "../../components/ui";
import eaSource from "../../../ea/J_Terminal.mq5?raw";

const btn = "focus-ring h-10 rounded-[12px] border border-border px-4 text-[14px] text-text hover:bg-surface-2 disabled:opacity-40";
const primary = "focus-ring h-10 rounded-[12px] bg-text px-4 text-[14px] font-medium text-black disabled:opacity-40";

function downloadEa() {
  const url = URL.createObjectURL(new Blob([eaSource], { type: "text/plain" }));
  const a = document.createElement("a"); a.href = url; a.download = "J_Terminal.mq5"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function CopyLine({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div className="mt-2 flex items-center gap-2 rounded-[12px] border border-border bg-surface-2 p-2 pl-3">
      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-chrome-2" aria-label={label}>{secret ? `${value.slice(0, 28)}…${value.slice(-6)}` : value}</span>
      <button type="button" className={`${btn} h-8 px-3 text-[13px]`} onClick={async () => { await copyText(value); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? "Copied" : "Copy"}</button>
    </div>
  );
}

/** The steps to connect an MT5. Shown until MT5 has called in, and again from "MT5 link" when a new code is needed. */
export function LinkSteps({ api, online, account, onChanged, preview }: { api: TerminalApi; online: boolean; account: Account | undefined; onChanged: () => void; preview?: string }) {
  const [code, setCode] = useState<string | null>(preview ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linked = account?.login != null;
  const make = async () => {
    if (linked && !window.confirm("A new code replaces the old one. The EA in MT5 stops until you paste the new code. Continue?")) return;
    setBusy(true); setError(null);
    try { setCode(connectionCode(await api.newKey())); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : "Could not make a code."); } finally { setBusy(false); }
  };
  const step = "flex gap-3 py-3";
  const num = "mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border border-border font-mono text-[12px] text-chrome-2";
  return (
    <div className="max-w-[640px]">
      <h2 className="text-[18px] font-medium tracking-[-0.01em]">Link your MT5</h2>
      <p className="mt-1 max-w-[60ch] text-[14px] leading-relaxed text-muted">
        A small EA in your MT5 sends J your prices, candles and trades, and places the orders you send from here. J never gets your MT5 password, and the EA only works while that MT5 is running.
      </p>
      <ol className="mt-3 divide-y divide-border/60">
        <li className={step}><span className={num}>1</span><div className="min-w-0 flex-1"><p className="text-[14px]">Download the EA and compile it in MetaEditor.</p>
          <p className="mt-1 text-[13px] text-muted">In MT5: File, Open Data Folder, MQL5, Experts. Put the file there, open it, press Compile.</p>
          <button type="button" className={`${btn} mt-2`} onClick={downloadEa}>Download J_Terminal.mq5</button></div></li>
        <li className={step}><span className={num}>2</span><div className="min-w-0 flex-1"><p className="text-[14px]">Allow MT5 to reach J.</p>
          <p className="mt-1 text-[13px] text-muted">Tools, Options, Expert Advisors: tick "Allow WebRequest for listed URL" and add this address.</p>
          <CopyLine label="Address to allow" value={webRequestUrl} /></div></li>
        <li className={step}><span className={num}>3</span><div className="min-w-0 flex-1"><p className="text-[14px]">Make a connection code and paste it into the EA.</p>
          <p className="mt-1 text-[13px] text-muted">Drag J_Terminal onto any one chart, paste the code into "Connection code from J", and keep Algo Trading on. The code is shown once and works like a key: do not share it.</p>
          {code ? <CopyLine label="Connection code" value={code} secret /> : null}
          {code && code.length > LINK_CODE_MAX ? <p role="alert" className="mt-2 text-[13px] leading-relaxed text-sell">This code is {code.length} characters and MT5 keeps only the first 247 of an input, so the EA will refuse it. J is missing its short public key; tell the admin.</p> : null}
          <button type="button" className={`${code ? btn : primary} mt-2`} disabled={busy} onClick={make}>{busy ? "Making…" : code || linked ? "Make a new code" : "Make connection code"}</button>
          {error ? <p role="alert" className="mt-2 text-[13px] text-sell">{error}</p> : null}</div></li>
        <li className={step}><span className={num}>4</span><div className="min-w-0 flex-1" role="status" aria-live="polite">
          {online && linked ? <p className="text-[14px] text-buy">Linked: account {account!.login} on {account!.server}.</p>
            : linked ? <p className="text-[14px] text-text">Account {account!.login} is linked, but MT5 is not answering right now.</p>
            : <p className="flex items-center gap-2 text-[14px] text-text"><span className="h-2 w-2 rounded-full bg-text pulse" aria-hidden />Waiting for MT5 to call in…</p>}
          <p className="mt-1 text-[13px] text-muted">Start on a demo account. New trades from J stay off until you switch them on below.</p></div></li>
      </ol>
    </div>
  );
}

function NumRow({ label, hint, value, onSave, step = "any", min = 0 }: { label: string; hint?: string; value: number; onSave: (v: number) => void; step?: string; min?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const id = `set-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  const commit = () => { const v = Number(text.replace(",", ".")); if (Number.isFinite(v) && v >= min && v !== value) onSave(v); else setText(String(value)); };
  return (
    <label htmlFor={id} className="flex items-center gap-3 py-2.5">
      <span className="min-w-0 flex-1"><span className="block text-[14px]">{label}</span>{hint ? <span className="block text-[12px] text-muted">{hint}</span> : null}</span>
      <input id={id} inputMode="decimal" step={step} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
        className="focus-ring h-9 w-[92px] rounded-[10px] border border-border bg-surface-2 px-2.5 text-right font-mono text-[14px] tabular outline-none" />
    </label>
  );
}

export function SettingsPanel({ api, settings, account, online, onChanged }: { api: TerminalApi; settings: Settings; account: Account | undefined; online: boolean; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [relink, setRelink] = useState(false);
  const save = async (p: Partial<Settings>) => { setError(null); try { await api.saveSettings(p); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); } };
  const row = "flex items-center gap-3 py-2.5";
  return (
    <div className="grid gap-x-10 gap-y-6 p-4 lg:grid-cols-2">
      <section aria-labelledby="set-limits">
        <h3 id="set-limits" className="text-[15px] font-medium">Trading from J</h3>
        <div className="mt-1 divide-y divide-border/60">
          <div className={row}><span className="min-w-0 flex-1"><span className="block text-[14px]">Allow new trades from J</span><span className="block text-[12px] text-muted">Off: nothing new can be opened from here. Closing trades and moving stops still work.</span></span>
            <Toggle on={settings.trading_enabled} onChange={(v) => save({ trading_enabled: v })} label="Allow new trades from J" /></div>
          <NumRow label="Largest order, in lots" value={settings.max_lot} min={0.01} onSave={(v) => save({ max_lot: v })} />
          <NumRow label="Most open trades" hint="Counts every open trade and pending order on the account." value={settings.max_positions} min={1} onSave={(v) => save({ max_positions: Math.round(v) })} />
          <NumRow label={`Daily loss limit${account?.currency ? `, ${account.currency}` : ""}`} hint="0 means no limit. Past it, the EA refuses new trades until the next broker day." value={settings.daily_loss_limit} onSave={(v) => save({ daily_loss_limit: v })} />
        </div>
      </section>
      <section aria-labelledby="set-trail">
        <h3 id="set-trail" className="text-[15px] font-medium">Trailing stops</h3>
        <div className="mt-1 divide-y divide-border/60">
          <div className={row}><span className="min-w-0 flex-1"><span className="block text-[14px]">Trail open trades</span><span className="block text-[12px] text-muted">Runs inside MT5, so it keeps working when this page is closed. A stop only ever moves closer.</span></span>
            <Toggle on={settings.trail_enabled} onChange={(v) => save({ trail_enabled: v })} label="Trail open trades" /></div>
          <div className={row}><span className="min-w-0 flex-1"><span className="block text-[14px]">Also trail trades of other EAs</span><span className="block text-[12px] text-muted">Off: only trades opened by hand or from J. Your gold and USDJPY EAs keep their own rules.</span></span>
            <Toggle on={settings.trail_scope === "all"} onChange={(v) => save({ trail_scope: v ? "all" : "manual" })} label="Also trail trades of other EAs" /></div>
          <NumRow label="Stop distance, in ATR" hint={`ATR ${settings.trail_atr_period} on ${settings.trail_atr_tf}, last closed bar. The gold EA uses 2.`} value={settings.trail_atr_mult} min={0.1} onSave={(v) => save({ trail_atr_mult: v })} />
          <NumRow label="Start after a profit of, in ATR" hint="The gold EA uses 1." value={settings.trail_start_atr} onSave={(v) => save({ trail_start_atr: v })} />
          <NumRow label="Move in steps of, in ATR" hint="The gold EA uses 0.25." value={settings.trail_step_atr} onSave={(v) => save({ trail_step_atr: v })} />
        </div>
      </section>
      {error ? <p role="alert" className="text-[13px] text-sell lg:col-span-2">{error}</p> : null}
      <section className="lg:col-span-2" aria-labelledby="set-link">
        <h3 id="set-link" className="text-[15px] font-medium">MT5 link</h3>
        <p className="mt-1 text-[13px] text-muted">
          {account?.login ? `Account ${account.login} on ${account.server}${account.company ? `, ${account.company}` : ""}. EA ${account.ea_version ?? "?"}. ${online ? "Online." : "Offline."}` : "No MT5 has called in yet."}
          {account?.trade_allowed === false ? " MT5 is not letting the EA trade: turn on Algo Trading." : ""}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={() => setRelink((v) => !v)}>{relink ? "Hide setup steps" : "Setup steps and new code"}</button>
          <button type="button" className={`${btn} text-sell`} onClick={async () => { if (window.confirm("Unlink this MT5? The EA stops talking to J. Open trades stay as they are in MT5.")) { await api.unlink(); onChanged(); } }}>Unlink</button>
        </div>
        {relink ? <div className="mt-4"><LinkSteps api={api} online={online} account={account} onChanged={onChanged} /></div> : null}
      </section>
    </div>
  );
}
