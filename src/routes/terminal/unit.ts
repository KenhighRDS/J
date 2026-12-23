// How moves are shown on the account the page is on: pips on MT5, percent of the price on Bybit. Never money.
import { createContext, useContext } from "react";
import type { Unit } from "../../lib/terminal/math";

export const UnitContext = createContext<Unit>("pips");
export const useUnit = () => useContext(UnitContext);
