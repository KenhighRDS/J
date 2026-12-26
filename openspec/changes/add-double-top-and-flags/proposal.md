# Proposal

## Why

The owner asked for more shapes in the scanner, limited to ones with evidence behind them. Double tops and bottoms are
the best supported (Lo, Mamaysky and Wang 2000 found them informative; Bulkowski reports low failure rates for double
bottoms). Flags are among the shapes traders look for most, though the published numbers on them are thinner. Wedges
were looked at and left out: Bulkowski ranks them near the bottom.

## What Changes

- **Double top and double bottom**: two tops (bottoms) at about the same price with a clear valley (peak) between,
  after a move into the first. It confirms on a close through the valley (peak) line and is dropped when price closes
  above the tops (below the bottoms) first. Drawn as the outline top, valley, top with "Top"/"Bottom" names and the
  valley line dashed.
- **Bull flag and bear flag**: a steep pole followed by a short, tight channel drifting against it that gives back less
  than half the pole. It confirms on a close out of the channel in the pole's direction; a close out the other side, or
  a channel that lasts too long, drops it. Drawn as the pole and the channel's two sides.
- Both appear in the scanner list, on the chart (smaller timeframes too), in shared pictures and in pattern alerts, with
  the same rules (in ATR) on every market and timeframe.

## Capabilities

### New Capabilities
- `pattern-scanner`: the shapes the scanner finds, when each is listed, confirmed or dropped, and how it is drawn.
  This change adds the four new shapes; the existing five keep their current behaviour.

### Modified Capabilities

## Impact

- `supabase/functions/_shared/terminal/{types,patterns,alerts}.ts` (shared by the page and the `terminal-alerts` edge
  function, which must be redeployed with the web app), `src/routes/terminal/{Scanner,Chart}.tsx`, tests, `docs/terminal.md`.
- No database change: pattern kinds are not stored in a constrained column.
