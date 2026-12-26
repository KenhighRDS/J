import type { Strategy } from "../lib/strategy";
import { TAG_HEX } from "../lib/strategy";

/** The strategy's name with its colour: a dot and the name in that colour, on a faint wash of it. */
export function StrategyTag({ strategy, size = "sm" }: { strategy: Strategy; size?: "sm" | "md" }) {
  const hex = strategy.tag ? TAG_HEX[strategy.tag] : "#bfc3c9";
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-full ${size === "md" ? "px-2.5 py-1 text-[13px]" : "px-2 py-0.5 text-[12px]"} font-medium leading-none`}
      style={{ color: hex, backgroundColor: `${hex}1f`, boxShadow: `inset 0 0 0 1px ${hex}40` }}>
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: hex }} />
      <span className="truncate">{strategy.name}</span>
    </span>
  );
}
