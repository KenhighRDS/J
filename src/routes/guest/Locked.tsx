// Member pages as a guest sees them: made-up cards behind a blur. No real signal or report is ever sent to a guest.
import type { ReactNode } from "react";

function Locked({ title, blurb, children }: { title: string; blurb: string; children: ReactNode }) {
  return (
    <div className="relative mx-auto w-full max-w-2xl px-5 pt-5 pb-10">
      <h1 className="text-[28px] font-semibold tracking-tight">{title}</h1>
      <div aria-hidden className="pointer-events-none mt-5 select-none blur-[7px] saturate-50">{children}</div>
      <div className="absolute inset-x-5 top-28 flex justify-center">
        <div className="w-full max-w-sm rounded-[18px] border border-border bg-black/85 p-5 text-center shadow-[0_20px_60px_rgba(0,0,0,0.8)] backdrop-blur">
          <svg className="mx-auto" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></svg>
          <p className="mt-3 text-[17px] font-semibold">For members</p>
          <p className="mt-1.5 text-[14px] leading-relaxed text-muted">Members get {blurb}. To join, contact RDS or Kenny.</p>
        </div>
      </div>
    </div>
  );
}

const fake = [["Gold", "BUY", "+64.2"], ["USD/JPY", "SELL", "+31.0"], ["Gold", "SELL", "−18.5"], ["GBP/USD", "BUY", "+42.7"], ["Gold", "BUY", "+88.1"]];

export function LockedSignals() {
  return (
    <Locked title="Signals" blurb="every signal live, with entry, stop and target">
      <div className="flex flex-col gap-3">
        {fake.map(([s, d, p], i) => (
          <div key={i} className="rounded-[16px] border border-border bg-surface p-4">
            <div className="flex items-baseline justify-between"><span className="text-[19px] font-semibold">{s} <span className={d === "BUY" ? "text-buy" : "text-sell"}>{d}</span></span><span className="font-mono text-muted">{p}</span></div>
            <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-[14px]">{["Entry", "SL", "TP"].map((l) => <div key={l} className="rounded-[10px] bg-surface-2 px-3 py-2"><div className="font-sans text-[11px] text-muted">{l}</div>0000.00</div>)}</div>
          </div>
        ))}
      </div>
    </Locked>
  );
}

export function LockedReports() {
  return (
    <Locked title="Reports" blurb="every weekly and monthly report">
      <div className="flex flex-col gap-3">
        {["Weekly report", "Monthly report", "Weekly report", "Weekly report"].map((t, i) => (
          <div key={i} className="rounded-[16px] border border-border bg-surface p-4">
            <div className="flex justify-between text-[15px]"><span>{t}</span><span className="font-mono text-buy">+000.0</span></div>
            <div className="mt-3 h-16 rounded-[10px] bg-[linear-gradient(90deg,#141416,#1d1e21,#141416)]" />
          </div>
        ))}
      </div>
    </Locked>
  );
}

export function LockedResults() {
  return (
    <Locked title="Results" blurb="every result with its before and after charts">
      <div className="grid grid-cols-2 gap-3">
        {["This week", "Last week"].map((w) => (
          <div key={w} className="rounded-[16px] border border-border bg-surface p-4">
            <div className="text-[13px] text-muted">{w}</div>
            <div className="mt-1 font-mono text-[24px] text-buy">+000.0</div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-col gap-3">
        {fake.map(([s, d, p], i) => (
          <div key={i} className="flex items-center justify-between rounded-[16px] border border-border bg-surface p-4">
            <span className="text-[16px] font-medium">{s} <span className={d === "BUY" ? "text-buy" : "text-sell"}>{d}</span></span>
            <span className={`font-mono ${p.startsWith("+") ? "text-buy" : "text-sell"}`}>{p} pips</span>
          </div>
        ))}
      </div>
    </Locked>
  );
}
