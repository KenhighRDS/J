// Shared shapes for the terminal's analysis code. Pure data: no browser, no network.

/** One candle. `t` is the bar's open time in seconds, in the broker's server time (exactly what MT5 shows). */
export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

export type PatternKind = "head_shoulders" | "inverse_head_shoulders" | "ascending_triangle" | "descending_triangle" | "rectangle"
  | "double_top" | "double_bottom" | "bull_flag" | "bear_flag";

/** A point on the chart: bar index in the scanned array, that bar's time, and a price. `high` says whether a swing
 *  point is that bar's high (true) or its low (false); the ends of a line that are not swings have none. */
export type PatternPoint = { i: number; t: number; p: number; high?: boolean };
export type PatternLine = { from: PatternPoint; to: PatternPoint; role: "neckline" | "resistance" | "support" };

export type Pattern = {
  kind: PatternKind;
  /** forming: the shape is complete but price has not closed through it. confirmed: a bar closed beyond the line. */
  state: "forming" | "confirmed";
  bias: "bullish" | "bearish" | "neutral";
  /** the swing points that make the shape, oldest first */
  points: PatternPoint[];
  /** lines to draw (neckline, or the two sides) */
  lines: PatternLine[];
  startIndex: number;
  /** index of the last swing point of the shape */
  endIndex: number;
  /** index of the bar at whose close the shape was first knowable (a swing is only known `pivotSpan` bars later) */
  knownAt: number;
  /** index of the bar that closed beyond the line, when confirmed */
  confirmedAt?: number;
  breakout?: "up" | "down";
  /** time of the bar at `confirmedAt` (indices belong to the scanned array; the time places it on any chart) */
  confirmedT?: number;
  /** height of the shape in price, and in multiples of ATR at `knownAt` */
  height: number;
  heightAtr: number;
};

export type ScanOptions = {
  /** bars on each side that make a swing high / low (default 5) */
  pivotSpan?: number;
  /** ATR period used to scale every tolerance (default 14) */
  atrPeriod?: number;
  /** a pattern whose last swing is older than this many bars is dropped (default 60) */
  maxAgeBars?: number;
  /** a confirmed pattern is kept for this many bars after its breakout (default 10) */
  keepConfirmedBars?: number;
};

/** The EA's ATR trailing stop, as numbers. Same rule as XAU_RetraceEA v3.2 `ApplyAtrTrail`. */
export type TrailRule = { atrMult: number; startAtr: number; stepAtr: number };
export type TrailInput = {
  side: "buy" | "sell";
  /** position open price */
  open: number;
  /** current close-out price: bid for a buy, ask for a sell */
  price: number;
  /** current stop, 0 or null when there is none */
  sl: number | null;
  /** ATR of the last closed bar on the trail timeframe */
  atr: number;
  /** broker minimum stop distance in price (stops level x point) */
  minDist: number;
  /** tick size */
  tick: number;
};
