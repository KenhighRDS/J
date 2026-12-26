# Design

## Context

`scanPatterns` walks the closed candles once; at each newly known swing it asks each detector for a shape ending on that
swing, then feeds later closes to live shapes (`advance`). Bullish shapes run the bearish detector on the mirrored
series. Rules are multiples of ATR in `PATTERN_RULES`. Points carry their side (`high`); a confirmed shape carries its
breakout time.

## Goals / Non-Goals

Goals: four new shapes with the same guarantees (no look-ahead, no repaint, no redraw over a breakout). Non-goals:
measured-move targets, hit rates, wedges, triple tops, flag "pennants".

## Decisions

- **Double top detector** (`detectDoubleTop`, real series = top, mirrored = bottom): the last known swing is a high
  (T2); look back over earlier swing highs T1 within 4..40 spans; V = the lowest low between them. Checks: `|T2-T1| <=
  dtTopTolAtr (0.75)`, `min(T1,T2) - V >= dtMinDepthAtr (2.0)`, no bar's high between above `max(T1,T2) + 0.5 ATR`, prior
  rise into T1 of at least the height (as head and shoulders), and no close since V below the valley line yet beyond
  the break buffer when first seen is treated as an already-confirmed shape (existing rule). The tallest wins. Points
  T1, V, T2; one line: the valley, horizontal from T1 to T2 (`neckline`). Confirm below the valley by `breakAtr`; void
  above `max(T1,T2) + breakAtr` (the existing `voidAbove`).
- **Flag detector** (`detectFlag`): the last known swing q is a low (for a bull flag the channel's last touch can be a
  high or a low; the detector runs at every swing). Find the pole top P1 = the highest swing high among the swings
  before q within 6 spans; P0 = the lowest swing low before P1 within 4 spans. Channel = swings after P1 up to q: at
  least two highs (P1 counts) and two lows. Upper side: line through P1 and the last high; lower side: line through the
  first and last low. Both slopes <= +0.05 ATR/bar; end width / start width in [0.5, 2]; lowest low >= P1 - 0.5 x pole;
  pole >= 4 ATR; no close inside beyond either side by more than `breakAtr`. Points P0, P1, then the channel swings;
  lines `resistance` (upper) and `support` (lower). `expireAt` = P1 + 6 spans; a close below the lower side voids it
  (a new `voidBelow`, mirrored for bear flags).
- **Kinds**: `double_top`, `double_bottom`, `bull_flag`, `bear_flag`, appended to `PatternKind`, `KIND_ORDER`, names in
  the scanner and alerts. Chart labels: "Top"/"Bottom" on the two extremes of a double shape; no labels on flags.
- The existing fuzz tests (sides stored, no redraw over a breakout, flat sides) extend to the new kinds where they apply.

## Risks / Trade-offs

- Flags are frequent on small timeframes and noisy; the 4 ATR pole keeps only sharp moves. Counts per market and
  timeframe are measured on a year of real candles before release and reported.
- A double top can overlap a rectangle or a head and shoulders on the same swings; overlaps across kinds are allowed,
  as today.
