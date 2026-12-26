// Linking an MT5 to J, and the limits and trailing rule the EA follows.
import { useEffect, useState } from "react";
import { connectionCode, webRequestUrl, type Account, type Settings, type TerminalApi } from "../../lib/terminal/api";
import { LINK_CODE_MAX, pipSizeOf } from "../../lib/terminal/math";
import { accountNeed, ruleNote, RISK_CHOICES, type AutoStrategy, type AutotradeState } from "../../lib/terminal/autotrade";
import type { TagColour } from "../../lib/strategy";
import { StrategyTag } from "../../components/StrategyTag";
import { copyText } from "../../lib/clipboard";
import { Notice, Toggle } from "../../components/ui";
import eaSource from "../../../ea/J_Terminal.mq5?raw";
import bybitSource from "../../../ea/J_Bybit.mq5?raw";
import { useUnit } from "./unit";

const btn = "focus-ring h-10 rounded-[12px] border border-border px-4 text-[14px] text-text hover:bg-surface-2 disabled:opacity-40";
const primary = "focus-ring h-10 rounded-[12px] bg-text px-4 text-[14px] font-medium text-black disabled:opacity-40";

function downloadEa(bybit = false) {
  const url = URL.createObjectURL(new Blob([bybit ? bybitSource : eaSource], { type: "text/plain" }));
  const a = document.createElement("a"); a.href = url; a.download = bybit ? "J_Bybit.mq5" : "J_Terminal.mq5"; a.click();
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
  const bybit = useUnit() === "pct";
  const make = async () => {
    if (linked && !window.confirm(`A new code replaces the old one. ${bybit ? "J_Bybit" : "The EA in MT5"} stops until you paste the new code. Continue?`)) return;
    setBusy(true); setError(null);
    try { setCode(connectionCode(await api.newKey())); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : "Could not make a code."); } finally { setBusy(false); }
  };
  const step = "flex gap-3 py-3";
  const num = "mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border border-border font-mono text-[12px] text-chrome-2";
  const codeStep = (n: number, what: string) => (
    <li className={step}><span className={num}>{n}</span><div className="min-w-0 flex-1"><p className="text-[14px]">Make a connection code and paste it into the EA.</p>
      <p className="mt-1 text-[13px] text-muted">{what} The code is shown once and works like a key: do not share it.</p>
      {code ? <CopyLine label="Connection code" value={code} secret /> : null}
      {code && code.length > LINK_CODE_MAX ? <p role="alert" className="mt-2 text-[13px] leading-relaxed text-sell">This code is {code.length} characters and MT5 keeps only the first 247 of an input, so the EA will refuse it. J is missing its short public key; tell the admin.</p> : null}
      <button type="button" className={`${code ? btn : primary} mt-2`} disabled={busy} onClick={make}>{busy ? "Making…" : code || linked ? "Make a new code" : "Make connection code"}</button>
      {error ? <p role="alert" className="mt-2 text-[13px] text-sell">{error}</p> : null}</div></li>
  );
  if (bybit) return (
    <div className="max-w-[640px]">
      <h2 className="text-[18px] font-medium tracking-[-0.01em]">Link your Bybit account</h2>
      <p className="mt-1 max-w-[60ch] text-[14px] leading-relaxed text-muted">
        J trades Bybit's USDT futures through a second EA, J_Bybit, in the MT5 on your PC. Your Bybit API key stays in that EA and calls Bybit from your own internet line: J never sees the key, and nothing works while that MT5 is closed.
      </p>
      <ol className="mt-3 divide-y divide-border/60">
        <li className={step}><span className={num}>1</span><div className="min-w-0 flex-1"><p className="text-[14px]">Make a Bybit API key that can only trade.</p>
          <p className="mt-1 text-[13px] leading-relaxed text-muted">On Bybit: Account, API, Create New Key, System-generated. Choose Read-Write, tick Contract: Orders and Positions, and nothing under Wallet or Withdrawal. Bind it to your home IP address. Keep the secret in a safe place: it is never typed into J.</p></div></li>
        <li className={step}><span className={num}>2</span><div className="min-w-0 flex-1"><p className="text-[14px]">Download J_Bybit and compile it in MetaEditor.</p>
          <p className="mt-1 text-[13px] text-muted">In MT5: File, Open Data Folder, MQL5, Experts. Put the file there, open it, press Compile.</p>
          <button type="button" className={`${btn} mt-2`} onClick={() => downloadEa(true)}>Download J_Bybit.mq5</button></div></li>
        <li className={step}><span className={num}>3</span><div className="min-w-0 flex-1"><p className="text-[14px]">Allow MT5 to reach J and Bybit.</p>
          <p className="mt-1 text-[13px] text-muted">Tools, Options, Expert Advisors: tick "Allow WebRequest for listed URL" and add both addresses.</p>
          <CopyLine label="J address to allow" value={webRequestUrl} />
          <CopyLine label="Bybit address to allow" value="https://api.bybit.com" /></div></li>
        {codeStep(4, "Drag J_Bybit onto any one chart (not the one J_Terminal is on), paste the code, then your Bybit API key and secret.")}
        <li className={step}><span className={num}>5</span><div className="min-w-0 flex-1" role="status" aria-live="polite">
          {online && linked ? <p className="text-[14px] text-buy">Linked: Bybit account {account!.login?.replace(/^bybit-/, "")}.</p>
            : linked ? <p className="text-[14px] text-text">Your Bybit account is linked, but J_Bybit is not answering right now.</p>
            : <p className="flex items-center gap-2 text-[14px] text-text"><span className="h-2 w-2 rounded-full bg-text pulse" aria-hidden />Waiting for J_Bybit to call in…</p>}
          <p className="mt-1 text-[13px] text-muted">Start with the smallest size. New trades from J stay off until you switch them on in Settings.</p></div></li>
      </ol>
    </div>
  );
  return (
    <div className="max-w-[640px]">
      <h2 className="text-[18px] font-medium tracking-[-0.01em]">Link your MT5</h2>
      <p className="mt-1 max-w-[60ch] text-[14px] leading-relaxed text-muted">
        A small EA in your MT5 sends J your prices, candles and trades, and places the orders you send from here. J never gets your MT5 password, and the EA only works while that MT5 is running.
      </p>
      <ol className="mt-3 divide-y divide-border/60">
        <li className={step}><span className={num}>1</span><div className="min-w-0 flex-1"><p className="text-[14px]">Download the EA and compile it in MetaEditor.</p>
          <p className="mt-1 text-[13px] text-muted">In MT5: File, Open Data Folder, MQL5, Experts. Put the file there, open it, press Compile.</p>
          <button type="button" className={`${btn} mt-2`} onClick={() => downloadEa()}>Download J_Terminal.mq5</button></div></li>
        <li className={step}><span className={num}>2</span><div className="min-w-0 flex-1"><p className="text-[14px]">Allow MT5 to reach J.</p>
          <p className="mt-1 text-[13px] text-muted">Tools, Options, Expert Advisors: tick "Allow WebRequest for listed URL" and add this address.</p>
          <CopyLine label="Address to allow" value={webRequestUrl} /></div></li>
        {codeStep(3, "Drag J_Terminal onto any one chart, paste the code into \"Connection code from J\", and keep Algo Trading on.")}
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

const money = (v: number, cur: string | undefined) => `${v.toLocaleString("en-US")}${cur ? ` ${cur}` : ""}`;

/** One strategy MT5 can trade by itself: the switch, the risk per trade, its rule in pips and the account it needs. */
function AutoStrategyRow({ s, currency, busy, onSet }: { s: AutoStrategy; currency: string | undefined; busy: boolean; onSet: (enabled: boolean, risk: number) => void }) {
  const price = s.symbol ? (s.symbol.ask ?? s.symbol.bid ?? 0) : 0;
  const pip = s.symbol ? pipSizeOf({ s: s.symbol.symbol, digits: s.symbol.digits ?? 2 }) : 0;
  const need = accountNeed(s.symbol, s.rule, s.risk_pct);
  const locked = s.blocker != null && !s.enabled;
  const name = `Auto-trade ${s.label}`;
  return (
    <div className="py-2.5">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-[14px]">Auto-trade <StrategyTag strategy={{ key: s.key, name: s.label, tag: s.tag as TagColour | null }} /></span>
          <span className="mt-0.5 block text-[12px] text-muted">{s.blocker ? s.blocker : `Your MT5 opens each ${s.label} signal by itself, sized from your equity, and trails its stop. The signal alone never trades: your limits above still apply.`}</span>
        </span>
        <Toggle on={s.enabled} disabled={locked || busy} onChange={(v) => onSet(v, s.risk_pct)} label={name} />
      </div>
      <fieldset className="mt-3" disabled={locked || busy}>
        <legend className="text-[13px] text-muted">Risk per trade, of equity</legend>
        <div className="mt-1.5 grid max-w-[420px] grid-cols-6 gap-1.5">
          {RISK_CHOICES.map((r) => (
            <label key={r} className={`focus-within:ring-2 focus-within:ring-text/60 relative inline-flex h-8 min-w-0 cursor-pointer items-center justify-center rounded-[10px] border px-1 font-mono text-[12.5px] tabular transition ${r === s.risk_pct ? "border-text bg-text text-black" : "border-border text-text hover:bg-surface-2"} ${locked ? "cursor-not-allowed opacity-40" : ""}`}>
              <input type="radio" name={`risk-${s.key}`} value={r} checked={r === s.risk_pct} onChange={() => onSet(s.enabled, r)} className="sr-only" />
              {r}%
            </label>
          ))}
        </div>
      </fieldset>
      <p className="mt-3 text-[12px] leading-relaxed text-muted">{ruleNote(s.rule, price, pip)}</p>
      <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
        {need
          ? `At ${s.risk_pct}% and today's price, the smallest lot (${need.lot}) fits an account from ${money(need.full, currency)}. From ${money(need.half, currency)} it still opens at the smallest lot, risking up to ${+(s.risk_pct * 2).toFixed(2)}%. Below that, each trade is skipped.`
          : "Add the gold symbol to your watchlist to see the account size this risk needs."}
      </p>
    </div>
  );
}

function AutoTradeSection({ api, currency }: { api: TerminalApi; currency: string | undefined }) {
  const [state, setState] = useState<AutotradeState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { let live = true; api.autotrade().then((v) => { if (live) setState(v); }, (e) => { if (live) setError(e instanceof Error ? e.message : "Could not load."); }); return () => { live = false; }; }, [api]);
  if (!state || state.strategies.length === 0) return error ? <p role="alert" className="text-[13px] text-sell lg:col-span-2">{error}</p> : null;
  const set = async (key: string, enabled: boolean, risk: number) => {
    setError(null); setBusy(true);
    try { await api.autotradeSet(key, enabled, risk); setState(await api.autotrade()); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };
  return (
    <section className="lg:col-span-2" aria-labelledby="set-auto">
      <h3 id="set-auto" className="text-[15px] font-medium">Auto trading</h3>
      {state.paused ? <div className="mt-2"><Notice>Auto trading is paused for everyone while it is tested. Your choice is kept and starts working when the pause ends.</Notice></div> : null}
      <div className="mt-1 max-w-[640px] divide-y divide-border/60">
        {state.strategies.map((s) => <AutoStrategyRow key={s.key} s={s} currency={currency} busy={busy} onSet={(en, r) => set(s.key, en, r)} />)}
      </div>
      {error ? <p role="alert" className="mt-1 text-[13px] text-sell">{error}</p> : null}
    </section>
  );
}

export function SettingsPanel({ api, settings, account, online, onChanged }: { api: TerminalApi; settings: Settings; account: Account | undefined; online: boolean; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [relink, setRelink] = useState(false);
  const save = async (p: Partial<Settings>) => { setError(null); try { await api.saveSettings(p); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); } };
  const row = "flex items-center gap-3 py-2.5";
  const bybit = useUnit() === "pct", name = bybit ? "Bybit" : "MT5";
  return (
    <div className="grid gap-x-10 gap-y-6 p-4 lg:grid-cols-2">
      <section aria-labelledby="set-limits">
        <h3 id="set-limits" className="text-[15px] font-medium">Trading from J</h3>
        <div className="mt-1 divide-y divide-border/60">
          <div className={row}><span className="min-w-0 flex-1"><span className="block text-[14px]">Allow new trades from J</span><span className="block text-[12px] text-muted">Off: nothing new can be opened from here. Closing trades and moving stops still work.</span></span>
            <Toggle on={settings.trading_enabled} onChange={(v) => save({ trading_enabled: v })} label="Allow new trades from J" /></div>
          {bybit ? <NumRow label="Largest order, in USDT" hint="The size times the price. J_Bybit checks it again before it sends an order." value={settings.max_value ?? 1000} min={1} onSave={(v) => save({ max_value: v })} />
            : <NumRow label="Largest order, in lots" value={settings.max_lot} min={0.01} onSave={(v) => save({ max_lot: v })} />}
          <NumRow label="Most open trades" hint="Counts every open trade and pending order on the account." value={settings.max_positions} min={1} onSave={(v) => save({ max_positions: Math.round(v) })} />
          <NumRow label={`Daily loss limit${account?.currency ? `, ${account.currency}` : ""}`} hint={`0 means no limit. Past it, the EA refuses new trades until the next ${bybit ? "day (UTC)" : "broker day"}.`} value={settings.daily_loss_limit} onSave={(v) => save({ daily_loss_limit: v })} />
        </div>
      </section>
      {bybit ? null : <section aria-labelledby="set-trail">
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
      </section>}
      {bybit ? null : <AutoTradeSection api={api} currency={account?.currency ?? undefined} />}
      {error ? <p role="alert" className="text-[13px] text-sell lg:col-span-2">{error}</p> : null}
      <section className="lg:col-span-2" aria-labelledby="set-link">
        <h3 id="set-link" className="text-[15px] font-medium">{name} link</h3>
        <p className="mt-1 text-[13px] text-muted">
          {account?.login ? `Account ${account.login} on ${account.server}${account.company && account.company !== account.server ? `, ${account.company}` : ""}. EA ${account.ea_version ?? "?"}. ${online ? "Online." : "Offline."}` : `No ${bybit ? "J_Bybit" : "MT5"} has called in yet.`}
          {account?.trade_allowed === false ? (bybit ? " The Bybit key cannot trade: J_Bybit shows why on its chart." : " MT5 is not letting the EA trade: turn on Algo Trading.") : ""}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={() => setRelink((v) => !v)}>{relink ? "Hide setup steps" : "Setup steps and new code"}</button>
          <button type="button" className={`${btn} text-sell`} onClick={async () => { if (window.confirm(bybit ? "Unlink this Bybit account? J_Bybit stops talking to J. Open trades stay as they are on Bybit." : "Unlink this MT5? The EA stops talking to J. Open trades stay as they are in MT5.")) { await api.unlink(); onChanged(); } }}>Unlink</button>
        </div>
        {relink ? <div className="mt-4"><LinkSteps api={api} online={online} account={account} onChanged={onChanged} /></div> : null}
      </section>
    </div>
  );
}
