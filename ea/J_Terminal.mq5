//+------------------------------------------------------------------+
//| J_Terminal.mq5                                                   |
//| The link between this MT5 and the J web terminal.                |
//|                                                                  |
//| What it does, on a timer (it does not need ticks):               |
//|   1. tells J the account, open trades, pending orders, prices    |
//|      and candles J asked for;                                    |
//|   2. runs the orders J hands it (each one once, never late) and  |
//|      reports what the broker answered;                           |
//|   3. trails the stop of open trades with the gold EA's ATR rule; |
//|   4. sends J the closed trades it does not have yet (prices and  |
//|      times only), so the history shows on the J chart;           |
//|   5. opens a strategy's auto trades (Gold Breakout) when the     |
//|      member turned them on in J: sized from this account's       |
//|      equity, refused when the price moved or a limit says no,    |
//|      then managed here with the strategy's own trailing stop.    |
//|                                                                  |
//| Setup: attach to ONE chart (any symbol), paste the connection    |
//| code from J (Terminal > Link MT5) into "InpLink", allow          |
//| WebRequest for the J address (Tools > Options > Expert Advisors) |
//| and keep Algo Trading on. J never has the MT5 password.          |
//|                                                                  |
//| Safety: new trades from J are refused unless switched on in J;   |
//| max lot, max open trades and the daily loss limit are checked    |
//| here again; a stop is only ever tightened.                       |
//+------------------------------------------------------------------+
#property copyright "J"
#property version   "1.14"
#property description "J Terminal link: prices and trades between this MT5 and the J web terminal."

#include <Trade/Trade.mqh>

#define JT_VERSION "1.14"
#define JT_HIST_BATCH 40                   // closed trades sent to J per call
#define JT_HIST_DAYS  365                  // how far back the first upload of the trade history goes

input string InpLink           = "";       // Connection code from J (Terminal > Link MT5)
input int    InpSlippagePoints = 30;       // Max slippage for market orders, in points
input long   InpMagic          = 770077;   // Magic number of trades opened from J

CTrade trade;

// ---- link ----
string g_url = "", g_anon = "", g_key = "";
bool   g_ready = false;
bool   g_linkOk = false;                   // the last sync was accepted
string g_status = "starting";
ulong  g_nextSync = 0;                     // GetTickCount64() of the next call
ulong  g_lastOk = 0;
int    g_fail = 0;

// ---- settings from J (trailing ones are remembered across restarts) ----
bool   g_watching = false;
bool   g_quotesAlways = false;             // send prices even when no page is open (an alert in J is waiting on them)
int    g_pollMs = 3000;
bool   g_trading = false;                  // new trades from J allowed
double g_maxLot = 0.0;
int    g_maxPos = 0;
double g_dailyLoss = 0.0;
bool   g_trail = false;
int    g_trailScope = 0;                   // 0: trades opened by hand or from J; 1: every trade
int    g_atrPeriod = 14;
string g_atrTfName = "H1";
double g_atrMult = 2.0, g_startAtr = 1.0, g_stepAtr = 0.25;

// ---- what J wants ----
string g_watch[];                          // symbols to quote
string g_watchSig = "";                    // the list specs were last sent for
string g_focusSym[]; string g_focusTf[];   // open charts: their last bars go with every call
string g_reqSym[];  string g_reqTf[];  int g_reqCount[];   // candle requests
string g_reqKey[];  int g_reqTries[];      // attempts per request (history may still be downloading)
ulong  g_nextMw = 0;

// ---- outgoing queues ----
string g_res[];                            // command results not yet delivered
string g_ev[];                             // events not yet delivered
string g_doneIds[];                        // commands already run (never run one twice)

// ---- trade history ----
long   g_histFrom = -1;                    // J holds the closed trades up to this close time (ms); -1: J has not said yet
long   g_histSkipTo = 0;                   // trades up to here were already sent in this run, or could not be read
bool   g_histDirty = true;                 // a trade may have closed since the last upload

// ---- trailing ----
string g_atrSym[]; int g_atrHandle[];
ulong  g_trTicket[]; datetime g_trNext[]; datetime g_trSaid[];
ulong  g_nextTrail = 0;
// auto trades of a strategy: their own trailing rule per ticket (kept in a file, so it survives a restart)
ulong  g_auTicket[]; int g_auSide[]; double g_auEntry[], g_auTs[], g_auTd[], g_auPeak[]; string g_auLabel[]; datetime g_auSaid[];
long   g_auMinute = -1;                    // the minute the auto trailing last ran
int    AutoIdx(ulong ticket);              // defined with the auto trades below; the general trailing skips them

//+------------------------------------------------------------------+
//| small helpers                                                    |
//+------------------------------------------------------------------+
void JtPush(string &arr[], string v) { int n = ArraySize(arr); ArrayResize(arr, n + 1); arr[n] = v; }
void JtPushI(int &arr[], int v)      { int n = ArraySize(arr); ArrayResize(arr, n + 1); arr[n] = v; }
int  JtFind(string &arr[], string v) { for(int i = 0; i < ArraySize(arr); i++) if(arr[i] == v) return i; return -1; }
void JtDropFirst(string &arr[], int n)
  {
   int size = ArraySize(arr);
   if(n <= 0) return;
   if(n >= size) { ArrayResize(arr, 0); return; }
   for(int i = n; i < size; i++) arr[i - n] = arr[i];
   ArrayResize(arr, size - n);
  }

string JtStr(string v)
  {
   string out = "";
   int n = StringLen(v);
   for(int i = 0; i < n; i++)
     {
      ushort ch = StringGetCharacter(v, i);
      if(ch == '"' || ch == '\\') { out += "\\"; out += ShortToString(ch); }
      else if(ch < 32) out += " ";
      else out += ShortToString(ch);
     }
   return "\"" + out + "\"";
  }
string JtNum(double v, int digits) { return DoubleToString(v, digits); }
string JtBool(bool v) { return v ? "true" : "false"; }

void JtEvent(string kind, string text)
  {
   Print("J Terminal: ", text);
   if(ArraySize(g_ev) >= 50) return;
   JtPush(g_ev, "{\"k\":" + JtStr(kind) + ",\"t\":" + JtStr(text) + "}");
  }

ENUM_TIMEFRAMES TfOf(string name)
  {
   if(name == "M1")  return PERIOD_M1;
   if(name == "M5")  return PERIOD_M5;
   if(name == "M15") return PERIOD_M15;
   if(name == "M30") return PERIOD_M30;
   if(name == "H1")  return PERIOD_H1;
   if(name == "H4")  return PERIOD_H4;
   if(name == "D1")  return PERIOD_D1;
   if(name == "W1")  return PERIOD_W1;
   return PERIOD_CURRENT;
  }

string OrderTypeName(ENUM_ORDER_TYPE t)
  {
   switch(t)
     {
      case ORDER_TYPE_BUY_LIMIT:       return "buy_limit";
      case ORDER_TYPE_SELL_LIMIT:      return "sell_limit";
      case ORDER_TYPE_BUY_STOP:        return "buy_stop";
      case ORDER_TYPE_SELL_STOP:       return "sell_stop";
      case ORDER_TYPE_BUY_STOP_LIMIT:  return "buy_stop_limit";
      case ORDER_TYPE_SELL_STOP_LIMIT: return "sell_stop_limit";
      case ORDER_TYPE_BUY:             return "buy";
      case ORDER_TYPE_SELL:            return "sell";
     }
   return "other";
  }

bool Hedging() { return (ENUM_ACCOUNT_MARGIN_MODE)AccountInfoInteger(ACCOUNT_MARGIN_MODE) == ACCOUNT_MARGIN_MODE_RETAIL_HEDGING; }
bool TradeAllowed()
  {
   return TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) != 0 && MQLInfoInteger(MQL_TRADE_ALLOWED) != 0
          && AccountInfoInteger(ACCOUNT_TRADE_ALLOWED) != 0 && AccountInfoInteger(ACCOUNT_TRADE_EXPERT) != 0;
  }

double RoundToTick(string sym, double price)
  {
   double tick = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_SIZE);
   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   if(tick > 0) price = MathRound(price / tick) * tick;
   return NormalizeDouble(price, digits);
  }

//+------------------------------------------------------------------+
//| settings: applied from J, remembered for the next start          |
//+------------------------------------------------------------------+
void ReleaseAtr()
  {
   for(int i = 0; i < ArraySize(g_atrHandle); i++) if(g_atrHandle[i] != INVALID_HANDLE) IndicatorRelease(g_atrHandle[i]);
   ArrayResize(g_atrSym, 0); ArrayResize(g_atrHandle, 0);
  }

// cfg|watching|poll_ms|trading|max_lot|max_positions|daily_loss|trail|scope|atr_period|atr_tf|atr_mult|start_atr|step_atr|quotes_always
bool ApplyCfg(string &f[], bool fromFile)
  {
   if(ArraySize(f) < 14) return false;
   int    period = (int)StringToInteger(f[9]);
   string tf     = f[10];
   double mult   = StringToDouble(f[11]);
   if(period < 2 || mult <= 0 || TfOf(tf) == PERIOD_CURRENT) return false;
   if(period != g_atrPeriod || tf != g_atrTfName) ReleaseAtr();
   g_atrPeriod = period; g_atrTfName = tf; g_atrMult = mult;
   g_startAtr = MathMax(0.0, StringToDouble(f[12]));
   g_stepAtr  = MathMax(0.0, StringToDouble(f[13]));
   g_trail = (StringToInteger(f[7]) != 0);
   g_trailScope = (StringToInteger(f[8]) == 1) ? 1 : 0;        // anything but a clear 1 means: leave other EAs' trades alone
   g_maxLot = StringToDouble(f[4]);
   g_maxPos = (int)StringToInteger(f[5]);
   g_dailyLoss = StringToDouble(f[6]);
   if(fromFile) { g_trading = false; g_watching = false; g_quotesAlways = false; g_pollMs = 3000; }   // J must confirm trading again after a restart
   else
     {
      g_watching = (StringToInteger(f[1]) != 0);
      g_pollMs = (int)MathMax(250, MathMin(30000, StringToInteger(f[2])));
      g_trading = (StringToInteger(f[3]) != 0);
      g_quotesAlways = (ArraySize(f) >= 15 && StringToInteger(f[14]) != 0);   // an alert is waiting on prices
     }
   return true;
  }

// one file per account: settings of one account must never be applied to another one opened in the same terminal
string CfgFile() { return "J_Terminal_" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + ".txt"; }

void SaveCfg(string line)
  {
   static string last = "";
   if(line == last) return;                                           // the answer rarely changes: do not write the disk four times a second
   last = line;
   int h = FileOpen(CfgFile(), FILE_WRITE | FILE_TXT | FILE_ANSI);
   if(h == INVALID_HANDLE) return;
   FileWriteString(h, line);
   FileClose(h);
  }

void LoadCfg()
  {
   if(!FileIsExist(CfgFile())) return;
   int h = FileOpen(CfgFile(), FILE_READ | FILE_TXT | FILE_ANSI);
   if(h == INVALID_HANDLE) return;
   string line = FileReadString(h);
   FileClose(h);
   string f[];
   if(StringSplit(line, '|', f) >= 14 && f[0] == "cfg" && ApplyCfg(f, true))
      Print("J Terminal: trailing settings restored from the last session (trailing ", g_trail ? "ON" : "OFF", "). New trades from J stay off until J answers.");
  }

//+------------------------------------------------------------------+
//| trailing stop: the gold EA's rule (XAU_RetraceEA v3.2)           |
//|   starts once profit >= ATR x start, trails at ATR x mult,       |
//|   moves only by a full step, only ever tightens.                 |
//+------------------------------------------------------------------+
double AtrOf(string sym)
  {
   int i = JtFind(g_atrSym, sym);
   if(i < 0)
     {
      SymbolSelect(sym, true);
      int h = iATR(sym, TfOf(g_atrTfName), g_atrPeriod);
      if(h == INVALID_HANDLE) return 0.0;                              // try again next second
      JtPush(g_atrSym, sym); JtPushI(g_atrHandle, h);
      i = ArraySize(g_atrSym) - 1;
     }
   if(g_atrHandle[i] == INVALID_HANDLE) return 0.0;
   double buf[1];
   if(CopyBuffer(g_atrHandle[i], 0, 1, 1, buf) != 1) return 0.0;   // the last CLOSED bar, as the gold EA
   return buf[0];
  }

int TrailSlot(ulong ticket)
  {
   for(int i = 0; i < ArraySize(g_trTicket); i++) if(g_trTicket[i] == ticket) return i;
   int n = ArraySize(g_trTicket);
   ArrayResize(g_trTicket, n + 1); ArrayResize(g_trNext, n + 1); ArrayResize(g_trSaid, n + 1);
   g_trTicket[n] = ticket; g_trNext[n] = 0; g_trSaid[n] = 0;
   return n;
  }

void Trail()
  {
   if(!g_trail || !TradeAllowed()) return;
   datetime now = TimeCurrent();
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket)) continue;
      long magic = PositionGetInteger(POSITION_MAGIC);
      if(g_trailScope == 0 && magic != 0 && magic != InpMagic) continue;   // another EA's trade: that EA manages it
      if(AutoIdx(ticket) >= 0) continue;                                     // an auto trade follows its strategy's own rule
      string sym = PositionGetString(POSITION_SYMBOL);
      int slot = TrailSlot(ticket);
      if(now < g_trNext[slot]) continue;
      double atr = AtrOf(sym);
      if(atr <= 0) continue;

      double tick      = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_SIZE);
      double point     = SymbolInfoDouble(sym, SYMBOL_POINT);
      int    digits    = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      double minDist   = (double)SymbolInfoInteger(sym, SYMBOL_TRADE_STOPS_LEVEL) * point;
      double trailDist = MathMax(atr * g_atrMult, minDist + tick);
      double startDist = atr * g_startAtr;
      double step      = MathMax(atr * g_stepAtr, tick);
      double price     = PositionGetDouble(POSITION_PRICE_CURRENT);
      double openPrice = PositionGetDouble(POSITION_PRICE_OPEN);
      double currentSl = PositionGetDouble(POSITION_SL);
      double tp        = PositionGetDouble(POSITION_TP);
      bool   isBuy     = ((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      double newSl     = 0;

      if(isBuy)
        {
         if(price - openPrice < startDist) continue;                 // not enough profit yet
         newSl = RoundToTick(sym, price - trailDist);
         if(currentSl > 0 && newSl < currentSl + step) continue;     // only tighten, and only by a full step
        }
      else
        {
         if(openPrice - price < startDist) continue;
         newSl = RoundToTick(sym, price + trailDist);
         if(currentSl > 0 && newSl > currentSl - step) continue;
        }

      if(trade.PositionModify(ticket, newSl, tp) && trade.ResultRetcode() == TRADE_RETCODE_DONE)
        {
         if(now - g_trSaid[slot] >= 60)
           {
            g_trSaid[slot] = now;
            JtEvent("trail", "Stop trailed: " + (isBuy ? "BUY " : "SELL ") + sym + " #" + IntegerToString((long)ticket) + " to " + JtNum(newSl, digits));
           }
        }
      else
        {
         uint rc = trade.ResultRetcode();                            // do not hammer the broker with refused changes
         g_trNext[slot] = now + ((rc == TRADE_RETCODE_MARKET_CLOSED || rc == TRADE_RETCODE_TRADE_DISABLED) ? 600 : 30);
         if(now - g_trSaid[slot] >= 600)
           {
            g_trSaid[slot] = now;
            JtEvent("trail", "Trailing refused on " + sym + " #" + IntegerToString((long)ticket) + ": " + trade.ResultRetcodeDescription() + ".");
           }
        }
     }
  }

//+------------------------------------------------------------------+
//| auto trades: the strategy's trailing rule, per ticket            |
//+------------------------------------------------------------------+
string AutoFile() { return "J_Terminal_auto_" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + ".txt"; }
int AutoIdx(ulong ticket) { for(int i = 0; i < ArraySize(g_auTicket); i++) if(g_auTicket[i] == ticket) return i; return -1; }

void AutoSave()
  {
   int h = FileOpen(AutoFile(), FILE_WRITE | FILE_TXT | FILE_ANSI);
   if(h == INVALID_HANDLE) { Print("J Terminal: cannot save the auto trades' trailing rules (", GetLastError(), ")"); return; }
   for(int i = 0; i < ArraySize(g_auTicket); i++)
      FileWriteString(h, IntegerToString((long)g_auTicket[i]) + "|" + IntegerToString(g_auSide[i]) + "|" + DoubleToString(g_auEntry[i], 8) + "|"
                      + DoubleToString(g_auTs[i], 8) + "|" + DoubleToString(g_auTd[i], 8) + "|" + g_auLabel[i] + "\r\n");
   FileClose(h);
  }

// The best price of an auto trade since it opened, rebuilt from M1 bars (a sell's ask is the bid low plus today's spread).
double AutoPeak(ulong ticket, int side, double entry)
  {
   if(!PositionSelectByTicket(ticket)) return entry;
   string sym = PositionGetString(POSITION_SYMBOL);
   datetime from = (datetime)PositionGetInteger(POSITION_TIME) + 60;
   double v[], peak = entry;
   if(side > 0) { if(CopyHigh(sym, PERIOD_M1, from, TimeCurrent(), v) > 0) peak = MathMax(entry, v[ArrayMaximum(v)]); }
   else if(CopyLow(sym, PERIOD_M1, from, TimeCurrent(), v) > 0)
      peak = MathMin(entry, v[ArrayMinimum(v)] + SymbolInfoInteger(sym, SYMBOL_SPREAD) * SymbolInfoDouble(sym, SYMBOL_POINT));
   return peak;
  }

void AutoAdd(ulong ticket, int side, double entry, double ts, double td, string label, bool save)
  {
   if(ticket == 0 || entry <= 0 || td <= 0 || AutoIdx(ticket) >= 0) return;
   int n = ArraySize(g_auTicket);
   ArrayResize(g_auTicket, n + 1); ArrayResize(g_auSide, n + 1); ArrayResize(g_auEntry, n + 1); ArrayResize(g_auTs, n + 1);
   ArrayResize(g_auTd, n + 1); ArrayResize(g_auPeak, n + 1); ArrayResize(g_auLabel, n + 1); ArrayResize(g_auSaid, n + 1);
   g_auTicket[n] = ticket; g_auSide[n] = side; g_auEntry[n] = entry; g_auTs[n] = ts; g_auTd[n] = td; g_auLabel[n] = label; g_auSaid[n] = 0;
   g_auPeak[n] = AutoPeak(ticket, side, entry);
   if(save) AutoSave();
  }

void AutoRemove(int i)
  {
   ArrayRemove(g_auTicket, i, 1); ArrayRemove(g_auSide, i, 1); ArrayRemove(g_auEntry, i, 1); ArrayRemove(g_auTs, i, 1);
   ArrayRemove(g_auTd, i, 1); ArrayRemove(g_auPeak, i, 1); ArrayRemove(g_auLabel, i, 1); ArrayRemove(g_auSaid, i, 1);
  }

void AutoLoad()
  {
   ArrayResize(g_auTicket, 0); ArrayResize(g_auSide, 0); ArrayResize(g_auEntry, 0); ArrayResize(g_auTs, 0);
   ArrayResize(g_auTd, 0); ArrayResize(g_auPeak, 0); ArrayResize(g_auLabel, 0); ArrayResize(g_auSaid, 0);
   if(!FileIsExist(AutoFile())) return;
   int h = FileOpen(AutoFile(), FILE_READ | FILE_TXT | FILE_ANSI);
   if(h == INVALID_HANDLE) return;
   bool gone = false;
   while(!FileIsEnding(h))
     {
      string f[];
      if(StringSplit(FileReadString(h), '|', f) < 6) continue;
      ulong t = (ulong)StringToInteger(f[0]);
      if(!PositionSelectByTicket(t)) { gone = true; continue; }             // closed while the EA was off
      AutoAdd(t, (int)StringToInteger(f[1]), StringToDouble(f[2]), StringToDouble(f[3]), StringToDouble(f[4]), f[5], false);
     }
   FileClose(h);
   if(gone) AutoSave();
   g_auMinute = -1;                                                           // trail once straight after a start
  }

// Every beat: the best price of each auto trade. Each new minute (and once after a start): its stop follows the best
// price `td` of the entry behind it, once the trade is `ts` of the entry ahead. Only ever tightened. Runs whether or
// not new trades from J are switched on: a trade that is open keeps its rule.
void AutoTrail()
  {
   if(ArraySize(g_auTicket) == 0) return;
   bool changed = false;
   long minute = (long)(TimeCurrent() / 60);
   bool apply = (minute != g_auMinute);
   for(int i = ArraySize(g_auTicket) - 1; i >= 0; i--)
     {
      ulong t = g_auTicket[i];
      if(!PositionSelectByTicket(t)) { AutoRemove(i); changed = true; continue; }
      string sym = PositionGetString(POSITION_SYMBOL);
      MqlTick tk;
      if(SymbolInfoTick(sym, tk) && tk.bid > 0)
         g_auPeak[i] = g_auSide[i] > 0 ? MathMax(g_auPeak[i], tk.bid) : MathMin(g_auPeak[i], tk.ask);
      if(!apply || !TradeAllowed()) continue;
      int s = g_auSide[i];
      double e = g_auEntry[i];
      if(s * (g_auPeak[i] - e) < e * g_auTs[i]) continue;
      double ns = RoundToTick(sym, g_auPeak[i] - s * e * g_auTd[i]);
      double sl = PositionGetDouble(POSITION_SL), tp = PositionGetDouble(POSITION_TP);
      double half = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_SIZE) / 2.0;
      if(sl > 0 && s * (ns - sl) <= half) continue;                           // not tighter
      double gapMin = (double)SymbolInfoInteger(sym, SYMBOL_TRADE_STOPS_LEVEL) * SymbolInfoDouble(sym, SYMBOL_POINT);
      if((s > 0 && tk.bid - ns < gapMin) || (s < 0 && ns - tk.ask < gapMin)) continue;
      int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      datetime now = TimeCurrent();
      if(trade.PositionModify(t, ns, tp) && trade.ResultRetcode() == TRADE_RETCODE_DONE)
        {
         if(now - g_auSaid[i] >= 60) { g_auSaid[i] = now; JtEvent("trail", g_auLabel[i] + ", auto: stop trailed on " + sym + " #" + IntegerToString((long)t) + " to " + JtNum(ns, digits)); }
        }
      else if(now - g_auSaid[i] >= 600)
        { g_auSaid[i] = now; JtEvent("trail", g_auLabel[i] + ", auto: trailing refused on " + sym + " #" + IntegerToString((long)t) + ": " + trade.ResultRetcodeDescription() + "."); }
     }
   if(apply) g_auMinute = minute;
   if(changed) AutoSave();
  }

//+------------------------------------------------------------------+
//| limits                                                           |
//+------------------------------------------------------------------+
int OpenCount() { return PositionsTotal() + OrdersTotal(); }

// today's result (closed + open), in account currency. ok = false when MT5 could not read today's history:
// the caller must then refuse the trade rather than assume "no loss".
double TodayResult(bool &ok)
  {
   datetime now = TimeTradeServer();
   datetime dayStart = (datetime)(now - (now % 86400));
   double sum = 0.0;
   ok = HistorySelect(dayStart, now + 3600);
   if(!ok) return 0.0;
   int n = HistoryDealsTotal();
   for(int i = 0; i < n; i++)
     {
      ulong d = HistoryDealGetTicket(i);
      if(d == 0) continue;
      ENUM_DEAL_TYPE dt = (ENUM_DEAL_TYPE)HistoryDealGetInteger(d, DEAL_TYPE);
      if(dt != DEAL_TYPE_BUY && dt != DEAL_TYPE_SELL) continue;      // deposits and the like are not results
      sum += HistoryDealGetDouble(d, DEAL_PROFIT) + HistoryDealGetDouble(d, DEAL_SWAP) + HistoryDealGetDouble(d, DEAL_COMMISSION) + HistoryDealGetDouble(d, DEAL_FEE);
     }
   // open result = equity - balance, without bonus credit (credit is not profit)
   return sum + AccountInfoDouble(ACCOUNT_EQUITY) - AccountInfoDouble(ACCOUNT_BALANCE) - AccountInfoDouble(ACCOUNT_CREDIT);
  }

// the filling mode a symbol accepts (CTrade keeps the previous symbol's mode when it finds none)
ENUM_ORDER_TYPE_FILLING FillingFor(string sym)
  {
   long m = SymbolInfoInteger(sym, SYMBOL_FILLING_MODE);
   if((m & SYMBOL_FILLING_FOK) != 0) return ORDER_FILLING_FOK;
   if((m & SYMBOL_FILLING_IOC) != 0) return ORDER_FILLING_IOC;
   return ORDER_FILLING_RETURN;
  }

// a volume cut down to the symbol's lot step
double FloorVol(string sym, double v)
  {
   double st = SymbolInfoDouble(sym, SYMBOL_VOLUME_STEP);
   if(st > 0) v = MathFloor(v / st + 0.0000001) * st;
   return NormalizeDouble(v, 8);
  }

//+------------------------------------------------------------------+
//| commands                                                         |
//+------------------------------------------------------------------+
void JtResult(string id, bool ok, long rc, string msg, ulong ticket, double price, double vol)
  {
   JtPush(g_res, "{\"id\":" + JtStr(id) + ",\"ok\":" + JtBool(ok) + ",\"rc\":" + IntegerToString(rc) + ",\"msg\":" + JtStr(msg)
        + ",\"ticket\":" + IntegerToString((long)ticket) + ",\"price\":" + JtNum(price, 8) + ",\"vol\":" + JtNum(vol, 8) + "}");
   Print("J Terminal: command ", StringSubstr(id, 0, 8), ok ? " done: " : " refused: ", msg);
  }

bool TradeDone()
  {
   uint rc = trade.ResultRetcode();
   return rc == TRADE_RETCODE_DONE || rc == TRADE_RETCODE_PLACED || rc == TRADE_RETCODE_DONE_PARTIAL;
  }

// the fill price of the last request: some brokers answer a market order with price 0 and put it on the deal
double FillPrice()
  {
   double p = trade.ResultPrice();
   if(p > 0) return p;
   ulong deal = trade.ResultDeal();
   if(deal > 0 && HistoryDealSelect(deal)) return HistoryDealGetDouble(deal, DEAL_PRICE);
   return 0.0;
  }

// sent = what the CTrade call returned. When it is false and the result still reads "done", that result belongs to an
// earlier request (CTrade returns before clearing it): nothing was sent this time and J must not be told otherwise.
void ReportTrade(string id, ulong ticket, bool sent)
  {
   if(!sent && TradeDone()) { JtResult(id, false, 0, "MT5 did not send the request (the trade changed, or MT5 is stopping).", ticket, 0, 0); return; }
   bool ok = sent && TradeDone();
   string msg = trade.ResultRetcodeDescription();
   string more = trade.ResultComment();
   if(!ok && more != "" && more != msg) msg = msg + " (" + more + ")";
   if(!ok && trade.ResultRetcode() == TRADE_RETCODE_TIMEOUT) msg = msg + ". The broker did not answer in time: check your positions before trying again.";
   JtResult(id, ok, (long)trade.ResultRetcode(), msg, ticket > 0 ? ticket : trade.ResultOrder(), FillPrice(), trade.ResultVolume());
  }

// c|id|kind|symbol|side|type|volume|price|sl|tp|ticket|ttl_ms
void RunCommand(string &f[], ulong elapsedMs)
  {
   if(ArraySize(f) < 12) { if(ArraySize(f) >= 2) JtResult(f[1], false, 0, "The command could not be read. Nothing was sent to the broker.", 0, 0, 0); return; }
   string id = f[1], kind = f[2], sym = f[3], side = f[4], type = f[5];
   double vol = StringToDouble(f[6]), price = StringToDouble(f[7]), sl = StringToDouble(f[8]), tp = StringToDouble(f[9]);
   ulong  ticket = (ulong)StringToInteger(f[10]);
   long   ttl = StringToInteger(f[11]);

   if(JtFind(g_doneIds, id) >= 0) return;                              // never twice
   JtPush(g_doneIds, id);
   if(ArraySize(g_doneIds) > 400) JtDropFirst(g_doneIds, 100);

   if((long)elapsedMs > ttl) { JtResult(id, false, 0, "Arrived too late. Nothing was sent to the broker.", 0, 0, 0); return; }
   if(!TradeAllowed())       { JtResult(id, false, 0, "MT5 does not allow this EA to trade. Turn on Algo Trading.", 0, 0, 0); return; }

   bool entry = (kind == "market" || kind == "pending");
   if(entry)
     {
      if(!g_trading)                     { JtResult(id, false, 0, "Trading from J is switched off.", 0, 0, 0); return; }
      if(side != "buy" && side != "sell") { JtResult(id, false, 0, "Unknown side.", 0, 0, 0); return; }
      if(!SymbolSelect(sym, true))       { JtResult(id, false, 0, "MT5 does not have " + sym + ".", 0, 0, 0); return; }
      if(vol <= 0)                       { JtResult(id, false, 0, "No lot size.", 0, 0, 0); return; }
      if(vol > g_maxLot + 0.0000001)     { JtResult(id, false, 0, "Above the lot limit set in J.", 0, 0, 0); return; }
      if(OpenCount() >= g_maxPos)        { JtResult(id, false, 0, "At the limit of open trades set in J.", 0, 0, 0); return; }
      // a netting account merges every order on a symbol into one position, so the count above never grows:
      // there the position itself is capped at (largest order x most open trades)
      if(!Hedging() && PositionSelect(sym))
        {
         bool sameSide = (((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY) == (side == "buy"));
         if(sameSide && PositionGetDouble(POSITION_VOLUME) + vol > g_maxLot * g_maxPos + 0.0000001)
           { JtResult(id, false, 0, "This would take the position above the limits set in J.", 0, 0, 0); return; }
        }
      if(g_dailyLoss > 0)
        {
         bool histOk = false;
         double today = TodayResult(histOk);
         if(!histOk)               { JtResult(id, false, 0, "MT5 could not read today's history. Nothing was sent.", 0, 0, 0); return; }
         if(today <= -g_dailyLoss) { JtResult(id, false, 0, "Daily loss limit reached. No new trades today.", 0, 0, 0); return; }
        }
      sl = sl > 0 ? RoundToTick(sym, sl) : 0.0;
      tp = tp > 0 ? RoundToTick(sym, tp) : 0.0;
      string comment = "J:" + StringSubstr(id, 0, 8);
      trade.SetTypeFilling(FillingFor(sym));
      bool sent = false;
      if(kind == "market")
        {
         if(side == "buy") sent = trade.Buy(vol, sym, 0.0, sl, tp, comment);
         else              sent = trade.Sell(vol, sym, 0.0, sl, tp, comment);
        }
      else
        {
         price = RoundToTick(sym, price);
         if(price <= 0) { JtResult(id, false, 0, "No price.", 0, 0, 0); return; }
         if(type == "limit")
           {
            if(side == "buy") sent = trade.BuyLimit(vol, price, sym, sl, tp, ORDER_TIME_GTC, 0, comment);
            else              sent = trade.SellLimit(vol, price, sym, sl, tp, ORDER_TIME_GTC, 0, comment);
           }
         else if(type == "stop")
           {
            if(side == "buy") sent = trade.BuyStop(vol, price, sym, sl, tp, ORDER_TIME_GTC, 0, comment);
            else              sent = trade.SellStop(vol, price, sym, sl, tp, ORDER_TIME_GTC, 0, comment);
           }
         else { JtResult(id, false, 0, "Unknown order type.", 0, 0, 0); return; }
        }
      ReportTrade(id, 0, sent);
      return;
     }

   if(kind == "modify")
     {
      if(PositionSelectByTicket(ticket))
        {
         string psym = PositionGetString(POSITION_SYMBOL);
         bool sent = trade.PositionModify(ticket, sl > 0 ? RoundToTick(psym, sl) : 0.0, tp > 0 ? RoundToTick(psym, tp) : 0.0);
         ReportTrade(id, ticket, sent);
         return;
        }
      if(OrderSelect(ticket))
        {
         string osym = OrderGetString(ORDER_SYMBOL);
         double p = price > 0 ? RoundToTick(osym, price) : OrderGetDouble(ORDER_PRICE_OPEN);
         ENUM_ORDER_TYPE_TIME tt = (ENUM_ORDER_TYPE_TIME)OrderGetInteger(ORDER_TYPE_TIME);
         datetime expiry = (datetime)OrderGetInteger(ORDER_TIME_EXPIRATION);
         double stopLimit = OrderGetDouble(ORDER_PRICE_STOPLIMIT);      // kept as it is: a stop-limit order must not lose its limit price
         bool sent = trade.OrderModify(ticket, p, sl > 0 ? RoundToTick(osym, sl) : 0.0, tp > 0 ? RoundToTick(osym, tp) : 0.0, tt, expiry, stopLimit);
         ReportTrade(id, ticket, sent);
         return;
        }
      JtResult(id, false, 0, "That trade is no longer open.", ticket, 0, 0);
      return;
     }

   if(kind == "close")
     {
      if(!PositionSelectByTicket(ticket)) { JtResult(id, false, 0, "That trade is no longer open.", ticket, 0, 0); return; }
      string psym = PositionGetString(POSITION_SYMBOL);
      double pvol = PositionGetDouble(POSITION_VOLUME);
      bool   isBuy = ((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      ulong  slip = (ulong)MathMax(0, InpSlippagePoints);
      bool   sent = false;
      trade.SetTypeFilling(FillingFor(psym));
      if(vol <= 0 || vol >= pvol - 0.0000001) sent = trade.PositionClose(ticket, slip);
      else
        {
         vol = FloorVol(psym, vol);
         if(vol < SymbolInfoDouble(psym, SYMBOL_VOLUME_MIN)) { JtResult(id, false, 0, "Below the smallest lot the broker closes.", ticket, 0, 0); return; }
         if(Hedging()) sent = trade.PositionClosePartial(ticket, vol, slip);
         else
           {
            // netting account: the opposite deal reduces the position. Look once more right before sending, so a
            // position that was just stopped out is not turned into a new trade the other way.
            if(!PositionSelectByTicket(ticket) || PositionGetDouble(POSITION_VOLUME) < vol - 0.0000001)
              { JtResult(id, false, 0, "That trade changed meanwhile. Nothing was sent.", ticket, 0, 0); return; }
            if(isBuy) sent = trade.Sell(vol, psym, 0.0, 0.0, 0.0, "J:close");
            else      sent = trade.Buy(vol, psym, 0.0, 0.0, 0.0, "J:close");
           }
        }
      ReportTrade(id, ticket, sent);
      return;
     }

   if(kind == "cancel")
     {
      if(!OrderSelect(ticket)) { JtResult(id, false, 0, "That order is no longer waiting.", ticket, 0, 0); return; }
      bool sent = trade.OrderDelete(ticket);
      ReportTrade(id, ticket, sent);
      return;
     }

   JtResult(id, false, 0, "Unknown command.", 0, 0, 0);
  }

//+------------------------------------------------------------------+
//| what MT5 reports                                                 |
//+------------------------------------------------------------------+
// a|id|symbol|side|risk_pct|entry|signal_time|drift|sl|tp|trail_start|trail_dist|label|ttl_ms  (shares of the price)
// The same checks as an order from J, plus: the price may be at most `drift` from the signal's entry, and the lot comes
// from this account's equity, the risk % and the stop distance, rounded down to the lot step and never above the lot
// limit set in J. When even the smallest lot risks more than twice the chosen %, nothing is opened.
void RunAuto(string &f[], ulong elapsedMs)
  {
   if(ArraySize(f) < 14) { if(ArraySize(f) >= 2) JtResult(f[1], false, 0, "The auto order could not be read. Nothing was sent to the broker.", 0, 0, 0); return; }
   string id = f[1], sym = f[2], side = f[3], label = f[12];
   double risk = StringToDouble(f[4]), entry = StringToDouble(f[5]), drift = StringToDouble(f[7]);
   double slF = StringToDouble(f[8]), tpF = StringToDouble(f[9]), tsF = StringToDouble(f[10]), tdF = StringToDouble(f[11]);
   long   ttl = StringToInteger(f[13]);

   if(JtFind(g_doneIds, id) >= 0) return;                              // never twice
   JtPush(g_doneIds, id);
   if(ArraySize(g_doneIds) > 400) JtDropFirst(g_doneIds, 100);

   if((long)elapsedMs > ttl)           { JtResult(id, false, 0, "Arrived too late. Nothing was sent to the broker.", 0, 0, 0); return; }
   if(!TradeAllowed())                 { JtResult(id, false, 0, "MT5 does not allow this EA to trade. Turn on Algo Trading.", 0, 0, 0); return; }
   if(!g_trading)                      { JtResult(id, false, 0, "Trading from J is switched off.", 0, 0, 0); return; }
   if(side != "buy" && side != "sell") { JtResult(id, false, 0, "Unknown side.", 0, 0, 0); return; }
   if(risk <= 0 || entry <= 0 || slF <= 0 || tpF <= 0 || drift <= 0) { JtResult(id, false, 0, "The strategy's rule could not be read. Nothing was sent to the broker.", 0, 0, 0); return; }
   if(!SymbolSelect(sym, true))        { JtResult(id, false, 0, "MT5 does not have " + sym + ".", 0, 0, 0); return; }
   if(OpenCount() >= g_maxPos)         { JtResult(id, false, 0, "At the limit of open trades set in J.", 0, 0, 0); return; }
   if(g_dailyLoss > 0)
     {
      bool histOk = false;
      double today = TodayResult(histOk);
      if(!histOk)               { JtResult(id, false, 0, "MT5 could not read today's history. Nothing was sent.", 0, 0, 0); return; }
      if(today <= -g_dailyLoss) { JtResult(id, false, 0, "Daily loss limit reached. No new trades today.", 0, 0, 0); return; }
     }
   MqlTick tk;
   if(!SymbolInfoTick(sym, tk) || tk.bid <= 0 || tk.ask <= 0) { JtResult(id, false, 0, "No price for " + sym + ".", 0, 0, 0); return; }
   int    s = (side == "buy") ? 1 : -1;
   int    digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   double price = s > 0 ? tk.ask : tk.bid;
   if(MathAbs(price - entry) / entry > drift + 1e-12)
     { JtResult(id, false, 0, "The price moved more than " + DoubleToString(drift * 100, 2) + "% from the signal (" + JtNum(entry, digits) + ", now " + JtNum(price, digits) + "). Not opened.", 0, 0, 0); return; }

   double tsz = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_SIZE);
   double tv = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_VALUE_LOSS);
   if(tv <= 0) tv = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_VALUE);
   double step = SymbolInfoDouble(sym, SYMBOL_VOLUME_STEP), vmin = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN), vmax = SymbolInfoDouble(sym, SYMBOL_VOLUME_MAX);
   if(tsz <= 0 || tv <= 0) { JtResult(id, false, 0, "MT5 has no tick value for " + sym + ". Nothing was sent.", 0, 0, 0); return; }
   if(step <= 0) step = 0.01;
   double perLot = price * slF / tsz * tv;
   double riskMoney = AccountInfoDouble(ACCOUNT_EQUITY) * risk / 100.0;
   double lots = MathFloor(riskMoney / perLot / step + 1e-9) * step;
   string pct = DoubleToString(risk, 2);                                // 0.50 -> 0.5, 1.00 -> 1
   while(StringFind(pct, ".") >= 0 && (StringSubstr(pct, StringLen(pct) - 1) == "0" || StringSubstr(pct, StringLen(pct) - 1) == "."))
      pct = StringSubstr(pct, 0, StringLen(pct) - 1);
   if(lots < vmin)
     {
      if(vmin * perLot > 2.0 * riskMoney) { JtResult(id, false, 0, "Account too small for " + pct + "% risk on this trade.", 0, 0, 0); return; }
      lots = vmin;
     }
   lots = MathMin(lots, MathMin(vmax, MathFloor(g_maxLot / step + 1e-9) * step));
   if(lots < vmin - 1e-9) { JtResult(id, false, 0, "Your largest order set in J is below the smallest lot.", 0, 0, 0); return; }
   lots = FloorVol(sym, lots);
   if(!Hedging() && PositionSelect(sym))
     {
      bool sameSide = (((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY) == (s > 0));
      if(!sameSide)                                                   { JtResult(id, false, 0, "A netting account holds the other side of " + sym + ". Not opened.", 0, 0, 0); return; }
      if(PositionGetDouble(POSITION_VOLUME) + lots > g_maxLot * g_maxPos + 0.0000001) { JtResult(id, false, 0, "This would take the position above the limits set in J.", 0, 0, 0); return; }
     }

   double sl = RoundToTick(sym, price * (1 - s * slF)), tp = RoundToTick(sym, price * (1 + s * tpF));
   trade.SetTypeFilling(FillingFor(sym));
   bool sent = (s > 0) ? trade.Buy(lots, sym, 0.0, sl, tp, "J:" + StringSubstr(id, 0, 8)) : trade.Sell(lots, sym, 0.0, sl, tp, "J:" + StringSubstr(id, 0, 8));
   bool ok = sent && TradeDone();
   ulong pos = 0;
   if(ok)
     {
      ulong deal = trade.ResultDeal();
      if(deal > 0 && HistoryDealSelect(deal)) pos = (ulong)HistoryDealGetInteger(deal, DEAL_POSITION_ID);
      if(pos == 0) pos = trade.ResultOrder();
     }
   double fill = ok ? FillPrice() : 0.0;
   ReportTrade(id, pos, sent);                                         // before anything else uses `trade` and its result
   if(!ok || pos == 0 || fill <= 0) return;

   // stop and target from this account's own fill; then the strategy's trailing rule for this ticket
   double nsl = RoundToTick(sym, fill * (1 - s * slF)), ntp = RoundToTick(sym, fill * (1 + s * tpF));
   double half = tsz / 2.0;
   if((MathAbs(nsl - sl) > half || MathAbs(ntp - tp) > half) && PositionSelectByTicket(pos))
      if(!trade.PositionModify(pos, nsl, ntp))
         JtEvent("trail", label + ", auto: setting the stop and target from the fill was refused on #" + IntegerToString((long)pos) + ": " + trade.ResultRetcodeDescription() + ".");
   AutoAdd(pos, s, fill, tsF, tdF, label, true);
  }

string AccountJson()
  {
   return "{\"login\":" + JtStr(IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN))) + ",\"server\":" + JtStr(AccountInfoString(ACCOUNT_SERVER))
          + ",\"company\":" + JtStr(AccountInfoString(ACCOUNT_COMPANY)) + ",\"cur\":" + JtStr(AccountInfoString(ACCOUNT_CURRENCY))
          + ",\"bal\":" + JtNum(AccountInfoDouble(ACCOUNT_BALANCE), 2) + ",\"eq\":" + JtNum(AccountInfoDouble(ACCOUNT_EQUITY), 2)
          + ",\"margin\":" + JtNum(AccountInfoDouble(ACCOUNT_MARGIN), 2) + ",\"free\":" + JtNum(AccountInfoDouble(ACCOUNT_MARGIN_FREE), 2)
          + ",\"lev\":" + IntegerToString(AccountInfoInteger(ACCOUNT_LEVERAGE)) + ",\"trade\":" + JtBool(TradeAllowed()) + ",\"hedge\":" + JtBool(Hedging()) + "}";
  }

string PositionsJson()
  {
   string out = "[";
   int n = PositionsTotal(), k = 0;
   for(int i = 0; i < n; i++)
     {
      ulong t = PositionGetTicket(i);
      if(t == 0 || !PositionSelectByTicket(t)) continue;
      string sym = PositionGetString(POSITION_SYMBOL);
      int d = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      bool isBuy = ((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      if(k++ > 0) out += ",";
      out += "{\"t\":" + IntegerToString((long)t) + ",\"s\":" + JtStr(sym) + ",\"d\":" + (isBuy ? "\"buy\"" : "\"sell\"")
             + ",\"v\":" + JtNum(PositionGetDouble(POSITION_VOLUME), 8) + ",\"o\":" + JtNum(PositionGetDouble(POSITION_PRICE_OPEN), d)
             + ",\"sl\":" + JtNum(PositionGetDouble(POSITION_SL), d) + ",\"tp\":" + JtNum(PositionGetDouble(POSITION_TP), d)
             + ",\"p\":" + JtNum(PositionGetDouble(POSITION_PRICE_CURRENT), d) + ",\"pl\":" + JtNum(PositionGetDouble(POSITION_PROFIT), 2)
             + ",\"sw\":" + JtNum(PositionGetDouble(POSITION_SWAP), 2) + ",\"m\":" + IntegerToString(PositionGetInteger(POSITION_MAGIC))
             + ",\"c\":" + JtStr(PositionGetString(POSITION_COMMENT)) + ",\"at\":" + IntegerToString(PositionGetInteger(POSITION_TIME)) + "}";
     }
   return out + "]";
  }

string OrdersJson()
  {
   string out = "[";
   int n = OrdersTotal(), k = 0;
   for(int i = 0; i < n; i++)
     {
      ulong t = OrderGetTicket(i);
      if(t == 0) continue;
      string sym = OrderGetString(ORDER_SYMBOL);
      int d = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      if(k++ > 0) out += ",";
      out += "{\"t\":" + IntegerToString((long)t) + ",\"s\":" + JtStr(sym) + ",\"ty\":" + JtStr(OrderTypeName((ENUM_ORDER_TYPE)OrderGetInteger(ORDER_TYPE)))
             + ",\"v\":" + JtNum(OrderGetDouble(ORDER_VOLUME_CURRENT), 8) + ",\"p\":" + JtNum(OrderGetDouble(ORDER_PRICE_OPEN), d)
             + ",\"sl\":" + JtNum(OrderGetDouble(ORDER_SL), d) + ",\"tp\":" + JtNum(OrderGetDouble(ORDER_TP), d)
             + ",\"m\":" + IntegerToString(OrderGetInteger(ORDER_MAGIC)) + ",\"c\":" + JtStr(OrderGetString(ORDER_COMMENT))
             + ",\"at\":" + IntegerToString(OrderGetInteger(ORDER_TIME_SETUP)) + "}";
     }
   return out + "]";
  }

string QuotesJson()
  {
   string out = "[";
   int k = 0;
   for(int i = 0; i < ArraySize(g_watch); i++)
     {
      MqlTick tick;
      if(!SymbolInfoTick(g_watch[i], tick) || tick.bid <= 0 || tick.ask <= 0) continue;
      int d = (int)SymbolInfoInteger(g_watch[i], SYMBOL_DIGITS);
      if(k++ > 0) out += ",";
      out += "{\"s\":" + JtStr(g_watch[i]) + ",\"b\":" + JtNum(tick.bid, d) + ",\"a\":" + JtNum(tick.ask, d) + ",\"t\":" + IntegerToString((long)tick.time) + "}";
     }
   return out + "]";
  }

string SpecsJson()
  {
   string out = "[";
   int k = 0;
   for(int i = 0; i < ArraySize(g_watch); i++)
     {
      string s = g_watch[i];
      if(!SymbolSelect(s, true)) continue;
      if(k++ > 0) out += ",";
      out += "{\"s\":" + JtStr(s) + ",\"dg\":" + IntegerToString(SymbolInfoInteger(s, SYMBOL_DIGITS)) + ",\"pt\":" + JtNum(SymbolInfoDouble(s, SYMBOL_POINT), 8)
             + ",\"ts\":" + JtNum(SymbolInfoDouble(s, SYMBOL_TRADE_TICK_SIZE), 8) + ",\"tv\":" + JtNum(SymbolInfoDouble(s, SYMBOL_TRADE_TICK_VALUE), 8)
             + ",\"cs\":" + JtNum(SymbolInfoDouble(s, SYMBOL_TRADE_CONTRACT_SIZE), 4) + ",\"vmin\":" + JtNum(SymbolInfoDouble(s, SYMBOL_VOLUME_MIN), 8)
             + ",\"vmax\":" + JtNum(SymbolInfoDouble(s, SYMBOL_VOLUME_MAX), 4) + ",\"vstep\":" + JtNum(SymbolInfoDouble(s, SYMBOL_VOLUME_STEP), 8)
             + ",\"sl\":" + IntegerToString(SymbolInfoInteger(s, SYMBOL_TRADE_STOPS_LEVEL)) + "}";
     }
   return out + "]";
  }

// MT5's folder of a symbol, as Market Watch's Symbols window shows it: "Forex\Majors\EURUSD" -> "Forex/Majors"
string SymbolFolder(string name)
  {
   string path = SymbolInfoString(name, SYMBOL_PATH);
   StringReplace(path, "\\", "/");
   int cut = -1;
   for(int i = StringLen(path) - 1; i >= 0; i--) if(StringGetCharacter(path, i) == '/') { cut = i; break; }
   return cut > 0 ? StringSubstr(path, 0, cut) : "";
  }

string MarketWatchJson(string &folders)
  {
   // every symbol the broker offers, the ones shown in Market Watch first: J lists them all, and a symbol J asks
   // for is switched on in Market Watch then (SymbolSelect in the watch list and candle code). From 1.13 the whole
   // list (it stopped at 2000 before, which cut off crypto and more on brokers with many stocks), and beside it,
   // in the same order, each symbol's folder (Forex, Crypto, Indices...) so J can group them as MT5 does.
   string out = "[";
   folders = "[";
   int k = 0;
   int shown = SymbolsTotal(true);
   for(int i = 0; i < shown && k < 20000; i++)
     {
      string name = SymbolName(i, true);
      if(k++ > 0) { out += ","; folders += ","; }
      out += JtStr(name); folders += JtStr(SymbolFolder(name));
     }
   int all = SymbolsTotal(false);
   for(int i = 0; i < all && k < 20000; i++)
     {
      string name = SymbolName(i, false);
      if(SymbolInfoInteger(name, SYMBOL_SELECT) != 0) continue;       // already in the first part
      if(k++ > 0) { out += ","; folders += ","; }
      out += JtStr(name); folders += JtStr(SymbolFolder(name));
     }
   folders += "]";
   return out + "]";
  }

// {"s":..,"tf":..,"full":bool,"r":[[t,o,h,l,c,v],...]}  ok=false: history is not there yet
string BarsJson(string sym, string tf, int count, bool full, bool &ok)
  {
   ok = false;
   ENUM_TIMEFRAMES p = TfOf(tf);
   if(p == PERIOD_CURRENT || !SymbolSelect(sym, true)) return "";
   MqlRates rates[];
   ArraySetAsSeries(rates, false);
   int got = CopyRates(sym, p, 0, count, rates);
   if(got <= 0) return "";
   ok = true;
   int d = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   string out = "{\"s\":" + JtStr(sym) + ",\"tf\":" + JtStr(tf) + ",\"full\":" + JtBool(full) + ",\"r\":[";
   for(int i = 0; i < got; i++)
     {
      if(i > 0) out += ",";
      out += "[" + IntegerToString((long)rates[i].time) + "," + JtNum(rates[i].open, d) + "," + JtNum(rates[i].high, d) + "," + JtNum(rates[i].low, d)
             + "," + JtNum(rates[i].close, d) + "," + IntegerToString(rates[i].tick_volume) + "]";
     }
   return out + "]}";
  }

// One closed trade, read from its closing deal.
struct JtClosed
  {
   ulong  deal;
   long   pos;
   string sym;
   bool   closedByBuy;                     // the closing deal bought: the trade was a sell
   double vol, price, sl, tp;
   long   time, msc, magic;
   int    reason;
   string comment;
  };

// Closed trades newer than what J holds, oldest first, at most JT_HIST_BATCH a call. Trades closed in the same
// millisecond always travel together, so the point J resumes from never falls between two of them.
// count: trades written. more: there are further ones. failed: MT5 could not give its history, try again.
// upTo: the close time (ms) of the last deal looked at, written or not; 0 when there was none.
string HistoryJson(int &count, bool &more, bool &failed, long &upTo)
  {
   count = 0; more = false; failed = false; upTo = 0;
   long cursor = (g_histFrom > g_histSkipTo) ? g_histFrom : g_histSkipTo;
   datetime now = TimeTradeServer();
   long fromSec = (long)now - (long)JT_HIST_DAYS * 86400;
   if(cursor / 1000 > fromSec) fromSec = cursor / 1000;
   if(!HistorySelect((datetime)fromSec, now + 86400)) { failed = true; return "[]"; }

   // first the closing deals, while the whole stretch is selected
   JtClosed list[];
   int total = HistoryDealsTotal(), n = 0;
   long lastMsc = 0;
   for(int i = 0; i < total; i++)
     {
      ulong d = HistoryDealGetTicket(i);
      if(d == 0) continue;
      long msc = HistoryDealGetInteger(d, DEAL_TIME_MSC);
      if(msc <= cursor) continue;
      ENUM_DEAL_TYPE dt = (ENUM_DEAL_TYPE)HistoryDealGetInteger(d, DEAL_TYPE);
      if(dt != DEAL_TYPE_BUY && dt != DEAL_TYPE_SELL) continue;      // deposits and the like are not trades
      ENUM_DEAL_ENTRY de = (ENUM_DEAL_ENTRY)HistoryDealGetInteger(d, DEAL_ENTRY);
      if(de != DEAL_ENTRY_OUT && de != DEAL_ENTRY_OUT_BY && de != DEAL_ENTRY_INOUT) continue;
      if(n >= JT_HIST_BATCH && (msc != lastMsc || n >= JT_HIST_BATCH * 3)) { more = true; break; }
      ArrayResize(list, n + 1);
      list[n].deal = d;
      list[n].pos = HistoryDealGetInteger(d, DEAL_POSITION_ID);
      list[n].sym = HistoryDealGetString(d, DEAL_SYMBOL);
      list[n].closedByBuy = (dt == DEAL_TYPE_BUY);
      list[n].vol = HistoryDealGetDouble(d, DEAL_VOLUME);
      list[n].price = HistoryDealGetDouble(d, DEAL_PRICE);
      list[n].sl = HistoryDealGetDouble(d, DEAL_SL);
      list[n].tp = HistoryDealGetDouble(d, DEAL_TP);
      list[n].time = HistoryDealGetInteger(d, DEAL_TIME);
      list[n].msc = msc;
      list[n].magic = HistoryDealGetInteger(d, DEAL_MAGIC);
      list[n].reason = (int)HistoryDealGetInteger(d, DEAL_REASON);
      list[n].comment = HistoryDealGetString(d, DEAL_COMMENT);
      lastMsc = msc; n++;
     }

   // then each trade's opening, from the deals of its own position
   string out = "[";
   for(int k = 0; k < n; k++)
     {
      double openSum = 0.0, openVol = 0.0;
      long openTime = 0;
      if(list[k].pos > 0 && HistorySelectByPosition(list[k].pos))
        {
         int m = HistoryDealsTotal();
         for(int j = 0; j < m; j++)
           {
            ulong x = HistoryDealGetTicket(j);
            if(x == 0 || x == list[k].deal) continue;
            ENUM_DEAL_ENTRY xe = (ENUM_DEAL_ENTRY)HistoryDealGetInteger(x, DEAL_ENTRY);
            if(xe != DEAL_ENTRY_IN && xe != DEAL_ENTRY_INOUT) continue;
            if(HistoryDealGetInteger(x, DEAL_TIME_MSC) > list[k].msc) continue;
            double xv = HistoryDealGetDouble(x, DEAL_VOLUME);
            if(openTime == 0) openTime = HistoryDealGetInteger(x, DEAL_TIME);
            openSum += HistoryDealGetDouble(x, DEAL_PRICE) * xv; openVol += xv;
           }
        }
      if(openVol <= 0.0 || list[k].vol <= 0.0 || list[k].price <= 0.0) continue;   // opened before MT5's history starts: nothing true to say
      int dg = (int)SymbolInfoInteger(list[k].sym, SYMBOL_DIGITS);
      if(dg <= 0) dg = 5;
      string why = "";
      if(list[k].reason == DEAL_REASON_SL) why = "sl";
      else if(list[k].reason == DEAL_REASON_TP) why = "tp";
      else if(list[k].reason == DEAL_REASON_SO) why = "stopout";
      else if(list[k].reason == DEAL_REASON_EXPERT) why = "expert";
      else if(list[k].reason == DEAL_REASON_CLIENT || list[k].reason == DEAL_REASON_MOBILE || list[k].reason == DEAL_REASON_WEB) why = "manual";
      if(count++ > 0) out += ",";
      out += "{\"d\":" + IntegerToString((long)list[k].deal) + ",\"pos\":" + IntegerToString(list[k].pos) + ",\"s\":" + JtStr(list[k].sym)
             + ",\"sd\":" + (list[k].closedByBuy ? "\"sell\"" : "\"buy\"") + ",\"v\":" + JtNum(list[k].vol, 8)
             + ",\"o\":" + JtNum(openSum / openVol, dg) + ",\"c\":" + JtNum(list[k].price, dg)
             + ",\"ot\":" + IntegerToString(openTime) + ",\"ct\":" + IntegerToString(list[k].time) + ",\"cm\":" + IntegerToString(list[k].msc)
             + ",\"sl\":" + JtNum(list[k].sl, dg) + ",\"tp\":" + JtNum(list[k].tp, dg) + ",\"r\":" + JtStr(why)
             + ",\"m\":" + IntegerToString(list[k].magic) + ",\"cmt\":" + JtStr(list[k].comment) + ",\"dg\":" + IntegerToString(dg) + "}";
     }
   upTo = lastMsc;
   return out + "]";
  }

string AllBarsJson(bool &heavy)
  {
   heavy = false;
   string out = "[";
   int k = 0;
   bool ok;
   for(int i = 0; i < ArraySize(g_focusSym); i++)                    // open charts: the last three bars, every time
     {
      string b = BarsJson(g_focusSym[i], g_focusTf[i], 3, false, ok);
      if(!ok) continue;
      if(k++ > 0) out += ",";
      out += b;
     }
   if(ArraySize(g_reqSym) > 0)                                       // one candle request per call keeps each call small
     {
      string key = g_reqSym[0] + "|" + g_reqTf[0];
      int slot = JtFind(g_reqKey, key);
      if(slot < 0) { JtPush(g_reqKey, key); JtPushI(g_reqTries, 0); slot = ArraySize(g_reqKey) - 1; }
      string b = BarsJson(g_reqSym[0], g_reqTf[0], (int)MathMax(10, MathMin(3000, g_reqCount[0])), true, ok);
      if(ok)
        {
         if(k++ > 0) out += ",";
         out += b; heavy = true; g_reqTries[slot] = 0;
        }
      else if(++g_reqTries[slot] >= 20)                              // MT5 could not load it: answer empty so J stops asking
        {
         if(k++ > 0) out += ",";
         out += "{\"s\":" + JtStr(g_reqSym[0]) + ",\"tf\":" + JtStr(g_reqTf[0]) + ",\"full\":true,\"r\":[]}";
         g_reqTries[slot] = 0;
         JtEvent("data", "MT5 has no history for " + g_reqSym[0] + " " + g_reqTf[0] + ".");
        }
     }
   return out + "]";
  }

//+------------------------------------------------------------------+
//| one call to J: report, then do what it answers                   |
//+------------------------------------------------------------------+
void Sync()
  {
   ulong started = GetTickCount64();
   int nRes = ArraySize(g_res), nEv = ArraySize(g_ev);
   bool heavy = false;

   // refresh the specs when the list of symbols changed
   string sig = "";
   for(int i = 0; i < ArraySize(g_watch); i++) sig += g_watch[i] + ",";
   bool sendMw = (started >= g_nextMw);
   bool sendSpecs = (sig != g_watchSig) || sendMw;                   // also every few minutes: tick values of cross pairs move

   string p = "{\"v\":" + JtStr(JT_VERSION) + ",\"acct\":" + AccountJson() + ",\"pos\":" + PositionsJson() + ",\"ord\":" + OrdersJson();
   if((g_watching || g_quotesAlways) && ArraySize(g_watch) > 0) p += ",\"q\":" + QuotesJson();
   if(sendSpecs && ArraySize(g_watch) > 0)  p += ",\"sym\":" + SpecsJson();
   if(sendMw)                               { string folders; p += ",\"mw\":" + MarketWatchJson(folders); p += ",\"mwp\":" + folders; }
   if(ArraySize(g_focusSym) > 0 || ArraySize(g_reqSym) > 0) p += ",\"bars\":" + AllBarsJson(heavy);
   bool histMore = false;
   long histUpTo = 0;
   if(g_histFrom >= 0 && g_histDirty)                                // J said where its history ends, and there may be more
     {
      int nHist = 0; bool histFailed = false;
      string h = HistoryJson(nHist, histMore, histFailed, histUpTo);
      if(nHist > 0) { p += ",\"hist\":" + h; if(nHist > 10) heavy = true; }
      g_histDirty = histMore || histFailed;
     }
   if(nRes > 0) { p += ",\"res\":["; for(int i = 0; i < nRes; i++) { if(i > 0) p += ","; p += g_res[i]; } p += "]"; }
   if(nEv > 0)  { p += ",\"ev\":[";  for(int i = 0; i < nEv; i++)  { if(i > 0) p += ","; p += g_ev[i]; }  p += "]"; }
   p += "}";
   string body = "{\"p_key\":" + JtStr(g_key) + ",\"p\":" + p + "}";

   char data[]; char result[]; string resultHeaders;
   int len = StringToCharArray(body, data, 0, WHOLE_ARRAY, CP_UTF8);
   if(len > 0) ArrayResize(data, len - 1);                           // drop the terminating zero
   string headers = "Content-Type: application/json\r\napikey: " + g_anon + "\r\nAuthorization: Bearer " + g_anon + "\r\n";
   ResetLastError();
   ulong t0 = GetTickCount64();
   int code = WebRequest("POST", g_url, headers, heavy ? 20000 : 5000, data, result, resultHeaders);
   int err = GetLastError();
   ulong elapsed = GetTickCount64() - t0;

   if(code != 200)
     {
      g_linkOk = false; g_fail++;
      g_histDirty = true;                                             // whatever history went with this call did not arrive
      if(code == -1 && err == 4014)
        {
         g_status = "WebRequest is not allowed for the J address";
         if(g_fail % 20 == 1) Print("J Terminal: add this address in Tools > Options > Expert Advisors > 'Allow WebRequest for listed URL': ", StringSubstr(g_url, 0, StringFind(g_url, "/rest/")));
        }
      else
        {
         g_status = "no connection to J (code " + IntegerToString(code) + ", error " + IntegerToString(err) + ")";
         if(g_fail % 20 == 1) Print("J Terminal: ", g_status, " ", CharArrayToString(result, 0, MathMin(200, ArraySize(result)), CP_UTF8));
        }
      g_nextSync = GetTickCount64() + (ulong)MathMin(15000, 1000 * g_fail);   // back off; trailing keeps running
      return;
     }

   string text = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   int tl = StringLen(text);
   if(tl >= 2 && StringGetCharacter(text, 0) == '"') text = StringSubstr(text, 1, tl - 2);   // PostgREST answers a JSON string
   if(StringFind(text, "err|") == 0)
     {
      g_linkOk = false; g_trading = false;
      g_trail = false;                                                // the link was withdrawn in J: J can no longer switch trailing off, so it stops here
      g_status = (text == "err|key") ? "connection code not recognised: make a new one in J" : "terminal access is switched off for this account in J";
      if(g_fail++ % 20 == 0) Print("J Terminal: ", g_status);
      g_nextSync = GetTickCount64() + 30000;
      return;
     }
   if(StringFind(text, "cfg|") != 0)
     {
      g_linkOk = false; g_fail++;
      g_status = "unexpected answer from J";
      g_nextSync = GetTickCount64() + 5000;
      return;
     }

   // delivered: drop what was sent, keep what was added meanwhile (nothing can be, but stay exact)
   JtDropFirst(g_res, nRes);
   JtDropFirst(g_ev, nEv);
   if(sendSpecs) g_watchSig = sig;
   if(sendMw)    g_nextMw = GetTickCount64() + 300000;
   if(histUpTo > g_histSkipTo) g_histSkipTo = histUpTo;              // that stretch of history is done with: never the same batch twice
   g_linkOk = true; g_fail = 0; g_lastOk = GetTickCount64();
   g_status = "linked";

   string recs[];
   int n = StringSplit(text, ';', recs);
   ArrayResize(g_focusSym, 0); ArrayResize(g_focusTf, 0);
   ArrayResize(g_reqSym, 0); ArrayResize(g_reqTf, 0); ArrayResize(g_reqCount, 0);
   bool gotWatch = false;
   bool cfgOk = false;
   string cmds[], autos[];
   for(int i = 0; i < n; i++)
     {
      string f[];
      int nf = StringSplit(recs[i], '|', f);
      if(nf < 1) continue;
      if(f[0] == "cfg")
        {
         cfgOk = ApplyCfg(f, false);
         if(cfgOk) SaveCfg(recs[i]);
         else { g_trading = false; g_status = "settings from J could not be read"; }   // never trade on settings from an earlier answer
        }
      else if(f[0] == "w" && nf >= 2)
        {
         gotWatch = true;
         string ws[];
         int nw = StringSplit(f[1], ',', ws);
         ArrayResize(g_watch, 0);
         for(int j = 0; j < nw && j < 200; j++) if(ws[j] != "" && SymbolSelect(ws[j], true)) JtPush(g_watch, ws[j]);
        }
      else if(f[0] == "f" && nf >= 3) { JtPush(g_focusSym, f[1]); JtPush(g_focusTf, f[2]); }
      else if(f[0] == "b" && nf >= 4) { JtPush(g_reqSym, f[1]); JtPush(g_reqTf, f[2]); JtPushI(g_reqCount, (int)StringToInteger(f[3])); }
      else if(f[0] == "c")            JtPush(cmds, recs[i]);
      else if(f[0] == "a")            JtPush(autos, recs[i]);          // an auto trade of a strategy (J sends these to 1.14+ only)
      else if(f[0] == "h" && nf >= 2)                                 // where J's trade history ends
        {
         long hf = StringToInteger(f[1]);
         if(hf < g_histFrom) { g_histDirty = true; g_histSkipTo = 0; }   // J holds less than before (another account, or cleared)
         g_histFrom = hf;
        }
     }
   if(!gotWatch) ArrayResize(g_watch, 0);

   // commands last, with the settings of this very answer; the time the call took counts against each one
   for(int i = 0; i < ArraySize(cmds); i++)
     {
      string f[];
      StringSplit(cmds[i], '|', f);
      if(!cfgOk) { if(ArraySize(f) >= 2) JtResult(f[1], false, 0, "Settings from J could not be read. Nothing was sent to the broker.", 0, 0, 0); continue; }
      RunCommand(f, GetTickCount64() - t0);                           // measured for each one: a slow order before it counts too
     }
   for(int i = 0; i < ArraySize(autos); i++)
     {
      string f[];
      StringSplit(autos[i], '|', f);
      if(!cfgOk) { if(ArraySize(f) >= 2) JtResult(f[1], false, 0, "Settings from J could not be read. Nothing was sent to the broker.", 0, 0, 0); continue; }
      RunAuto(f, GetTickCount64() - t0);
     }

   if(ArraySize(g_res) > 0)         g_nextSync = GetTickCount64();            // a result goes back at once
   else if(ArraySize(g_reqSym) > 0) g_nextSync = GetTickCount64() + 200;      // candles are waiting: next one shortly
   else if(histMore)                g_nextSync = GetTickCount64() + 400;      // more trade history to send
   else                             g_nextSync = started + (ulong)g_pollMs;
   if(elapsed > 2000 && g_watching) Print("J Terminal: slow call to J (", (string)elapsed, " ms)");
  }

void ShowStatus()
  {
   string age = g_lastOk == 0 ? "never" : IntegerToString((long)((GetTickCount64() - g_lastOk) / 1000)) + " s ago";
   Comment("J Terminal ", JT_VERSION, "\n",
           "Link: ", g_status, " (last answer ", age, ")\n",
           "New trades from J: ", g_trading ? "ON" : "OFF", "   max ", DoubleToString(g_maxLot, 2), " lots, ", IntegerToString(g_maxPos), " open trades\n",
           "Trailing stops: ", g_trail ? ("ON  ATR " + IntegerToString(g_atrPeriod) + " " + g_atrTfName + " x " + DoubleToString(g_atrMult, 2)
           + ", starts after " + DoubleToString(g_startAtr, 2) + " ATR" + (g_trailScope == 1 ? ", every trade" : ", manual and J trades")) : "OFF", "\n",
           "MT5 allows trading: ", TradeAllowed() ? "yes" : "NO (turn on Algo Trading)");
  }

//+------------------------------------------------------------------+
//| events                                                           |
//+------------------------------------------------------------------+
int OnInit()
  {
   if(MQLInfoInteger(MQL_TESTER) || MQLInfoInteger(MQL_OPTIMIZATION)) { Print("J Terminal does nothing in the Strategy Tester."); return INIT_SUCCEEDED; }
   string parts[];
   string link = InpLink;
   StringTrimLeft(link); StringTrimRight(link);
   int nParts = StringSplit(link, '|', parts);
   if(nParts != 3 || StringFind(parts[0], "https://") != 0 || StringLen(parts[1]) < 20 || StringLen(parts[2]) < 20)
     {
      // say what is wrong with the code. MT5 keeps "name=value" of an input to 255 characters, so a long code loses its end.
      int got = StringLen(link);
      string why = "the code is not complete (" + IntegerToString(got) + " characters)";
      if(got == 0) why = "the input 'Connection code from J' is empty";
      else if(got >= 240) why = "MT5 cut the code off at " + IntegerToString(got) + " characters. Make a new code in J, it is shorter now";
      Alert("J Terminal: ", why, ". Paste the connection code from J (Terminal > Settings) into the EA's input.");
      Print("J Terminal: ", why, ".");
      return INIT_PARAMETERS_INCORRECT;
     }
   g_url = parts[0] + "/rest/v1/rpc/terminal_sync"; g_anon = parts[1]; g_key = parts[2];
   trade.SetExpertMagicNumber((ulong)InpMagic);
   trade.SetDeviationInPoints((ulong)MathMax(0, InpSlippagePoints));
   trade.SetAsyncMode(false);
   trade.LogLevel(LOG_LEVEL_ERRORS);
   LoadCfg();
   AutoLoad();
   g_histFrom = -1; g_histSkipTo = 0; g_histDirty = true;
   g_ready = true;
   EventSetMillisecondTimer(250);
   Print("J Terminal ", JT_VERSION, " started on account ", IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)), ". Allow WebRequest for: ", parts[0]);
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   ReleaseAtr();
   Comment("");
  }

void OnTimer()
  {
   if(!g_ready) return;
   ulong now = GetTickCount64();
   AutoTrail();
   if(now >= g_nextTrail) { g_nextTrail = now + 1000; Trail(); ShowStatus(); }
   if(now >= g_nextSync) Sync();
  }

// a fill, a close or a changed stop: tell J now rather than at the next beat
void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &request, const MqlTradeResult &result)
  {
   if(trans.type == TRADE_TRANSACTION_DEAL_ADD) g_histDirty = true;   // a trade may have closed: its history goes to J
   if(g_ready && g_linkOk && g_watching) g_nextSync = 0;
  }

void OnTick() { }
//+------------------------------------------------------------------+
