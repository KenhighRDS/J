// Development only: the terminal on a pretend MT5 that lives in the browser (drawn prices, not market data).
import { useState } from "react";
import { Terminal } from "./Terminal";
import { makeSim, type SimMode } from "./sim";

export default function PreviewTerminal({ mode }: { mode: string }) {
  const [sim] = useState(() => makeSim(mode as SimMode));
  return <div className="app-frame"><div className="scroll-area"><Terminal api={sim} /></div></div>;
}
