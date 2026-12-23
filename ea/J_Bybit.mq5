//+------------------------------------------------------------------+
//| J_Bybit.mq5                                                      |
//| The link between a Bybit account and the J web terminal, for     |
//| Bybit's USDT perpetual and dated futures (category "linear").    |
//|                                                                  |
//| It runs inside MT5 on your own PC, next to J_Terminal, because   |
//| MT5 is already open there all day. It does not trade in MT5: it  |
//| calls Bybit's V5 API from this PC with YOUR Bybit API key, which |
//| stays in this EA's inputs and is never sent to J.                |
//|                                                                  |
//| What it does, on a timer:                                        |
//|   1. tells J the Bybit account (no money is shown in J), open    |
//|      positions, waiting orders, prices, candles J asked for and  |
//|      closed trades, in the same format J_Terminal uses;          |
//|   2. runs the orders J hands it (each one once, never late) and  |
//|      reports what Bybit answered.                                |
//|                                                                  |
//| Setup (docs/bybit.md):                                           |
//|   - On Bybit: API key, "System-generated", Read-Write, Contract   |
//|     Orders and Positions only, NO withdrawal or transfer, and    |
//|     bound to your home IP address.                              |
//|   - In J: Terminal, switch to Bybit, "Make connection code".     |
//|   - In MT5: Tools > Options > Expert Advisors > Allow WebRequest |
//|     for the J address AND https://api.bybit.com (or the demo /   |
//|     testnet address). Attach J_Bybit to ONE chart, paste the     |
//|     code, the key and the secret.                                |
//|                                                                  |
//| Safety: new trades from J are refused unless switched on in J;   |
//| the largest order value (USDT), the open-trade limit and the     |
//| daily loss limit are checked here again.                         |
//+------------------------------------------------------------------+
#property copyright "J"
#property version   "1.20"
#property description "J Bybit link: Bybit USDT futures in the J web terminal. The Bybit key stays on this PC."

#define JB_VERSION   "1.20"
#define JB_HIST_DAYS 365                   // how far back the first upload of the closed trades goes
#define JB_HIST_BATCH 40                   // closed trades sent to J per call
#define JB_RECV      "5000"                // Bybit's receive window, ms

enum JbServer { BYBIT_LIVE = 0, BYBIT_DEMO = 1, BYBIT_TESTNET = 2 };

input string   InpLink   = "";             // Connection code from J (Terminal > Bybit > Link)
input string   InpKey    = "";             // Bybit API key
input string   InpSecret = "";             // Bybit API secret
input JbServer InpServer = BYBIT_LIVE;     // Bybit: live, demo trading or testnet

// ---- link to J ----
string g_url = "", g_anon = "", g_key = "";
bool   g_ready = false;
string g_status = "starting";
ulong  g_nextSync = 0, g_lastOk = 0;
int    g_fail = 0;

// ---- Bybit ----
string g_api = "https://api.bybit.com";
long   g_srvBase = 0; ulong g_tickBase = 0; ulong g_nextTime = 0;   // Bybit's clock: server ms at a GetTickCount64() moment
string g_uid = "";                         // Bybit user id: the "account" J keys the history on
bool   g_keyOk = false, g_canTrade = false;
string g_keyWhy = "not checked yet";
ulong  g_nextKeyCheck = 0;
int    g_bybitFail = 0;

// ---- settings from J ----
bool   g_watching = false, g_quotesAlways = false, g_trading = false;
int    g_pollMs = 3000, g_maxPos = 0;
double g_maxValue = 0.0, g_dailyLoss = 0.0;

// ---- what J wants ----
string g_watch[]; string g_watchSig = "";
string g_focusSym[]; string g_focusTf[]; int g_focusTurn = 0;
string g_reqSym[];  string g_reqTf[];  int g_reqCount[];
ulong  g_nextMw = 0;

// ---- outgoing queues ----
string g_res[]; string g_ev[]; string g_doneIds[];

// ---- instruments (all linear contracts Bybit lists) ----
string g_insSym[]; double g_insTick[], g_insStep[], g_insMin[], g_insMax[], g_insLev[]; string g_insType[]; bool g_insOn[];
ulong  g_nextIns = 0;

// ---- last report from Bybit ----
string g_posSym[]; string g_posSide[]; double g_posSize[];             // open positions, for closes and counts
string g_ordId[];  long g_ordTicket[]; string g_ordSym[]; bool g_ordStop[];
string g_sinceKey[]; long g_sinceT[];                                   // when each open position was first seen (symbol|side)
double g_balance = 0, g_equity = 0, g_free = 0;
ulong  g_nextWallet = 0;
double g_today = 0; ulong g_nextToday = 0; bool g_todayOk = false;

// ---- closed trades ----
long g_histFrom = -1, g_histSkipTo = 0; bool g_histDirty = true; ulong g_nextHist = 0;

//+------------------------------------------------------------------+
//| small helpers                                                    |
//+------------------------------------------------------------------+
void JbPush(string &arr[], string v) { int n = ArraySize(arr); ArrayResize(arr, n + 1); arr[n] = v; }
void JbPushI(int &arr[], int v)      { int n = ArraySize(arr); ArrayResize(arr, n + 1); arr[n] = v; }
void JbPushL(long &arr[], long v)    { int n = ArraySize(arr); ArrayResize(arr, n + 1); arr[n] = v; }
void JbPushD(double &arr[], double v){ int n = ArraySize(arr); ArrayResize(arr, n + 1); arr[n] = v; }
void JbPushB(bool &arr[], bool v)    { int n = ArraySize(arr); ArrayResize(arr, n + 1); arr[n] = v; }
int  JbFind(string &arr[], string v) { for(int i = 0; i < ArraySize(arr); i++) if(arr[i] == v) return i; return -1; }
void JbDropFirst(string &arr[], int n)
  {
   int size = ArraySize(arr);
   if(n <= 0) return;
   if(n >= size) { ArrayResize(arr, 0); return; }
   for(int i = n; i < size; i++) arr[i - n] = arr[i];
   ArrayResize(arr, size - n);
  }

string JbStr(string v)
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
string JbNum(double v, int digits) { return DoubleToString(v, digits); }
string JbBool(bool v) { return v ? "true" : "false"; }

void JbEvent(string kind, string text)
  {
   Print("J Bybit: ", text);
   if(ArraySize(g_ev) >= 50) return;
   JbPush(g_ev, "{\"k\":" + JbStr(kind) + ",\"t\":" + JbStr(text) + "}");
  }

// decimals of a step such as 0.001 -> 3
int StepDigits(double step)
  {
   if(step <= 0) return 8;
   for(int d = 0; d <= 10; d++) if(MathAbs(step * MathPow(10, d) - MathRound(step * MathPow(10, d))) < 1e-7) return d;
   return 10;
  }
long LMax(long a, long b) { return a > b ? a : b; }
long LMin(long a, long b) { return a < b ? a : b; }
double FloorTo(double v, double step) { return step > 0 ? MathFloor(v / step + 1e-9) * step : v; }

// a number that stays the same for a name: tickets J can keep (53 bits, so the browser reads them exactly)
long JbHash(string s)
  {
   ulong h = 0xCBF29CE484222325;                                    // FNV-1a 64
   uchar b[];
   int n = StringToCharArray(s, b, 0, WHOLE_ARRAY, CP_UTF8) - 1;
   for(int i = 0; i < n; i++) { h ^= (ulong)b[i]; h *= 0x100000001B3; }
   return (long)(h & 0x1FFFFFFFFFFFFF);
  }
long PosTicket(string sym) { return JbHash("pos:" + sym); }

string BybitInterval(string tf)
  {
   if(tf == "M1") return "1";   if(tf == "M5") return "5";   if(tf == "M15") return "15"; if(tf == "M30") return "30";
   if(tf == "H1") return "60";  if(tf == "H4") return "240"; if(tf == "D1") return "D";   if(tf == "W1") return "W";
   return "";
  }

//+------------------------------------------------------------------+
//| HMAC-SHA256 (Bybit signs every private request with it)          |
//+------------------------------------------------------------------+
void Sha256(uchar &data[], uchar &out[]) { uchar none[]; CryptEncode(CRYPT_HASH_SHA256, data, none, out); }

string HmacSha256Hex(string secret, string message)
  {
   uchar key[], msg[];
   int kl = StringToCharArray(secret, key, 0, WHOLE_ARRAY, CP_UTF8) - 1; ArrayResize(key, kl);
   int ml = StringToCharArray(message, msg, 0, WHOLE_ARRAY, CP_UTF8) - 1; ArrayResize(msg, ml);
   if(kl > 64) { uchar hk[]; Sha256(key, hk); ArrayResize(key, ArraySize(hk)); ArrayCopy(key, hk); kl = ArraySize(key); }
   uchar k0[64];
   for(int i = 0; i < 64; i++) k0[i] = (uchar)(i < kl ? key[i] : 0);
   uchar inner[]; ArrayResize(inner, 64 + ml);
   for(int i = 0; i < 64; i++) inner[i] = (uchar)(k0[i] ^ 0x36);
   for(int i = 0; i < ml; i++) inner[64 + i] = msg[i];
   uchar ih[]; Sha256(inner, ih);
   uchar outer[]; ArrayResize(outer, 64 + ArraySize(ih));
   for(int i = 0; i < 64; i++) outer[i] = (uchar)(k0[i] ^ 0x5c);
   for(int i = 0; i < ArraySize(ih); i++) outer[64 + i] = ih[i];
   uchar oh[]; Sha256(outer, oh);
   string hex = "";
   for(int i = 0; i < ArraySize(oh); i++) hex += StringFormat("%02x", oh[i]);
   return hex;
  }

//+------------------------------------------------------------------+
//| a small JSON reader: the whole answer becomes a list of nodes    |
//+------------------------------------------------------------------+
#define JN_OBJ 1
#define JN_ARR 2
#define JN_STR 3
#define JN_NUM 4
#define JN_LIT 5
int    jT[]; string jK[]; string jV[]; int jFirst[]; int jNext[]; int jLast[];
int    jN = 0;
string jS; int jP = 0, jL = 0; bool jBad = false;

int JNew(int parent, int type, string key)
  {
   int n = jN++;
   if(ArraySize(jT) < jN)
     {
      int cap = jN + 1024;
      ArrayResize(jT, cap); ArrayResize(jK, cap); ArrayResize(jV, cap); ArrayResize(jFirst, cap); ArrayResize(jNext, cap); ArrayResize(jLast, cap);
     }
   jT[n] = type; jK[n] = key; jV[n] = ""; jFirst[n] = -1; jNext[n] = -1; jLast[n] = -1;
   if(parent >= 0) { if(jFirst[parent] < 0) jFirst[parent] = n; else jNext[jLast[parent]] = n; jLast[parent] = n; }
   return n;
  }
void JSkip() { while(jP < jL) { ushort c = StringGetCharacter(jS, jP); if(c == ' ' || c == '\n' || c == '\r' || c == '\t') jP++; else break; } }

ushort Hex4(string h)
  {
   ushort v = 0;
   for(int i = 0; i < StringLen(h); i++)
     {
      ushort c = StringGetCharacter(h, i);
      int d = (c >= '0' && c <= '9') ? c - '0' : (c >= 'a' && c <= 'f') ? c - 'a' + 10 : (c >= 'A' && c <= 'F') ? c - 'A' + 10 : 0;
      v = (ushort)(v * 16 + d);
     }
   return v;
  }

string JReadString()
  {
   jP++;                                                         // the opening quote
   string out = "";
   int start = jP;
   while(jP < jL)
     {
      ushort c = StringGetCharacter(jS, jP);
      if(c == '"') { out += StringSubstr(jS, start, jP - start); jP++; return out; }
      if(c == '\\')
        {
         out += StringSubstr(jS, start, jP - start);
         ushort e = StringGetCharacter(jS, jP + 1);
         if(e == 'n') out += "\n"; else if(e == 't') out += "\t"; else if(e == 'r') out += "\r"; else if(e == 'b' || e == 'f') out += " ";
         else if(e == 'u') { out += ShortToString(Hex4(StringSubstr(jS, jP + 2, 4))); jP += 4; }
         else out += ShortToString(e);
         jP += 2; start = jP; continue;
        }
      jP++;
     }
   jBad = true; return out;
  }

void JValue(int parent, string key)
  {
   JSkip();
   if(jP >= jL) { jBad = true; return; }
   ushort c = StringGetCharacter(jS, jP);
   if(c == '{')
     {
      int n = JNew(parent, JN_OBJ, key); jP++; JSkip();
      if(jP < jL && StringGetCharacter(jS, jP) == '}') { jP++; return; }
      while(!jBad && jP < jL)
        {
         JSkip();
         if(StringGetCharacter(jS, jP) != '"') { jBad = true; return; }
         string k = JReadString(); JSkip();
         if(StringGetCharacter(jS, jP) != ':') { jBad = true; return; }
         jP++; JValue(n, k); JSkip();
         ushort d = StringGetCharacter(jS, jP);
         if(d == ',') { jP++; continue; }
         if(d == '}') { jP++; return; }
         jBad = true; return;
        }
      return;
     }
   if(c == '[')
     {
      int n = JNew(parent, JN_ARR, key); jP++; JSkip();
      if(jP < jL && StringGetCharacter(jS, jP) == ']') { jP++; return; }
      while(!jBad && jP < jL)
        {
         JValue(n, ""); JSkip();
         ushort d = StringGetCharacter(jS, jP);
         if(d == ',') { jP++; continue; }
         if(d == ']') { jP++; return; }
         jBad = true; return;
        }
      return;
     }
   if(c == '"') { int n = JNew(parent, JN_STR, key); jV[n] = JReadString(); return; }
   int start = jP;
   while(jP < jL) { ushort d = StringGetCharacter(jS, jP); if(d == ',' || d == '}' || d == ']' || d == ' ' || d == '\n' || d == '\r' || d == '\t') break; jP++; }
   string lit = StringSubstr(jS, start, jP - start);
   if(lit == "") { jBad = true; return; }
   int n = JNew(parent, (lit == "true" || lit == "false" || lit == "null") ? JN_LIT : JN_NUM, key);
   jV[n] = (lit == "null") ? "" : lit;
  }

// parse; the root is node 0, or -1 when the text is not JSON
int JParse(string text)
  {
   jN = 0; jS = text; jP = 0; jL = StringLen(text); jBad = false;
   JValue(-1, "");
   return (jBad || jN == 0) ? -1 : 0;
  }
int    JGet(int obj, string key) { if(obj < 0) return -1; for(int c = jFirst[obj]; c >= 0; c = jNext[c]) if(jK[c] == key) return c; return -1; }
string JS(int obj, string key) { int c = JGet(obj, key); return c < 0 ? "" : jV[c]; }
double JD(int obj, string key) { int c = JGet(obj, key); return (c < 0 || jV[c] == "") ? 0.0 : StringToDouble(jV[c]); }
long   JL(int obj, string key) { int c = JGet(obj, key); return (c < 0 || jV[c] == "") ? 0 : StringToInteger(jV[c]); }
int    JAt(int arr, int i) { int k = 0; for(int c = (arr < 0 ? -1 : jFirst[arr]); c >= 0; c = jNext[c]) { if(k == i) return c; k++; } return -1; }

//+------------------------------------------------------------------+
//| Bybit V5 REST                                                    |
//+------------------------------------------------------------------+
long BybitNow() { return g_srvBase + (long)(GetTickCount64() - g_tickBase); }

// one call; on success the answer is parsed and `res` is its "result" node. rc/msg: Bybit's code and words
bool Bybit(string method, string path, string query, string body, bool priv, int &res, long &rc, string &msg)
  {
   res = -1; rc = -1; msg = "";
   string url = g_api + path + (query != "" ? "?" + query : "");
   string headers = "Content-Type: application/json\r\n";
   if(priv)
     {
      string ts = IntegerToString(BybitNow());
      string sign = HmacSha256Hex(InpSecret, ts + InpKey + JB_RECV + (method == "GET" ? query : body));
      headers += "X-BAPI-API-KEY: " + InpKey + "\r\nX-BAPI-TIMESTAMP: " + ts + "\r\nX-BAPI-SIGN: " + sign + "\r\nX-BAPI-RECV-WINDOW: " + JB_RECV + "\r\n";
     }
   char data[]; char result[]; string rh;
   if(method == "POST") { int len = StringToCharArray(body, data, 0, WHOLE_ARRAY, CP_UTF8); if(len > 0) ArrayResize(data, len - 1); }
   ResetLastError();
   int code = WebRequest(method, url, headers, 8000, data, result, rh);
   int err = GetLastError();
   if(code == -1)
     {
      g_bybitFail++;
      msg = (err == 4014) ? "WebRequest is not allowed for " + g_api + " (Tools > Options > Expert Advisors)" : "no connection to Bybit (error " + IntegerToString(err) + ")";
      return false;
     }
   string text = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   if(code == 403) { msg = "Bybit refused this connection (403): too many requests, or a country Bybit does not serve"; g_bybitFail++; return false; }
   if(JParse(text) < 0) { msg = "unreadable answer from Bybit (HTTP " + IntegerToString(code) + ")"; g_bybitFail++; return false; }
   rc = JL(0, "retCode"); msg = JS(0, "retMsg");
   if(rc != 0) return false;
   g_bybitFail = 0;
   res = JGet(0, "result");
   return true;
  }

// Bybit's clock, so signed requests fall inside its receive window whatever this PC's clock says
bool SyncClock()
  {
   int res; long rc; string msg;
   ulong t0 = GetTickCount64();
   if(!Bybit("GET", "/v5/market/time", "", "", false, res, rc, msg)) return false;
   long t = JL(0, "time");
   if(t <= 0) t = (long)StringToInteger(JS(res, "timeSecond")) * 1000;
   if(t <= 0) return false;
   g_srvBase = t + (long)((GetTickCount64() - t0) / 2); g_tickBase = GetTickCount64();
   return true;
  }

// is the key good, and may it trade derivatives?
void CheckKey()
  {
   int res; long rc; string msg;
   if(!Bybit("GET", "/v5/user/query-api", "", "", true, res, rc, msg))
     {
      g_keyOk = false; g_canTrade = false;
      if(rc == 10003 || rc == 10004) g_keyWhy = "Bybit does not accept this API key or secret";
      else if(rc == 10010) g_keyWhy = "this PC's IP address is not on the key's IP list at Bybit";
      else if(rc == 10002) g_keyWhy = "this PC's clock is too far from Bybit's";
      else g_keyWhy = "Bybit: " + msg + (rc > 0 ? " (" + IntegerToString(rc) + ")" : "");
      return;
     }
   g_keyOk = true;
   g_uid = JS(res, "userID");
   bool readOnly = (JL(res, "readOnly") != 0);
   int perm = JGet(JGet(res, "permissions"), "ContractTrade");
   bool contract = false;
   for(int c = (perm < 0 ? -1 : jFirst[perm]); c >= 0; c = jNext[c]) if(jV[c] == "Order" || jV[c] == "Position") contract = true;
   g_canTrade = !readOnly && contract;
   g_keyWhy = g_canTrade ? "ok" : "the key may not trade derivatives (give it Contract Orders and Positions)";
   int ips = JGet(res, "ips");
   bool open = false;
   for(int c = (ips < 0 ? -1 : jFirst[ips]); c >= 0; c = jNext[c]) if(jV[c] == "*" || jV[c] == "") open = true;
   int wd = JGet(JGet(res, "permissions"), "Wallet");
   bool wallet = false;
   for(int c = (wd < 0 ? -1 : jFirst[wd]); c >= 0; c = jNext[c]) if(jV[c] != "") wallet = true;
   static bool said = false;
   if(!said)
     {
      said = true;
      if(open)   JbEvent("warn", "The Bybit key is not bound to an IP address. Bind it to this PC's IP at Bybit, so a stolen key is useless elsewhere.");
      if(wallet) JbEvent("warn", "The Bybit key has wallet (transfer or withdrawal) permission. J needs only Contract Orders and Positions: make a new key without it.");
     }
  }

void LoadInstruments()
  {
   ArrayResize(g_insSym, 0); ArrayResize(g_insTick, 0); ArrayResize(g_insStep, 0); ArrayResize(g_insMin, 0); ArrayResize(g_insMax, 0);
   ArrayResize(g_insLev, 0); ArrayResize(g_insType, 0); ArrayResize(g_insOn, 0);
   string cursor = "";
   for(int page = 0; page < 10; page++)
     {
      int res; long rc; string msg;
      string q = "category=linear&limit=1000" + (cursor != "" ? "&cursor=" + cursor : "");
      if(!Bybit("GET", "/v5/market/instruments-info", q, "", false, res, rc, msg)) { Print("J Bybit: instruments: ", msg); return; }
      int list = JGet(res, "list");
      for(int c = (list < 0 ? -1 : jFirst[list]); c >= 0; c = jNext[c])
        {
         string quote = JS(c, "settleCoin");
         if(quote != "USDT") continue;                                // USDT-settled: what the position list reads
         JbPush(g_insSym, JS(c, "symbol"));
         JbPushD(g_insTick, JD(JGet(c, "priceFilter"), "tickSize"));
         int lot = JGet(c, "lotSizeFilter");
         JbPushD(g_insStep, JD(lot, "qtyStep")); JbPushD(g_insMin, JD(lot, "minOrderQty"));
         double mx = JD(lot, "maxMktOrderQty"); if(mx <= 0) mx = JD(lot, "maxOrderQty");
         JbPushD(g_insMax, mx);
         JbPushD(g_insLev, JD(JGet(c, "leverageFilter"), "maxLeverage"));
         JbPush(g_insType, JS(c, "contractType"));
         JbPushB(g_insOn, JS(c, "status") == "Trading");
        }
      cursor = JS(res, "nextPageCursor");
      if(cursor == "") break;
     }
   Print("J Bybit: ", IntegerToString(ArraySize(g_insSym)), " contracts");
  }
int Ins(string sym) { return JbFind(g_insSym, sym); }

//+------------------------------------------------------------------+
//| what Bybit reports, in J's format                                |
//+------------------------------------------------------------------+
void RefreshWallet()
  {
   int res; long rc; string msg;
   if(!Bybit("GET", "/v5/account/wallet-balance", "accountType=UNIFIED", "", true, res, rc, msg)) return;
   int a = JAt(JGet(res, "list"), 0);
   if(a < 0) return;
   g_balance = JD(a, "totalWalletBalance"); g_equity = JD(a, "totalEquity"); g_free = JD(a, "totalAvailableBalance");
  }

string AccountJson()
  {
   string server = InpServer == BYBIT_DEMO ? "Bybit demo" : InpServer == BYBIT_TESTNET ? "Bybit testnet" : "Bybit";
   return "{\"login\":" + JbStr(g_uid != "" ? "bybit-" + g_uid : "bybit") + ",\"server\":" + JbStr(server) + ",\"company\":\"Bybit\",\"cur\":\"USDT\""
          + ",\"bal\":" + JbNum(g_balance, 2) + ",\"eq\":" + JbNum(g_equity, 2) + ",\"margin\":0,\"free\":" + JbNum(g_free, 2)
          + ",\"lev\":0,\"trade\":" + JbBool(g_keyOk && g_canTrade) + ",\"hedge\":false}";
  }

long SinceOf(string sym, string side)
  {
   string k = sym + "|" + side;
   int i = JbFind(g_sinceKey, k);
   if(i >= 0) return g_sinceT[i];
   JbPush(g_sinceKey, k); JbPushL(g_sinceT, BybitNow() / 1000);
   SaveSince();
   return g_sinceT[ArraySize(g_sinceT) - 1];
  }
string SinceFile() { return "J_Bybit_" + (g_uid != "" ? g_uid : "x") + "_since.txt"; }
void SaveSince()
  {
   int h = FileOpen(SinceFile(), FILE_WRITE | FILE_TXT | FILE_ANSI);
   if(h == INVALID_HANDLE) return;
   for(int i = 0; i < ArraySize(g_sinceKey); i++) FileWriteString(h, g_sinceKey[i] + "=" + IntegerToString(g_sinceT[i]) + "\n");
   FileClose(h);
  }
void LoadSince()
  {
   ArrayResize(g_sinceKey, 0); ArrayResize(g_sinceT, 0);
   int h = FileOpen(SinceFile(), FILE_READ | FILE_TXT | FILE_ANSI);
   if(h == INVALID_HANDLE) return;
   while(!FileIsEnding(h))
     {
      string line = FileReadString(h);
      int eq = StringFind(line, "=");
      if(eq > 0) { JbPush(g_sinceKey, StringSubstr(line, 0, eq)); JbPushL(g_sinceT, StringToInteger(StringSubstr(line, eq + 1))); }
     }
   FileClose(h);
  }

bool PositionsJson(string &out)
  {
   int res; long rc; string msg;
   if(!Bybit("GET", "/v5/position/list", "category=linear&limit=200&settleCoin=USDT", "", true, res, rc, msg)) return false;
   ArrayResize(g_posSym, 0); ArrayResize(g_posSide, 0); ArrayResize(g_posSize, 0);
   string keep[];
   out = "[";
   int k = 0;
   int list = JGet(res, "list");
   for(int c = (list < 0 ? -1 : jFirst[list]); c >= 0; c = jNext[c])
     {
      double size = JD(c, "size");
      string side = JS(c, "side");
      if(size <= 0 || (side != "Buy" && side != "Sell")) continue;
      string sym = JS(c, "symbol");
      string d = side == "Buy" ? "buy" : "sell";
      int i = Ins(sym);
      int dg = i >= 0 ? StepDigits(g_insTick[i]) : 4;
      JbPush(g_posSym, sym); JbPush(g_posSide, d); JbPushD(g_posSize, size);
      JbPush(keep, sym + "|" + d);
      if(k++ > 0) out += ",";
      out += "{\"t\":" + IntegerToString(PosTicket(sym)) + ",\"s\":" + JbStr(sym) + ",\"d\":\"" + d + "\",\"v\":" + JbNum(size, 8)
             + ",\"o\":" + JbNum(JD(c, "avgPrice"), dg) + ",\"sl\":" + JbNum(JD(c, "stopLoss"), dg) + ",\"tp\":" + JbNum(JD(c, "takeProfit"), dg)
             + ",\"p\":" + JbNum(JD(c, "markPrice"), dg) + ",\"pl\":" + JbNum(JD(c, "unrealisedPnl"), 2) + ",\"sw\":0,\"m\":0,\"c\":\"\""
             + ",\"at\":" + IntegerToString(SinceOf(sym, d)) + ",\"lq\":" + JbNum(JD(c, "liqPrice"), dg) + "}";
     }
   // forget the start times of positions that are gone
   bool changed = false;
   for(int i = ArraySize(g_sinceKey) - 1; i >= 0; i--)
      if(JbFind(keep, g_sinceKey[i]) < 0)
        {
         for(int j = i; j < ArraySize(g_sinceKey) - 1; j++) { g_sinceKey[j] = g_sinceKey[j + 1]; g_sinceT[j] = g_sinceT[j + 1]; }
         ArrayResize(g_sinceKey, ArraySize(g_sinceKey) - 1); ArrayResize(g_sinceT, ArraySize(g_sinceT) - 1); changed = true;
        }
   if(changed) SaveSince();
   out += "]";
   return true;
  }

bool OrdersJson(string &out)
  {
   int res; long rc; string msg;
   if(!Bybit("GET", "/v5/order/realtime", "category=linear&limit=50&settleCoin=USDT", "", true, res, rc, msg)) return false;
   ArrayResize(g_ordId, 0); ArrayResize(g_ordTicket, 0); ArrayResize(g_ordSym, 0); ArrayResize(g_ordStop, 0);
   out = "[";
   int k = 0;
   int list = JGet(res, "list");
   for(int c = (list < 0 ? -1 : jFirst[list]); c >= 0; c = jNext[c])
     {
      string st = JS(c, "orderStatus");
      if(st != "New" && st != "PartiallyFilled" && st != "Untriggered") continue;
      if(JS(c, "reduceOnly") == "true" || JS(c, "stopOrderType") == "TakeProfit" || JS(c, "stopOrderType") == "StopLoss"
         || JS(c, "stopOrderType") == "PartialTakeProfit" || JS(c, "stopOrderType") == "PartialStopLoss" || JS(c, "stopOrderType") == "TrailingStop") continue;
      string sym = JS(c, "symbol"), oid = JS(c, "orderId");
      bool buy = JS(c, "side") == "Buy";
      bool stop = JD(c, "triggerPrice") > 0;
      double price = stop ? JD(c, "triggerPrice") : JD(c, "price");
      int i = Ins(sym);
      int dg = i >= 0 ? StepDigits(g_insTick[i]) : 4;
      long t = JbHash(oid);
      JbPush(g_ordId, oid); JbPushL(g_ordTicket, t); JbPush(g_ordSym, sym); JbPushB(g_ordStop, stop);
      if(k++ > 0) out += ",";
      out += "{\"t\":" + IntegerToString(t) + ",\"s\":" + JbStr(sym) + ",\"ty\":\"" + (buy ? "buy" : "sell") + (stop ? "_stop" : "_limit") + "\""
             + ",\"v\":" + JbNum(JD(c, "qty") - JD(c, "cumExecQty"), 8) + ",\"p\":" + JbNum(price, dg)
             + ",\"sl\":" + JbNum(JD(c, "stopLoss"), dg) + ",\"tp\":" + JbNum(JD(c, "takeProfit"), dg)
             + ",\"m\":0,\"c\":" + JbStr(JS(c, "orderLinkId")) + ",\"at\":" + IntegerToString(JL(c, "createdTime") / 1000) + "}";
     }
   out += "]";
   return true;
  }

// prices of every linear contract in one call; J gets those it watches
string QuotesJson()
  {
   int nw = ArraySize(g_watch);
   if(nw == 0) return "";
   string out = "[";
   int k = 0;
   // a few watched contracts: one small answer each; more: one answer with every contract's price
   int calls = nw <= 6 ? nw : 1;
   for(int w = 0; w < calls; w++)
     {
   int res; long rc; string msg;
   if(!Bybit("GET", "/v5/market/tickers", "category=linear" + (nw <= 6 ? "&symbol=" + g_watch[w] : ""), "", false, res, rc, msg)) continue;
   long t = JL(0, "time") / 1000;
   int list = JGet(res, "list");
   for(int c = (list < 0 ? -1 : jFirst[list]); c >= 0; c = jNext[c])
     {
      string sym = JS(c, "symbol");
      if(JbFind(g_watch, sym) < 0) continue;
      double b = JD(c, "bid1Price"), a = JD(c, "ask1Price");
      if(b <= 0 || a <= 0) continue;
      int i = Ins(sym);
      int dg = i >= 0 ? StepDigits(g_insTick[i]) : 4;
      if(k++ > 0) out += ",";
      out += "{\"s\":" + JbStr(sym) + ",\"b\":" + JbNum(b, dg) + ",\"a\":" + JbNum(a, dg) + ",\"t\":" + IntegerToString(t) + "}";
     }
     }
   return k > 0 ? out + "]" : "";
  }

string SpecsJson()
  {
   string out = "[";
   int k = 0;
   for(int w = 0; w < ArraySize(g_watch); w++)
     {
      int i = Ins(g_watch[w]);
      if(i < 0) continue;
      if(k++ > 0) out += ",";
      // one coin is one contract; a tick of price is worth the tick size in USDT per coin
      out += "{\"s\":" + JbStr(g_insSym[i]) + ",\"dg\":" + IntegerToString(StepDigits(g_insTick[i])) + ",\"pt\":" + JbNum(g_insTick[i], 10)
             + ",\"ts\":" + JbNum(g_insTick[i], 10) + ",\"tv\":" + JbNum(g_insTick[i], 10) + ",\"cs\":1"
             + ",\"vmin\":" + JbNum(g_insMin[i], 10) + ",\"vmax\":" + JbNum(g_insMax[i], 4) + ",\"vstep\":" + JbNum(g_insStep[i], 10) + ",\"sl\":0}";
     }
   return out + "]";
  }

// every contract Bybit is trading, with its folder: perpetuals and dated futures
string MarketWatchJson(string &folders)
  {
   string out = "[";
   folders = "[";
   int k = 0;
   for(int i = 0; i < ArraySize(g_insSym) && k < 20000; i++)
     {
      if(!g_insOn[i]) continue;
      if(k++ > 0) { out += ","; folders += ","; }
      out += JbStr(g_insSym[i]);
      folders += JbStr(StringFind(g_insType[i], "Perpetual") >= 0 ? "Crypto/Perpetuals" : "Crypto/Futures");
     }
   folders += "]";
   return out + "]";
  }

// candles, oldest first; Bybit sends the newest first
string BarsJson(string sym, string tf, int count, bool full, bool &ok)
  {
   ok = false;
   string iv = BybitInterval(tf);
   if(iv == "" || Ins(sym) < 0) return "";
   int res; long rc; string msg;
   if(!Bybit("GET", "/v5/market/kline", "category=linear&symbol=" + sym + "&interval=" + iv + "&limit=" + IntegerToString(LMax(1, LMin(1000, count))), "", false, res, rc, msg)) return "";
   int list = JGet(res, "list");
   int n = 0;
   for(int c = (list < 0 ? -1 : jFirst[list]); c >= 0; c = jNext[c]) n++;
   if(n == 0) return "";
   int idx[]; ArrayResize(idx, n);
   int k = 0;
   for(int c = jFirst[list]; c >= 0; c = jNext[c]) idx[k++] = c;
   int dg = StepDigits(g_insTick[Ins(sym)]);
   string out = "{\"s\":" + JbStr(sym) + ",\"tf\":" + JbStr(tf) + ",\"full\":" + JbBool(full) + ",\"r\":[";
   for(int j = n - 1; j >= 0; j--)
     {
      int row = idx[j];
      int a = jFirst[row];
      if(a < 0) continue;
      string v[]; ArrayResize(v, 0);
      for(int c = a; c >= 0; c = jNext[c]) JbPush(v, jV[c]);
      if(ArraySize(v) < 6) continue;
      out += (j == n - 1 ? "" : ",") + "[" + IntegerToString(StringToInteger(v[0]) / 1000) + "," + JbNum(StringToDouble(v[1]), dg) + "," + JbNum(StringToDouble(v[2]), dg)
             + "," + JbNum(StringToDouble(v[3]), dg) + "," + JbNum(StringToDouble(v[4]), dg) + "," + IntegerToString((long)MathRound(StringToDouble(v[5]))) + "]";
     }
   ok = true;
   return out + "]}";
  }

// asked-for candle sets first (whole), then the last bars of open charts, two charts a call in turn
string AllBarsJson()
  {
   string out = "[";
   int k = 0;
   for(int i = 0; i < ArraySize(g_reqSym) && i < 2; i++)
     {
      bool ok; string b = BarsJson(g_reqSym[i], g_reqTf[i], g_reqCount[i], true, ok);
      if(ok) { if(k++ > 0) out += ","; out += b; }
     }
   int nf = ArraySize(g_focusSym);
   for(int j = 0; j < nf && j < 2; j++)
     {
      int i = (g_focusTurn + j) % nf;
      bool ok; string b = BarsJson(g_focusSym[i], g_focusTf[i], 3, false, ok);
      if(ok) { if(k++ > 0) out += ","; out += b; }
     }
   if(nf > 0) g_focusTurn = (g_focusTurn + 2) % nf;
   return k > 0 ? out + "]" : "";
  }

// closed trades from Bybit's closed P&L, oldest first, 7 days a request (Bybit's window); prices and times only
string HistoryJson(int &count, bool &more, long &upTo)
  {
   count = 0; more = false; upTo = 0;
   long now = BybitNow();
   long cursor = (g_histFrom > g_histSkipTo) ? g_histFrom : g_histSkipTo;
   long from = LMax(cursor + 1, now - (long)JB_HIST_DAYS * 86400000);
   int windows = 0;
   string out = "[";
   while(from < now - 120000 && count < JB_HIST_BATCH && windows++ < 8)             // a year back is 53 weeks: a few a call, so J hears from this EA often
     {
      long to = LMin(now, from + (long)7 * 86400000 - 1);
      string page = "";
      long rows[]; ArrayResize(rows, 0);
      string recs[]; ArrayResize(recs, 0);
      for(int p = 0; p < 5; p++)
        {
         int res; long rc; string msg;
         string q = "category=linear&endTime=" + IntegerToString(to) + "&limit=100&startTime=" + IntegerToString(from) + (page != "" ? "&cursor=" + page : "");
         if(!Bybit("GET", "/v5/position/closed-pnl", q, "", true, res, rc, msg)) { more = true; return count > 0 ? out + "]" : "[]"; }
         int list = JGet(res, "list");
         for(int c = (list < 0 ? -1 : jFirst[list]); c >= 0; c = jNext[c])
           {
            string sym = JS(c, "symbol");
            double entry = JD(c, "avgEntryPrice"), exitp = JD(c, "avgExitPrice"), qty = JD(c, "closedSize");
            long upd = JL(c, "updatedTime");
            if(entry <= 0 || exitp <= 0 || qty <= 0 || upd <= 0) continue;
            // which way the trade went: from the result before fees; Bybit's "side" is the closing order's side
            double gross = JD(c, "closedPnl") + JD(c, "openFee") + JD(c, "closeFee");
            bool isLong = (MathAbs(exitp - entry) > 0 && MathAbs(gross) > 0) ? ((exitp - entry) * gross > 0) : (JS(c, "side") == "Sell");
            int i = Ins(sym);
            int dg = i >= 0 ? StepDigits(g_insTick[i]) : 4;
            long deal = JbHash(JS(c, "orderId") + ":" + IntegerToString(upd));
            string r = JS(c, "execType") == "BustTrade" ? "stopout" : "";
            JbPushL(rows, upd);
            JbPush(recs, "{\"d\":" + IntegerToString(deal) + ",\"pos\":" + IntegerToString(deal) + ",\"s\":" + JbStr(sym) + ",\"sd\":\"" + (isLong ? "buy" : "sell") + "\""
                   + ",\"v\":" + JbNum(qty, 8) + ",\"o\":" + JbNum(entry, dg) + ",\"c\":" + JbNum(exitp, dg) + ",\"ot\":0,\"ct\":" + IntegerToString(upd / 1000)
                   + ",\"cm\":" + IntegerToString(upd) + ",\"sl\":0,\"tp\":0,\"r\":" + JbStr(r) + ",\"m\":0,\"cmt\":\"\",\"dg\":" + IntegerToString(dg) + "}");
           }
         page = JS(res, "nextPageCursor");
         if(page == "") break;
        }
      // oldest first
      int n = ArraySize(rows);
      for(int a = 0; a < n; a++) for(int b = a + 1; b < n; b++)
         if(rows[b] < rows[a]) { long tr = rows[a]; rows[a] = rows[b]; rows[b] = tr; string ts = recs[a]; recs[a] = recs[b]; recs[b] = ts; }
      for(int a = 0; a < n; a++)
        {
         if(count >= JB_HIST_BATCH) { more = true; break; }
         if(count++ > 0) out += ",";
         out += recs[a]; upTo = rows[a];
        }
      if(count >= JB_HIST_BATCH) { more = true; break; }
      upTo = LMax(upTo, LMin(to, now - 120000));           // an empty week is done with too, but not the last two minutes: Bybit may not list a just-closed trade yet
      from = to + 1;
     }
   if(from < now - 120000) more = true;
   return out + "]";
  }

// closed results of today (UTC), for the daily loss limit
bool TodayResult(double &sum)
  {
   if(GetTickCount64() < g_nextToday) { sum = g_today; return g_todayOk; }
   g_nextToday = GetTickCount64() + 20000;
   long now = BybitNow();
   long start = now - (now % 86400000);
   g_today = 0; g_todayOk = false;
   string page = "";
   for(int p = 0; p < 5; p++)
     {
      int res; long rc; string msg;
      if(!Bybit("GET", "/v5/position/closed-pnl", "category=linear&limit=100&startTime=" + IntegerToString(start) + (page != "" ? "&cursor=" + page : ""), "", true, res, rc, msg)) { sum = 0; return false; }
      int list = JGet(res, "list");
      for(int c = (list < 0 ? -1 : jFirst[list]); c >= 0; c = jNext[c]) g_today += JD(c, "closedPnl");
      page = JS(res, "nextPageCursor");
      if(page == "") break;
     }
   g_todayOk = true; sum = g_today;
   return true;
  }

//+------------------------------------------------------------------+
//| commands                                                         |
//+------------------------------------------------------------------+
void JbResult(string id, bool ok, long rc, string msg, long ticket, double price, double vol)
  {
   JbPush(g_res, "{\"id\":" + JbStr(id) + ",\"ok\":" + JbBool(ok) + ",\"rc\":" + IntegerToString(rc) + ",\"msg\":" + JbStr(msg)
        + ",\"ticket\":" + IntegerToString(ticket) + ",\"price\":" + JbNum(price, 8) + ",\"vol\":" + JbNum(vol, 8) + "}");
   Print("J Bybit: command ", StringSubstr(id, 0, 8), ok ? " done: " : " refused: ", msg);
  }

string Px(int i, double v) { return DoubleToString(v, StepDigits(g_insTick[i])); }
string Qty(int i, double v) { return DoubleToString(v, StepDigits(g_insStep[i])); }
string BybitWhy(long rc, string msg) { return "Bybit: " + msg + (rc > 0 ? " (" + IntegerToString(rc) + ")" : ""); }

// the fill of an order just placed: average price and filled size
void FillOf(string sym, string orderId, double &price, double &qty)
  {
   price = 0; qty = 0;
   for(int k = 0; k < 4; k++)
     {
      Sleep(250);
      int res; long rc; string msg;
      if(!Bybit("GET", "/v5/order/realtime", "category=linear&orderId=" + orderId + "&symbol=" + sym, "", true, res, rc, msg)) continue;
      int o = JAt(JGet(res, "list"), 0);
      if(o < 0) continue;
      price = JD(o, "avgPrice"); qty = JD(o, "cumExecQty");
      if(qty > 0 && JS(o, "orderStatus") == "Filled") return;
     }
  }

int PosIndex(string sym) { for(int i = 0; i < ArraySize(g_posSym); i++) if(g_posSym[i] == sym) return i; return -1; }
int OrdIndex(long ticket) { for(int i = 0; i < ArraySize(g_ordTicket); i++) if(g_ordTicket[i] == ticket) return i; return -1; }

void RunCommand(string &f[], ulong elapsedMs)
  {
   if(ArraySize(f) < 12) { if(ArraySize(f) >= 2) JbResult(f[1], false, 0, "The command could not be read. Nothing was sent to Bybit.", 0, 0, 0); return; }
   string id = f[1], kind = f[2], sym = f[3], side = f[4], type = f[5];
   double vol = StringToDouble(f[6]), price = StringToDouble(f[7]), sl = StringToDouble(f[8]), tp = StringToDouble(f[9]);
   long   ticket = StringToInteger(f[10]);
   long   ttl = StringToInteger(f[11]);

   if(JbFind(g_doneIds, id) >= 0) return;                              // never twice
   JbPush(g_doneIds, id);
   if(ArraySize(g_doneIds) > 400) JbDropFirst(g_doneIds, 100);

   if((long)elapsedMs > ttl) { JbResult(id, false, 0, "Arrived too late. Nothing was sent to Bybit.", 0, 0, 0); return; }
   if(!g_keyOk || !g_canTrade) { JbResult(id, false, 0, "Bybit key: " + g_keyWhy + ". Nothing was sent.", 0, 0, 0); return; }
   int i = Ins(sym);
   if(i < 0) { JbResult(id, false, 0, "Bybit does not list " + sym + ".", 0, 0, 0); return; }
   int res; long rc; string msg;

   if(kind == "market" || kind == "pending")
     {
      if(!g_trading)                      { JbResult(id, false, 0, "Trading from J is switched off.", 0, 0, 0); return; }
      if(side != "buy" && side != "sell") { JbResult(id, false, 0, "Unknown side.", 0, 0, 0); return; }
      double q = FloorTo(vol, g_insStep[i]);
      if(q <= 0 || q < g_insMin[i] - 1e-12) { JbResult(id, false, 0, "Below Bybit's smallest size for " + sym + ".", 0, 0, 0); return; }
      double ref = price;
      if(kind == "market")
        {
         if(!Bybit("GET", "/v5/market/tickers", "category=linear&symbol=" + sym, "", false, res, rc, msg)) { JbResult(id, false, rc, BybitWhy(rc, msg), 0, 0, 0); return; }
         ref = side == "buy" ? JD(JAt(JGet(res, "list"), 0), "ask1Price") : JD(JAt(JGet(res, "list"), 0), "bid1Price");
        }
      if(ref <= 0)                                { JbResult(id, false, 0, "No price for " + sym + ".", 0, 0, 0); return; }
      if(q * ref > g_maxValue + 1e-9)             { JbResult(id, false, 0, "Above the order value limit set in J.", 0, 0, 0); return; }
      if(ArraySize(g_posSym) + ArraySize(g_ordId) >= g_maxPos && PosIndex(sym) < 0) { JbResult(id, false, 0, "At the limit of open trades set in J.", 0, 0, 0); return; }
      int pi = PosIndex(sym);
      if(pi >= 0 && g_posSide[pi] == side && (g_posSize[pi] + q) * ref > g_maxValue * g_maxPos + 1e-9) { JbResult(id, false, 0, "This would take the position above the limits set in J.", 0, 0, 0); return; }
      if(g_dailyLoss > 0)
        {
         double today;
         if(!TodayResult(today))      { JbResult(id, false, 0, "Today's closed results could not be read from Bybit, so the daily loss limit cannot be checked. Nothing was sent.", 0, 0, 0); return; }
         if(-today >= g_dailyLoss)    { JbResult(id, false, 0, "The daily loss limit set in J is reached. No new trades until tomorrow (UTC).", 0, 0, 0); return; }
        }
      string body = "{\"category\":\"linear\",\"symbol\":" + JbStr(sym) + ",\"side\":\"" + (side == "buy" ? "Buy" : "Sell") + "\",\"qty\":\"" + Qty(i, q) + "\",\"positionIdx\":0,\"orderLinkId\":" + JbStr(id);
      if(kind == "market") body += ",\"orderType\":\"Market\"";
      else if(type == "limit") body += ",\"orderType\":\"Limit\",\"price\":\"" + Px(i, price) + "\",\"timeInForce\":\"GTC\"";
      else body += ",\"orderType\":\"Market\",\"triggerPrice\":\"" + Px(i, price) + "\",\"triggerDirection\":" + (side == "buy" ? "1" : "2") + ",\"triggerBy\":\"LastPrice\"";
      if(sl > 0 || tp > 0) body += ",\"tpslMode\":\"Full\"";
      if(sl > 0) body += ",\"stopLoss\":\"" + Px(i, sl) + "\"";
      if(tp > 0) body += ",\"takeProfit\":\"" + Px(i, tp) + "\"";
      body += "}";
      if(!Bybit("POST", "/v5/order/create", "", body, true, res, rc, msg)) { JbResult(id, false, rc, BybitWhy(rc, msg), 0, 0, 0); return; }
      string oid = JS(res, "orderId");
      if(kind == "pending") { JbResult(id, true, 0, "Order placed", JbHash(oid), price, q); return; }
      double fp, fq; FillOf(sym, oid, fp, fq);
      JbResult(id, true, 0, fq > 0 ? "Filled" : "Sent to Bybit; the fill shows with the position", PosTicket(sym), fp, fq);
      return;
     }

   if(kind == "modify")
     {
      int oi = OrdIndex(ticket);
      string body;
      if(oi >= 0)
        {
         body = "{\"category\":\"linear\",\"symbol\":" + JbStr(sym) + ",\"orderId\":" + JbStr(g_ordId[oi]);
         if(price > 0) body += g_ordStop[oi] ? ",\"triggerPrice\":\"" + Px(i, price) + "\"" : ",\"price\":\"" + Px(i, price) + "\"";
         body += ",\"stopLoss\":\"" + (sl > 0 ? Px(i, sl) : "0") + "\",\"takeProfit\":\"" + (tp > 0 ? Px(i, tp) : "0") + "\"}";
         if(!Bybit("POST", "/v5/order/amend", "", body, true, res, rc, msg)) { JbResult(id, false, rc, BybitWhy(rc, msg), 0, 0, 0); return; }
         JbResult(id, true, 0, "Order changed", ticket, 0, 0);
         return;
        }
      body = "{\"category\":\"linear\",\"symbol\":" + JbStr(sym) + ",\"tpslMode\":\"Full\",\"positionIdx\":0,\"stopLoss\":\"" + (sl > 0 ? Px(i, sl) : "0")
             + "\",\"takeProfit\":\"" + (tp > 0 ? Px(i, tp) : "0") + "\"}";
      if(!Bybit("POST", "/v5/position/trading-stop", "", body, true, res, rc, msg) && rc != 34040)   // 34040: nothing to change
        { JbResult(id, false, rc, BybitWhy(rc, msg), 0, 0, 0); return; }
      JbResult(id, true, 0, "Stop and target set", ticket, 0, 0);
      return;
     }

   if(kind == "close")
     {
      int pi = PosIndex(sym);
      if(pi < 0) { JbResult(id, false, 0, "That position is no longer open.", 0, 0, 0); return; }
      double q = vol > 0 ? FloorTo(MathMin(vol, g_posSize[pi]), g_insStep[i]) : g_posSize[pi];
      if(q <= 0) { JbResult(id, false, 0, "Below Bybit's smallest size for " + sym + ".", 0, 0, 0); return; }
      string body = "{\"category\":\"linear\",\"symbol\":" + JbStr(sym) + ",\"side\":\"" + (g_posSide[pi] == "buy" ? "Sell" : "Buy") + "\",\"orderType\":\"Market\",\"qty\":\""
                    + Qty(i, q) + "\",\"reduceOnly\":true,\"positionIdx\":0,\"orderLinkId\":" + JbStr(id) + "}";
      if(!Bybit("POST", "/v5/order/create", "", body, true, res, rc, msg)) { JbResult(id, false, rc, BybitWhy(rc, msg), 0, 0, 0); return; }
      double fp, fq; FillOf(sym, JS(res, "orderId"), fp, fq);
      g_histDirty = true;
      JbResult(id, true, 0, "Closed", PosTicket(sym), fp, fq);
      return;
     }

   if(kind == "cancel")
     {
      int oi = OrdIndex(ticket);
      if(oi < 0) { JbResult(id, false, 0, "That order is no longer waiting.", 0, 0, 0); return; }
      if(!Bybit("POST", "/v5/order/cancel", "", "{\"category\":\"linear\",\"symbol\":" + JbStr(sym) + ",\"orderId\":" + JbStr(g_ordId[oi]) + "}", true, res, rc, msg))
        { JbResult(id, false, rc, BybitWhy(rc, msg), 0, 0, 0); return; }
      JbResult(id, true, 0, "Order cancelled", ticket, 0, 0);
      return;
     }

   if(kind == "leverage")
     {
      if(vol < 1 || (g_insLev[i] > 0 && vol > g_insLev[i])) { JbResult(id, false, 0, sym + " takes leverage from 1 to " + DoubleToString(g_insLev[i], 2) + ".", 0, 0, 0); return; }
      string lv = DoubleToString(vol, 2);
      if(!Bybit("POST", "/v5/position/set-leverage", "", "{\"category\":\"linear\",\"symbol\":" + JbStr(sym) + ",\"buyLeverage\":\"" + lv + "\",\"sellLeverage\":\"" + lv + "\"}", true, res, rc, msg)
         && rc != 110043)                                                                              // 110043: already that leverage
        { JbResult(id, false, rc, BybitWhy(rc, msg), 0, 0, 0); return; }
      JbResult(id, true, 0, "Leverage " + lv + "x", 0, 0, 0);
      return;
     }

   JbResult(id, false, 0, "Unknown command.", 0, 0, 0);
  }

//+------------------------------------------------------------------+
//| one call to J: report, then do what it answers                   |
//+------------------------------------------------------------------+
bool ApplyCfg(string &f[])
  {
   if(ArraySize(f) < 7) return false;
   g_watching = (StringToInteger(f[1]) != 0);
   g_pollMs = (int)LMax(1000, LMin(30000, StringToInteger(f[2])));   // Bybit is asked several things a call: not faster than once a second
   g_trading = (StringToInteger(f[3]) != 0);
   g_maxPos = (int)StringToInteger(f[5]);
   g_dailyLoss = StringToDouble(f[6]);
   g_quotesAlways = (ArraySize(f) >= 15 && StringToInteger(f[14]) != 0);
   return true;
  }

void Sync()
  {
   ulong started = GetTickCount64();
   if(started >= g_nextTime) { if(SyncClock()) g_nextTime = started + 600000; else g_nextTime = started + 10000; }
   if(started >= g_nextKeyCheck) { CheckKey(); g_nextKeyCheck = started + (g_keyOk ? 300000 : 30000); if(g_keyOk && g_uid != "" && ArraySize(g_sinceKey) == 0) LoadSince(); }
   if(started >= g_nextIns || ArraySize(g_insSym) == 0) { LoadInstruments(); g_nextIns = started + 3600000; }
   if(started >= g_nextWallet && g_keyOk) { RefreshWallet(); g_nextWallet = started + 5000; }

   int nRes = ArraySize(g_res), nEv = ArraySize(g_ev);
   string sig = "";
   for(int i = 0; i < ArraySize(g_watch); i++) sig += g_watch[i] + ",";
   bool sendMw = (started >= g_nextMw) && ArraySize(g_insSym) > 0;
   bool sendSpecs = (sig != g_watchSig) || sendMw;

   string p = "{\"v\":" + JbStr(JB_VERSION) + ",\"acct\":" + AccountJson();
   if(g_keyOk)
     {
      string pos, ord;
      if(PositionsJson(pos)) p += ",\"pos\":" + pos;                  // left out when Bybit did not answer: J keeps what it had
      if(OrdersJson(ord))    p += ",\"ord\":" + ord;
     }
   if(g_watching || g_quotesAlways) { string q = QuotesJson(); if(q != "") p += ",\"q\":" + q; }
   if(sendSpecs && ArraySize(g_watch) > 0) p += ",\"sym\":" + SpecsJson();
   if(sendMw) { string folders; p += ",\"mw\":" + MarketWatchJson(folders); p += ",\"mwp\":" + folders; }
   if(ArraySize(g_focusSym) > 0 || ArraySize(g_reqSym) > 0) { string b = AllBarsJson(); if(b != "") p += ",\"bars\":" + b; }
   bool histMore = false; long histUpTo = 0;
   if(g_keyOk && g_histFrom >= 0 && g_histDirty && started >= g_nextHist)
     {
      int nHist = 0;
      string h = HistoryJson(nHist, histMore, histUpTo);
      if(nHist > 0) p += ",\"hist\":" + h;
      g_histDirty = histMore;
      g_nextHist = started + (histMore ? 0 : 60000);                  // a closed trade shows within a minute, or at once after a close from J
     }
   if(started >= g_nextHist && !g_histDirty) { g_histDirty = true; }
   if(nRes > 0) { p += ",\"res\":["; for(int i = 0; i < nRes; i++) { if(i > 0) p += ","; p += g_res[i]; } p += "]"; }
   if(nEv > 0)  { p += ",\"ev\":[";  for(int i = 0; i < nEv; i++)  { if(i > 0) p += ","; p += g_ev[i]; }  p += "]"; }
   p += "}";
   string body = "{\"p_key\":" + JbStr(g_key) + ",\"p\":" + p + "}";

   char data[]; char result[]; string resultHeaders;
   int len = StringToCharArray(body, data, 0, WHOLE_ARRAY, CP_UTF8);
   if(len > 0) ArrayResize(data, len - 1);
   string headers = "Content-Type: application/json\r\napikey: " + g_anon + "\r\nAuthorization: Bearer " + g_anon + "\r\n";
   ResetLastError();
   ulong t0 = GetTickCount64();
   int code = WebRequest("POST", g_url, headers, 20000, data, result, resultHeaders);
   int err = GetLastError();

   if(code != 200)
     {
      g_fail++; g_histDirty = true; g_nextHist = 0;
      if(code == -1 && err == 4014) g_status = "WebRequest is not allowed for the J address";
      else g_status = "no connection to J (code " + IntegerToString(code) + ", error " + IntegerToString(err) + ")";
      if(g_fail % 20 == 1) Print("J Bybit: ", g_status);
      g_nextSync = GetTickCount64() + (ulong)LMin(15000, 1000 * (long)g_fail);
      return;
     }
   string text = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   int tl = StringLen(text);
   if(tl >= 2 && StringGetCharacter(text, 0) == '"') text = StringSubstr(text, 1, tl - 2);
   if(StringFind(text, "err|") == 0)
     {
      g_trading = false;
      g_status = (text == "err|key") ? "connection code not recognised: make a new one in J" : "terminal access is switched off for this account in J";
      if(g_fail++ % 20 == 0) Print("J Bybit: ", g_status);
      g_nextSync = GetTickCount64() + 30000;
      return;
     }
   if(StringFind(text, "cfg|") != 0) { g_fail++; g_status = "unexpected answer from J"; g_nextSync = GetTickCount64() + 5000; return; }

   JbDropFirst(g_res, nRes);
   JbDropFirst(g_ev, nEv);
   if(sendSpecs) g_watchSig = sig;
   if(sendMw)    g_nextMw = GetTickCount64() + 300000;
   if(histUpTo > g_histSkipTo) g_histSkipTo = histUpTo;
   g_fail = 0; g_lastOk = GetTickCount64();
   g_status = g_keyOk ? "linked" : "linked to J; Bybit key: " + g_keyWhy;

   string recs[];
   int n = StringSplit(text, ';', recs);
   ArrayResize(g_focusSym, 0); ArrayResize(g_focusTf, 0);
   ArrayResize(g_reqSym, 0); ArrayResize(g_reqTf, 0); ArrayResize(g_reqCount, 0);
   bool gotWatch = false, cfgOk = false, gotValue = false;
   string cmds[];
   for(int i = 0; i < n; i++)
     {
      string f[];
      int nf = StringSplit(recs[i], '|', f);
      if(nf < 1) continue;
      if(f[0] == "cfg") cfgOk = ApplyCfg(f);
      else if(f[0] == "v" && nf >= 2) { g_maxValue = StringToDouble(f[1]); gotValue = g_maxValue > 0; }
      else if(f[0] == "w" && nf >= 2)
        {
         gotWatch = true;
         string ws[];
         int nw = StringSplit(f[1], ',', ws);
         ArrayResize(g_watch, 0);
         for(int j = 0; j < nw && j < 200; j++) if(ws[j] != "" && Ins(ws[j]) >= 0) JbPush(g_watch, ws[j]);
        }
      else if(f[0] == "f" && nf >= 3) { JbPush(g_focusSym, f[1]); JbPush(g_focusTf, f[2]); }
      else if(f[0] == "b" && nf >= 4) { JbPush(g_reqSym, f[1]); JbPush(g_reqTf, f[2]); JbPushI(g_reqCount, (int)StringToInteger(f[3])); }
      else if(f[0] == "c")            JbPush(cmds, recs[i]);
      else if(f[0] == "h" && nf >= 2)
        {
         long hf = StringToInteger(f[1]);
         if(hf < g_histFrom) { g_histDirty = true; g_histSkipTo = 0; }
         g_histFrom = hf;
        }
     }
   if(!gotWatch) ArrayResize(g_watch, 0);
   if(!cfgOk || !gotValue) g_trading = false;                         // never trade without this answer's limits

   for(int i = 0; i < ArraySize(cmds); i++)
     {
      string f[];
      StringSplit(cmds[i], '|', f);
      if(!cfgOk || !gotValue) { if(ArraySize(f) >= 2) JbResult(f[1], false, 0, "Settings from J could not be read. Nothing was sent to Bybit.", 0, 0, 0); continue; }
      RunCommand(f, GetTickCount64() - t0);
     }

   if(ArraySize(g_res) > 0)         g_nextSync = GetTickCount64();
   else if(ArraySize(g_reqSym) > 0) g_nextSync = GetTickCount64() + 200;
   else if(histMore)                g_nextSync = GetTickCount64() + 400;
   else                             g_nextSync = started + (ulong)g_pollMs;
  }

void ShowStatus()
  {
   string age = g_lastOk == 0 ? "never" : IntegerToString((long)((GetTickCount64() - g_lastOk) / 1000)) + " s ago";
   Comment("J Bybit ", JB_VERSION, " (", g_api, ")\n",
           "Link to J: ", g_status, " (last answer ", age, ")\n",
           "Bybit key: ", g_keyWhy, "\n",
           "New trades from J: ", g_trading ? "ON" : "OFF", "   max ", DoubleToString(g_maxValue, 0), " USDT an order, ", IntegerToString(g_maxPos), " open trades");
  }

//+------------------------------------------------------------------+
//| events                                                           |
//+------------------------------------------------------------------+
int OnInit()
  {
   if(MQLInfoInteger(MQL_TESTER) || MQLInfoInteger(MQL_OPTIMIZATION)) { Print("J Bybit does nothing in the Strategy Tester."); return INIT_SUCCEEDED; }
   // the signing must be right before anything is sent: RFC 4231-style check against a published HMAC-SHA256 value
   if(HmacSha256Hex("key", "The quick brown fox jumps over the lazy dog") != "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8")
     {
      Alert("J Bybit: the HMAC-SHA256 check failed in this MT5 build. Nothing will be sent to Bybit. Please report this.");
      return INIT_FAILED;
     }
   string parts[];
   string link = InpLink;
   StringTrimLeft(link); StringTrimRight(link);
   int nParts = StringSplit(link, '|', parts);
   if(nParts != 3 || StringFind(parts[0], "https://") != 0 || StringLen(parts[1]) < 20 || StringLen(parts[2]) < 20)
     {
      Alert("J Bybit: paste the connection code from J (Terminal, switch to Bybit, Make connection code) into the EA's first input.");
      return INIT_PARAMETERS_INCORRECT;
     }
   string key = InpKey, secret = InpSecret;
   StringTrimLeft(key); StringTrimRight(key); StringTrimLeft(secret); StringTrimRight(secret);
   if(StringLen(key) < 10 || StringLen(secret) < 10 || key != InpKey || secret != InpSecret)
     {
      Alert("J Bybit: enter the Bybit API key and secret, without spaces.");
      return INIT_PARAMETERS_INCORRECT;
     }
   g_url = parts[0] + "/rest/v1/rpc/terminal_sync"; g_anon = parts[1]; g_key = parts[2];
   g_api = InpServer == BYBIT_DEMO ? "https://api-demo.bybit.com" : InpServer == BYBIT_TESTNET ? "https://api-testnet.bybit.com" : "https://api.bybit.com";
   g_srvBase = (long)TimeGMT() * 1000; g_tickBase = GetTickCount64();
   g_histFrom = -1; g_histSkipTo = 0; g_histDirty = true;
   g_ready = true;
   EventSetMillisecondTimer(250);
   Print("J Bybit ", JB_VERSION, " started. Allow WebRequest for: ", parts[0], " and ", g_api);
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason) { EventKillTimer(); Comment(""); }

void OnTimer()
  {
   if(!g_ready) return;
   static ulong nextShow = 0;
   ulong now = GetTickCount64();
   if(now >= nextShow) { nextShow = now + 1000; ShowStatus(); }
   if(now >= g_nextSync) Sync();
  }
//+------------------------------------------------------------------+
