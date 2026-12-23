// Development only: the terminal on a pretend MT5 and Bybit that live in the browser (drawn prices, not market data).
// ?venue=bybit opens it on the Bybit account.
import { useState } from "react";
import { Terminal } from "./Terminal";
import { makeSim, type SimMode } from "./sim";

export default function PreviewTerminal({ mode }: { mode: string }) {
  const [sim] = useState(() => makeSim(mode as SimMode, new URLSearchParams(window.location.search).get("venue") === "bybit" ? "bybit" : "mt5"));
  return <div className="app-frame"><div className="scroll-area"><Terminal api={sim} /></div></div>;
}
