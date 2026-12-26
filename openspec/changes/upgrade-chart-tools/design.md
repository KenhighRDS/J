# Design

## Context

Drawings are kept per member and symbol as `(time, price)` points (`src/lib/terminal/draw.ts`), painted on a canvas over
the chart, and stored as JSON the database only size-checks; the page checks them when read (`tidy`). The box of an open
trade is painted in `Chart.tsx` from `positionFigures` (pips or percent, reward to risk). A scanner pattern is a list of
swing points (bar time, price) and lines (two points with bar indices) on its own timeframe; `Chart.tsx` draws it with
line series and markers, and `Terminal.tsx` passes it only to a chart on that very timeframe.

## Goals / Non-Goals

Goals: the three behaviours in the spec, with old drawings unchanged. Non-goals: orders from the position box, money or
lot figures in it (pips only), patterns on larger timeframes, more than 1,500 candles.

## Decisions

- **Fill as optional fields** on a drawing: `f` (hex) and `fo` (0 to 1). Absent means the old look (line colour, 0.08),
  so stored rectangles need no migration. `tidy` keeps them when valid and drops them otherwise.
- **Palette**: twelve colours that pass 3:1 against the chart background, plus the browser's colour input for a custom
  one. Line and fill use the same palette; fill strengths are four buttons, not a slider, so it works by touch.
- **Position boxes as drawing kinds** `long` and `short` with three points: entry `(t0, entry)`, target `(t1, target)`,
  stop `(t1, stop)`. Grips on the left edge (target, entry, stop) and the right end, clear of the figures in the middle; the body moves all three. Reshaping clamps the stop and
  target to their side of the entry (at least 0.01% of the entry away). Painting reuses the zone colours and `positionFigures`
  of the open-trade box, so the two look alike. The pip size comes from the chart's symbol, passed to `paint`.
- **Default size of a new box**: stop at 1.5 times the average range of the
  last 14 candles (an ATR stand-in from the candles on screen), target twice that, 20 candles wide. It reads sensibly on
  every timeframe and symbol without a setting.
- **Pattern across timeframes**: `Terminal.tsx` passes the shown pattern with its timeframe to every chart of the symbol
  whose timeframe is the same or smaller. `Chart.tsx` maps each point: on its own timeframe, as now; smaller, to the
  candle with the highest high (or lowest low) between the point's time and the end of its larger candle. Lines keep
  their slope per larger candle, counted in smaller candles (a ratio of the two timeframes), so a weekend does not bend
  them. `Cell.tsx` asks for more candles (up to 1,500) when the pattern's first point is
  older than the first loaded candle; points still out of range are left out and a line starting before the first candle
  is drawn from where it enters.

## Risks / Trade-offs

- Twelve more colours make the toolbar wider: on a phone it scrolls sideways rather than wrapping over the chart.
- Loading 1,500 candles on a small timeframe takes MT5 a moment longer; it only happens while a pattern is shown there.
- The default box size from recent candle ranges is a guess at a sensible size; the member drags it where they want.
