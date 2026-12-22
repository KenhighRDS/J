## Context

The EA reports the broker's symbol names every five minutes (`mw`), Market Watch first. `terminal_sync_core` kept the
first 2000; `terminal_sync` wraps it to store trade history. Trades are drawn as price lines with draggable handles and as
arrows on the candles (Lightweight Charts).

## Decisions

- **Folders as a parallel array (`mwp`)**: the EA sends names and folders in the same order, so the old `mw` stays
  as it was and an older EA keeps working. The wrapper `terminal_sync` replaces the core's capped list with the whole
  list and its folders; a folder that is not plain text is stored as empty.
- **Cap 20,000** in the EA and the database: well above the largest broker lists seen, while bounding the payload.
- **Picker shows 200 matches at a time**: a broker list can hold thousands of stocks; chips and search narrow it.
- **Position boxes on a canvas over the chart**, painted in the chart's existing frame loop and only when something they
  depend on changed (scroll, zoom, scale, size, levels, price). Pointer events pass through, so dragging levels and
  scrolling work as before. The box spans from the open candle to the right edge of the plot.
- **Room on the right** (`rightOffset`) for trades opened less than about 26 candles ago, capped at a third of the
  plot width, and only applied while the chart sits at the newest candles.
- **Pips only**: the tags give distances and the result in pips and a ratio, never money.

## Risks / Trade-offs

- The EA change is not compiled here; the owner compiles it in MetaEditor. Until then the picker shows names without
  folders, capped at 2000, and says how to update.
- Boxes are not included in the shared chart picture (it is built from the chart's own screenshot and the drawings).
