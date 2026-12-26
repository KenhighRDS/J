// Development only: one detected shape on a chart, to check how shapes look on real candles.
//   /__preview/pattern   reads window.__J_PATTERN = { bars, pattern, tf, found } set by the check that opens the page
//   (the candles are never part of the repository). Without it, it says so.
import { useMemo, useRef } from "react";
import { Chart, type ChartView } from "./Chart";
import { patternName, patternState } from "./Scanner";
import { TF_SECONDS } from "../../lib/terminal/math";
import type { Bar, Pattern } from "../../lib/terminal/types";

type Given = { bars: Bar[]; pattern: Pattern; tf: string; found?: string; title?: string; digits?: number };

export default function PreviewPattern() {
  const given = (window as unknown as { __J_PATTERN?: Given }).__J_PATTERN;
  const view = useRef<ChartView | null>(null);
  const focus = useMemo(() => {
    const pts = given?.pattern.points ?? [];
    return pts.length && (given?.found ?? given?.tf) === given?.tf ? { from: pts[0].t, to: pts[pts.length - 1].t, n: 1 } : null;
  }, [given]);
  if (!given) return <p className="p-6 text-muted">No shape given.</p>;
  const { bars, pattern, tf, found = tf, digits = 2 } = given;
  return (
    <div className="app-frame">
      <div className="jt flex min-h-0 flex-1 flex-col bg-black">
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3 text-[13px]">
          <h1 className="text-[17px] font-semibold">{given.title ?? "Shape"}</h1>
          <span className="text-muted">{tf}</span>
        </header>
        <div className="relative min-h-0 flex-1">
          <Chart bars={bars} digits={digits} tick={1 / 10 ** digits} lines={[]} indicators={[]} view={view} focus={focus} message={null}
            pattern={pattern} patternSec={TF_SECONDS[found]} tfSec={TF_SECONDS[tf]} />
          <div className="absolute right-[78px] top-2 z-[4] flex items-center gap-1 rounded-[9px] border border-border bg-black/90 px-2.5 py-0.5 text-[12px]">
            <span className="text-text">{patternName[pattern.kind]}</span>
            <span className="text-chrome-2">{patternState(pattern).toLowerCase()}</span>
            {found !== tf ? <span className="text-muted">on {found}</span> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
