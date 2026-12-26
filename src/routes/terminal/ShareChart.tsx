// A picture of the chart for Instagram and the like: Post (1080x1350) or Story (1080x1920), drawn on a canvas of
// exactly that size whatever the screen. A second chart is rendered out of sight at the size of the picture's chart
// area, photographed, and set between a header (symbol, timeframe, last price, time) and a small footer.
// Nothing about the account goes in: no balance, no lot sizes, no profit.
import { useEffect, useRef, useState, type RefObject } from "react";
import { Chart, type ChartLine, type ChartTrade, type ChartView, type IndicatorKey } from "./Chart";
import type { Bar, Pattern } from "../../lib/terminal/types";
import { fmtPrice, TF_SECONDS } from "../../lib/terminal/math";
import { paint, type Drawing } from "../../lib/terminal/draw";
import { Button, Sheet } from "../../components/ui";
import { canDownloadDirectly, downloadDataUrl, sharePng } from "../../lib/share";

type Format = "post" | "story";
const FORMATS: { key: Format; label: string; w: number; h: number; top: number; bottom: number }[] = [
  { key: "post", label: "Post", w: 1080, h: 1350, top: 0, bottom: 0 },
  // Instagram lays its own controls over the top and the bottom of a story: nothing that matters goes there
  { key: "story", label: "Story", w: 1080, h: 1920, top: 250, bottom: 300 },
];
const SIDE = 48, HEAD = 200, FOOT = 96, SCALE = 2;
const SANS = `"Inter Variable", system-ui, sans-serif`, MONO = `"JetBrains Mono Variable", ui-monospace, monospace`;
const INK = "#f5f5f7", MUTED = "#8e8e93";

/** Where things go in the picture, in its own pixels. */
function layout(f: (typeof FORMATS)[number]) {
  const top = f.top, height = f.h - f.top - f.bottom;
  return { w: f.w, h: f.h, top, chart: { x: SIDE, y: top + HEAD, w: f.w - SIDE * 2, h: height - HEAD - FOOT } };
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
/** Bar times are the broker's server time: read them as they are, without the viewer's time zone. */
function when(t: number) {
  const d = new Date(t * 1000);
  return { text: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`, stamp: `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}` };
}
const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

/** Waits until the hidden chart has its size, its candles and the fonts, then hands back its picture. */
async function photograph(view: RefObject<ChartView | null>, w: number, alive: () => boolean, words: string): Promise<HTMLCanvasElement | null> {
  try { await Promise.all([document.fonts.load(`600 72px ${SANS}`, words), document.fonts.load(`400 30px ${SANS}`, words), document.fonts.load(`500 72px ${MONO}`, words)]); } catch { /* drawn with the fallback face */ }
  let same = 0, last = "";
  for (let i = 0; i < 240 && alive(); i++) {
    await frame();
    const v = view.current, stamp = v ? v.stamp() : "";
    same = stamp && stamp === last ? same + 1 : 0; last = stamp;
    if (!v || same < 2 || Math.abs(v.plot().w - w) > w / 2) continue;   // not laid out yet, or still moving
    const shot = v.screenshot();
    if (shot && shot.width > 0 && shot.height > 0) return shot;
  }
  return null;
}

type Shown = { symbol: string; tf: string; price: string; time: string; drawings: Drawing[]; pip?: number; unit?: "pips" | "pct" };
function compose(f: (typeof FORMATS)[number], shot: HTMLCanvasElement, view: ChartView, s: Shown): string {
  const L = layout(f), cv = document.createElement("canvas");
  cv.width = L.w; cv.height = L.h;
  const ctx = cv.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#000000"; ctx.fillRect(0, 0, L.w, L.h);
  const left = SIDE, right = L.w - SIDE, line1 = L.top + 112, line2 = L.top + 162;

  // header: the symbol and the price share a line and shrink together if a long symbol would run into the price
  ctx.textBaseline = "alphabetic";
  let big = 72;
  const widths = () => { ctx.font = `600 ${big}px ${SANS}`; const a = ctx.measureText(s.symbol).width; ctx.font = `500 ${big}px ${MONO}`; return a + ctx.measureText(s.price).width; };
  while (big > 40 && widths() > right - left - 56) big -= 4;
  ctx.fillStyle = INK;
  ctx.font = `600 ${big}px ${SANS}`; ctx.textAlign = "left"; ctx.letterSpacing = "-1.5px"; ctx.fillText(s.symbol, left, line1);
  ctx.font = `500 ${big}px ${MONO}`; ctx.textAlign = "right"; ctx.letterSpacing = "-1px"; ctx.fillText(s.price, right, line1);
  ctx.letterSpacing = "0px";
  ctx.fillStyle = MUTED;
  ctx.font = `500 32px ${SANS}`; ctx.textAlign = "left"; ctx.fillText(s.tf, left, line2);
  ctx.font = `400 30px ${SANS}`; ctx.textAlign = "right"; ctx.fillText(s.time, right, line2);

  // the chart, then the drawings in the same place they have on it
  // (the hidden chart is as many CSS pixels as this area is picture pixels, so its positions carry over one to one;
  // its photo comes at the screen's pixel ratio and is drawn into the area at the picture's)
  const C = L.chart, plot = view.plot();
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(shot, C.x, C.y, C.w, C.h);
  ctx.save();
  ctx.translate(C.x, C.y);
  paint(ctx, s.drawings, view.toXY, { scale: SCALE, w: plot.w, h: plot.h, pip: s.pip, unit: s.unit });
  ctx.restore();

  // footer: the mark and the one line that has to be there
  const base = C.y + C.h + 60;
  const chrome = ctx.createLinearGradient(0, base - 32, 0, base + 2);
  chrome.addColorStop(0, "#ffffff"); chrome.addColorStop(0.55, "#bfc3c9"); chrome.addColorStop(1, "#6e7279");
  ctx.textAlign = "left";
  ctx.font = `700 42px ${SANS}`; ctx.fillStyle = chrome; ctx.fillText("J", left, base);
  const mark = ctx.measureText("J").width;
  ctx.font = `400 28px ${SANS}`; ctx.fillStyle = MUTED; ctx.fillText("Analysis, not advice.", left + mark + 20, base - 2);
  return cv.toDataURL("image/png");
}

export function ShareChart(props: {
  symbol: string; tf: string; bars: Bar[]; digits: number; tick: number; lines: ChartLine[]; indicators: IndicatorKey[]; pattern: Pattern | null; drawings: Drawing[]; trades?: ChartTrade[];
  /** seconds in a candle of the timeframe the pattern was found on; how long and short boxes tell distances */
  patternSec?: number; pip?: number; unit?: "pips" | "pct";
  /** the stretch of bars the chart shows on screen: the picture shows the same */
  range?: { from: number; to: number } | null; onClose: () => void;
}) {
  const { onClose } = props;
  // the picture is of the moment the dialog opened: a price ticking underneath must not redraw it every second
  const [snap] = useState(() => ({
    symbol: props.symbol, tf: props.tf, bars: props.bars, digits: props.digits, tick: props.tick, indicators: props.indicators, pattern: props.pattern, drawings: props.drawings, trades: props.trades ?? [], range: props.range ?? null,
    patternSec: props.patternSec, pip: props.pip ?? 0, unit: props.unit ?? "pips",
    // price levels only: the notes beside them go, lot sizes come off the labels ("Buy 0.10" becomes "Buy"), and a change still on its way is left out
    lines: props.lines.filter((l) => l.tone !== "ghost").map((l): ChartLine => ({ id: l.id, price: l.price, tone: l.tone, label: l.label.replace(/\s+\d+(?:[.,]\d+)?\s*$/, ""), draggable: false })),
  }));
  const [format, setFormat] = useState<Format>("post");
  // one picture per size, kept so that going back to a size does not draw it again (null: it could not be drawn)
  const [made, setMade] = useState<Partial<Record<Format, string | null>>>({});
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const view = useRef<ChartView | null>(null), root = useRef<HTMLDivElement>(null), first = useRef<HTMLButtonElement>(null);

  const f = FORMATS.find((x) => x.key === format)!, L = layout(f);
  const lastBar = snap.bars[snap.bars.length - 1] as Bar | undefined;
  const empty = !lastBar;
  const pending = !empty && made[format] === undefined;
  const url = made[format] ?? null;
  const filename = lastBar ? `${snap.symbol.replace(/[^A-Za-z0-9._-]/g, "") || "chart"}-${snap.tf}-${when(lastBar.t).stamp}.png` : "";

  useEffect(() => {
    if (!lastBar || !pending) return;
    let alive = true;
    const shown: Shown = { symbol: snap.symbol, tf: snap.tf, price: fmtPrice(lastBar.c, snap.digits), time: when(lastBar.t).text, drawings: snap.drawings, pip: snap.pip, unit: snap.unit };
    photograph(view, L.chart.w, () => alive, `${shown.symbol}${shown.tf}${shown.price}${shown.time}J Analysis, not advice.`)
      .then((shot) => { if (alive) { const url = shot && view.current ? compose(f, shot, view.current, shown) : null; setMade((m) => ({ ...m, [format]: url })); } })
      .catch(() => { if (alive) setMade((m) => ({ ...m, [format]: null })); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [format]);

  // the dialog takes the keyboard while it is open and gives it back to where it was
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const box = root.current?.closest<HTMLElement>('[role="dialog"]') ?? root.current;
      if (!box) return;
      const stops = [...box.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]")].filter((el) => !el.closest("[inert]"));
      if (!stops.length) return;
      const at = stops.indexOf(document.activeElement as HTMLElement);
      if (at < 0 || (e.shiftKey && at === 0) || (!e.shiftKey && at === stops.length - 1)) { e.preventDefault(); stops[e.shiftKey ? stops.length - 1 : 0].focus(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("keydown", onKey, true); before?.focus?.(); };
  }, []);

  const share = async () => {
    if (!url) return;
    setBusy(true); setSaid(null);
    try { const how = await sharePng(url, filename, `${snap.symbol} ${snap.tf}`); setSaid(how === "downloaded" ? `Saved as ${filename}.` : null); }
    catch { setSaid("Sharing did not work on this device."); }
    finally { setBusy(false); }
  };
  const download = () => { if (!url) return; downloadDataUrl(url, filename); setSaid(`Saved as ${filename}.`); };
  const failed = !empty && !pending && !url;

  return (
    <Sheet open onClose={onClose} title="Share this chart">
      <div ref={root} className="jt">
        <div className="flex gap-1 rounded-[12px] border border-border p-1" role="group" aria-label="Picture size">
          {FORMATS.map((x, i) => (
            <button key={x.key} ref={i === 0 ? first : undefined} type="button" aria-pressed={format === x.key} onClick={() => { setFormat(x.key); setSaid(null); }}
              className={`focus-ring flex h-10 flex-1 items-center justify-center gap-2 rounded-[10px] ${format === x.key ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`}>
              <span className="text-[14px]">{x.label}</span><span className="font-mono text-[12px] tabular text-muted">{x.w} × {x.h}</span>
            </button>
          ))}
        </div>

        <div className="mt-3 grid h-[min(44vh,380px)] place-items-center">
          <div className="relative h-full overflow-hidden rounded-[10px] border border-border bg-black" style={{ aspectRatio: `${f.w} / ${f.h}` }}>
            {url ? <img src={url} alt={`${snap.symbol} ${snap.tf} chart as it will be shared`} className="block h-full w-full" draggable={false} />
              : <p role="status" className="absolute inset-0 grid place-items-center px-4 text-center text-[13px] leading-snug text-muted">{empty ? "No candles to share yet." : failed ? "The picture could not be drawn. Close this and try again." : "Drawing the picture…"}</p>}
          </div>
        </div>

        <p className="mt-3 text-[13px] leading-snug text-muted">The chart, its levels and what you drew. Your balance, lot sizes and profit stay out of it.</p>
        <div className="mt-3 flex gap-2">
          <Button full disabled={!url} busy={busy} onClick={share}><span className="text-[15px]">Share</span></Button>
          {canDownloadDirectly ? <Button full variant="ghost" disabled={!url || busy} onClick={download}><span className="text-[15px]">Download</span></Button> : null}
        </div>
        <p role="status" aria-live="polite" className="mt-2 min-h-[18px] break-all text-[13px] text-muted">{said}</p>

        {/* the chart the picture is taken of: out of sight, out of reach, at the size of the picture's chart area */}
        {pending ? (
          <div key={format} aria-hidden inert style={{ position: "fixed", left: -20000, top: 0, width: L.chart.w, height: L.chart.h, pointerEvents: "none" }}>
            <Chart bars={snap.bars} digits={snap.digits} tick={snap.tick} lines={snap.lines} indicators={snap.indicators} pattern={snap.pattern} patternSec={snap.patternSec} tfSec={TF_SECONDS[snap.tf]} trades={snap.trades} view={view} range={snap.range} scale={SCALE} />
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}
