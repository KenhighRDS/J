// Development only: the scanner list with a set of results like a real H1 scan (made-up shapes, not market data).
import { useState } from "react";
import type { Pattern, PatternKind } from "../../lib/terminal/types";
import { Scanner, type Scan, type ScanHit } from "./Scanner";

const hit = (symbol: string, kind: PatternKind, known: number, atr: number, broke?: [number, "up" | "down"]): ScanHit => ({
  symbol, tf: "H1", closedBars: 400,
  pattern: { kind, knownAt: known, startIndex: known - 40, endIndex: known - 5, heightAtr: atr, height: atr, points: [], lines: [], bias: "neutral",
    ...(broke ? { state: "confirmed", confirmedAt: broke[0], breakout: broke[1] } : { state: "forming" }) } as Pattern,
});
const HITS: ScanHit[] = [
  hit("GOLD", "descending_triangle", 395, 3.4, [397, "up"]), hit("GOLD", "descending_triangle", 388, 15.9, [392, "up"]),
  hit("EURUSD", "inverse_head_shoulders", 389, 4.2, [391, "up"]), hit("GBPUSD", "ascending_triangle", 388, 4.5, [391, "up"]),
  hit("GBPUSD", "rectangle", 374, 5.6), hit("NZDUSD", "ascending_triangle", 389, 4.5, [392, "up"]),
  hit("USDCAD", "head_shoulders", 388, 10.2, [392, "down"]), hit("USDCAD", "descending_triangle", 389, 12.2, [392, "down"]),
  hit("USDCHF", "descending_triangle", 389, 4.2, [392, "down"]), hit("USDJPY", "inverse_head_shoulders", 385, 5.3, [389, "up"]),
  hit("USDJPY", "ascending_triangle", 386, 5.3, [389, "up"]), hit("USDJPY", "head_shoulders", 375, 10.5),
];

export default function PreviewScanner() {
  const [open, setOpen] = useState<ScanHit | null>(null);
  const scan: Scan = { tf: "H1", running: false, done: 12, total: 12, hits: HITS, missing: [], at: Date.now() };
  return <div className="app-frame"><div className="scroll-area"><div className="mx-auto w-full max-w-3xl"><Scanner scan={scan} count={12} onTf={() => undefined} onScan={() => undefined} onOpen={setOpen} open={open} /></div></div></div>;
}
