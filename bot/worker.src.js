// Telegram Post Maker: control bot (Cloudflare Worker, free plan).
// bot/worker.js khud banti hai: node bot/build.mjs  (post ka format index.html se aata hai, yahan haath se mat badlo)
//
// Worker ki Settings mein chahiye:
//   Secret  CONTROL_TOKEN  naye control bot ka token (@BotFather)
//   Secret  CHANNEL_TOKEN  channel par post karne wale bot ka token (wahi jo app mein hai)
//   Secret  OWNER_ID       aapki apni Telegram user ID (sirf isi ki baat bot manega)
//   Binding DB             D1 database
//   Cron Trigger           * * * * *   (schedule wali post isi se jaati hai)
//
//   GET /setup → bot ko is Worker se jodta hai (deploy ke baad ek baar kholo)
//   POST /tg   → Telegram ke message       POST /sync → app ki calls       POST /schedule → tay waqt ki post
//   POST /spot → index ka live bhav (app ka auto ATM)

const APP_ORIGIN = "https://post.stockmarketguruji.co.in";
const DEFAULT_CHATS = ["@stockmarket2028", "@punjabi2028"];   // app judne se pehle ke liye
const DRAFT_MS = 30 * 60 * 1000, KEEP_MS = 7.9 * 864e5;

/*SHARED*/

// Saajha code getW() / loadLog() / holidaySet() maangta hai. use() ke turant baad bina await ke build karo.
let CFG = {}, LOG = [];
const getW = () => ({ ...DEF_W, ...(CFG.W || {}) });
const loadLog = () => LOG;
const holidaySet = () => new Set(CFG.hol || []);
const use = (cfg, log) => { CFG = cfg || {}; LOG = log || []; };
const chatsOf = cfg => (cfg.chats && cfg.chats.length ? cfg.chats : DEFAULT_CHATS);

// ================= Database (D1) =================
let tables = null;
const init = env => tables || (tables = env.DB.batch([
  env.DB.prepare("CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, at INTEGER, rev INTEGER, del INTEGER DEFAULT 0, v TEXT)"),
  env.DB.prepare("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, at INTEGER, v TEXT)"),
  env.DB.prepare("CREATE TABLE IF NOT EXISTS sched (id TEXT PRIMARY KEY, at INTEGER, st INTEGER DEFAULT 0, chats TEXT, text TEXT)"),
]).catch(e => { tables = null; throw e; }));
const once = async (env, k, v = "") => (await env.DB.prepare("INSERT OR IGNORE INTO kv (k, at, v) VALUES (?, ?, ?)").bind(k, Date.now(), v).run()).meta.changes === 1;
const take = async (env, k) => env.DB.prepare("DELETE FROM kv WHERE k = ? RETURNING at, v").bind(k).first();
async function getCfg(env) { const r = await env.DB.prepare("SELECT v FROM kv WHERE k = 'cfg'").first(); return r ? JSON.parse(r.v) : {}; }
async function getLog(env) {
  const { results } = await env.DB.prepare("SELECT v FROM calls WHERE del = 0 AND at > ? ORDER BY at DESC LIMIT 100").bind(Date.now() - KEEP_MS).all();
  return results.map(x => JSON.parse(x.v));
}
// fn(purana ya null) → naya. Beech mein kisi aur ne badla ho toh dobara padh kar likho.
async function putCall(env, id, fn) {
  for (let i = 0; i < 6; i++) {
    const row = await env.DB.prepare("SELECT rev, del, v FROM calls WHERE id = ?").bind(id).first();
    if (row && row.del) return null;
    const next = fn(row ? JSON.parse(row.v) : null), v = JSON.stringify(next);
    if (row && row.v === v) return next;
    const q = row ? env.DB.prepare("UPDATE calls SET v = ?, rev = rev + 1 WHERE id = ? AND rev = ? AND del = 0").bind(v, id, row.rev)
                  : env.DB.prepare("INSERT OR IGNORE INTO calls (id, at, rev, v) VALUES (?, ?, 1, ?)").bind(id, next.at, v);
    if ((await q.run()).meta.changes === 1) return next;
  }
  throw new Error("call save nahi hui, dobara koshish karein");
}

// ================= Telegram =================
async function tg(token, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
}
const say = (env, text, keys) => tg(env.CONTROL_TOKEN, "sendMessage", { chat_id: env.OWNER_ID, text, link_preview_options: { is_disabled: true },
  ...(keys ? { reply_markup: { inline_keyboard: keys } } : {}) });
async function broadcast(env, cfg, text, { replyTo, pin, chats } = {}) {
  const res = { done: [], failed: [], msgs: {} };
  use(cfg);
  if (BRAND_RX.test([text, ...(chats || chatsOf(cfg)).map(ch => withFooter("", ch))].join("\n"))) { res.failed.push(NAME_ERR); return res; }
  for (const ch of chats || chatsOf(cfg)) {
    try {
      use(cfg);
      const body = { chat_id: ch, ...payload(withFooter(text, ch)) };
      if (replyTo && replyTo[ch]) body.reply_parameters = { message_id: replyTo[ch], allow_sending_without_reply: true };
      const r = await tg(env.CHANNEL_TOKEN, "sendMessage", body);
      if (!r.ok) { res.failed.push(`${ch}: ${friendlyError(r.description || "Error")}`); continue; }
      res.done.push(ch); res.msgs[ch] = r.result.message_id;
      if (pin) await tg(env.CHANNEL_TOKEN, "pinChatMessage", { chat_id: ch, message_id: r.result.message_id, disable_notification: true }).catch(() => { });
    } catch { res.failed.push(`${ch}: Telegram se connect nahi hua`); }
  }
  return res;
}
const resText = res => [res.done.length ? `✓ ${res.done.join(", ")} par chali gayi` : null, ...res.failed.map(f => `❌ ${f}`)].filter(Boolean).join("\n");
async function sticker(env, cfg, chats) {
  const v = cfg.stk; if (!v) return;
  for (const ch of chats) await (v.startsWith("s:") ? tg(env.CHANNEL_TOKEN, "sendSticker", { chat_id: ch, sticker: v.slice(2) })
    : tg(env.CHANNEL_TOKEN, "sendMessage", { chat_id: ch, text: v.slice(2) })).catch(() => { });
}

// ================= Tay waqt ki post =================
// st: 0 = baaki, 1 = bhej di (ya bhej raha), 2 = nahi gayi
const LATE_MS = 60 * 60 * 1000;
const whenText = at => new Date(at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
async function addSched(env, { id, at, chats, text }) {
  if (!/^[a-z0-9-]{4,40}$/.test(id || "")) return "id galat hai";
  if (typeof text !== "string" || !text.trim() || text.length > 3800) return "Post khaali ya bahut lambi hai (3800 akshar tak).";
  if (BRAND_RX.test(text)) return NAME_ERR;
  if (!Array.isArray(chats) || !chats.length || chats.length > 20 || !chats.every(c => typeof c === "string" && c.length < 100)) return "Channel chuno.";
  if (!Number.isFinite(at) || at < Date.now() || at > Date.now() + 90 * 864e5) return "Time aage ka hona chahiye (90 din tak).";
  await env.DB.prepare("INSERT OR IGNORE INTO sched (id, at, st, chats, text) VALUES (?, ?, 0, ?, ?)").bind(id, at, JSON.stringify(chats), text.trim()).run();
  return null;
}
async function listSched(env) {
  const { results } = await env.DB.prepare("SELECT id, at, st, chats, text FROM sched WHERE st = 0 OR at > ? ORDER BY st > 0, at LIMIT 50").bind(Date.now() - 2 * 864e5).all();
  return results.map(r => ({ ...r, chats: JSON.parse(r.chats) }));
}
const delSched = async (env, id) => (await env.DB.prepare("DELETE FROM sched WHERE id = ? AND st = 0").bind(String(id)).run()).meta.changes === 1;
const lastTick = async env => (await env.DB.prepare("SELECT at FROM kv WHERE k = 'tick'").first())?.at || 0;
async function runSched(env) {
  await init(env);
  await env.DB.prepare("INSERT INTO kv (k, at, v) VALUES ('tick', ?, '') ON CONFLICT(k) DO UPDATE SET at = excluded.at").bind(Date.now()).run();
  const { results } = await env.DB.prepare("SELECT id, at, chats, text FROM sched WHERE st = 0 AND at <= ? ORDER BY at LIMIT 10").bind(Date.now()).all();
  for (const r of results) {
    // Pehle apne naam karo, tab bhejo: do run ek saath hon toh bhi ek hi post
    if ((await env.DB.prepare("UPDATE sched SET st = 1 WHERE id = ? AND st = 0").bind(r.id).run()).meta.changes !== 1) continue;
    const bad = () => env.DB.prepare("UPDATE sched SET st = 2 WHERE id = ?").bind(r.id).run(), head = r.text.split("\n").find(l => l.trim());
    if (Date.now() - r.at > LATE_MS) { await bad(); await say(env, `⚠️ Schedule wali post nahi bheji, ek ghante se zyada der ho gayi thi:\n${whenText(r.at)}\n${head}`); continue; }
    const res = await broadcast(env, await getCfg(env), r.text, { chats: JSON.parse(r.chats) });
    if (!res.done.length) await bad();
    await say(env, `⏰ Schedule wali post: ${head}\n${resText(res)}`).catch(() => { });
  }
  if (results.length) await env.DB.prepare("DELETE FROM sched WHERE st > 0 AND at < ?").bind(Date.now() - 30 * 864e5).run();
}
// "9:15", "kal 9:15", "28/12 3:30 pm" → ms. am/pm na ho toh 24 ghante wala time.
function parseWhen(t) {
  const m = t.match(/^(?:(aaj|kal|\d{1,2}[\/-]\d{1,2})\s+)?(\d{1,2})[:.](\d{2})\s*(am|pm)?$/); if (!m) return null;
  let h = +m[2]; if (m[4]) { if (h < 1 || h > 12) return null; h = h % 12 + (m[4] === "pm" ? 12 : 0); }
  if (h > 23 || +m[3] > 59) return null;
  const p = n => String(n).padStart(2, "0"), today = todayIST();
  let day = m[1] === "kal" ? todayIST(new Date(Date.now() + 864e5)) : today;
  if (m[1] && /\d/.test(m[1])) { const [d, mo] = m[1].split(/[\/-]/).map(Number), y = +today.slice(0, 4); day = `${y}-${p(mo)}-${p(d)}`; if (day < today) day = `${y + 1}-${p(mo)}-${p(d)}`; }
  const at = Date.parse(`${day}T${p(h)}:${m[3]}:00+05:30`);
  return Number.isFinite(at) && todayIST(new Date(at)) === day ? at : null;
}
const tickWarn = async env => Date.now() - await lastTick(env) > 10 * 60000 ? "\n\n⚠️ Cloudflare mein Cron Trigger (* * * * *) nahi chal raha, uske bina post nahi jayegi." : "";

// ================= Message samajhna =================
const NAMES = { t1: "T1", t2: "T2", t3: "T3", sl: "SL hit", slcost: "SL at cost", movesl: "SL on cost", noentry: "No entry again", wait: "Wait", go: "Ab lo", cancel: "Cancel", exit: "Exit" };
// Shuru ka shabd → update ka type; baaki bacha hissa call chunne ke liye (strike / naam)
const UPD = [
  [/^\/?t\s*-?\s*([123])\b(\s*(done|hit|ho gaya))?/, m => "t" + m[1]],
  [/^\/?(sl|stop\s*loss)\s*(on|ko|at|to)?\s*cost(\s*par)?\b(?!\s*hit)/, () => "movesl"],
  [/^\/?(sl\s*(on\s*|at\s*)?)?cost(\s*(hit|par))?\b/, () => "slcost"],
  [/^\/?(sl|stop\s*loss)\b(\s*hit)?/, () => "sl"],
  [/^\/?no\s*(fresh\s*)?entry(\s*again)?\b/, () => "noentry"],
  [/^\/?(ab\s*lo|go)\b/, () => "go"],
  [/^\/?wait\b/, () => "wait"], [/^\/?cancel\b/, () => "cancel"], [/^\/?exit\b/, () => "exit"],
];
function parseUpdate(t) {
  for (const [re, f] of UPD) { const m = t.match(re); if (m) return { type: f(m), rest: t.slice(m[0].length).trim() }; }
  return null;
}
// ================= Live ATM =================
// NIFTY wale index live aate hain. SENSEX 15 minute purana aata hai, isliye tab se ab tak NIFTY jitna % hila utna jod dete hain.
const YAHOO = { NIFTY: "^NSEI", SENSEX: "^BSESN", BANKNIFTY: "^NSEBANK", FINNIFTY: "NIFTY_FIN_SERVICE.NS", MIDCPNIFTY: "NIFTY_MID_SELECT.NS" };
const spotMem = {};
async function yahoo(index) {
  const m = spotMem[index]; if (m && Date.now() - m.at < 15000) return m.v;
  for (const h of ["query1", "query2"]) try {
    const r = await fetch(`https://${h}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(YAHOO[index])}?interval=1m&range=1d`, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(4000) });
    const v = r.ok && (await r.json()).chart?.result?.[0];
    if (v && v.meta.regularMarketPrice > 0) { spotMem[index] = { at: Date.now(), v }; return v; }
  } catch { }
  return null;
}
// { p: bhav, at: kab ka } ya null
async function spot(index) {
  if (!YAHOO[index]) return null;
  const [x, n] = await Promise.all([yahoo(index), index === "SENSEX" ? yahoo("NIFTY") : null]);
  if (!x) return null;
  let p = x.meta.regularMarketPrice, t = x.meta.regularMarketTime;
  if (n && n.meta.regularMarketTime > t + 60) {
    const ts = n.timestamp || [], cl = n.indicators?.quote?.[0]?.close || []; let base = n.meta.chartPreviousClose;
    ts.forEach((s, i) => { if (s <= t && cl[i]) base = cl[i]; });
    if (base > 0) { p *= n.meta.regularMarketPrice / base; t = n.meta.regularMarketTime; }
  }
  return { p: Math.round(p * 100) / 100, at: t * 1000 };
}
// Bot ki call mein delta/atm na likha ho toh live ATM se delta. Bhav na mile toh pehle jaisa 0.50.
async function liveDelta(call) {
  const s = await spot(call.index);
  if (!s || todayIST(new Date(s.at)) !== todayIST()) return "⚠️ Live ATM nahi mila, delta 0.50 maana. Doosri strike ho toh aakhir mein atm likho.";
  const step = IDX[call.index].step, atm = Math.round(s.p / step) * step, d = guessDelta(call.opt, call.strike, atm, call.entry);
  if (!d) return `⚠️ Live ATM ${atm} aur entry ${call.entry} mel nahi khate, delta 0.50 maana. Strike aur entry check karo.`;
  call.delta = d; return `📍 Live ATM ${atm}, delta ${d.toFixed(2)}`;
}

// Aakhir mein "delta 0.35" ya "atm 25700" (index ka ATM) likh sakte ho; kuch na ho toh live ATM se
function parseOption(t) {
  const dm = t.match(/\s(?:delta|d)\s*[:=]?\s*-?(\d*\.?\d+)\s*$/), am = !dm && t.match(/\satm\s*[:=]?\s*(\d+)\s*$/);
  if (dm || am) t = t.slice(0, (dm || am).index);
  const idx = /bank\s*nifty|\bbnf|\bbn\b/.test(t) ? "BANKNIFTY" : /fin\s*nifty|\bfn\b/.test(t) ? "FINNIFTY" : /midcp|midcap|mid\s*cap/.test(t) ? "MIDCPNIFTY"
    : /sensex|\bsx\b/.test(t) ? "SENSEX" : /nifty|\bnf\b/.test(t) ? "NIFTY" : null;
  const opt = /\d?\bpe\b|\dpe\b|\bput\b/.test(t) ? "PE" : /\bce\b|\dce\b|\bcall\b/.test(t) ? "CE" : null;
  const nums = (t.match(/\d+(\.\d+)?/g) || []).map(Number), strike = nums.find(n => n >= 5000), entry = nums.find(n => n < 5000);
  if (!strike || (!idx && !opt)) return null;
  const index = idx || ["NIFTY", "SENSEX", "BANKNIFTY", "MIDCPNIFTY", "FINNIFTY"].find(k => strike >= IDX[k].range[0] && strike < IDX[k].range[1]);
  const miss = [index ? null : "index", opt ? null : "CE/PE", entry ? null : "entry price"].filter(Boolean);
  if (miss.length) return { err: `Yeh nahi mila: ${miss.join(", ")}.\nAise likho: Nifty 25800 CE 120` };
  if (nums.length > 2) return { err: "Number zyada hain. Aise likho: Nifty 25800 CE 120" };
  if (strike < IDX[index].range[0] || strike >= IDX[index].range[1]) return { err: `${index} ka strike ${strike} sahi nahi lagta.` };
  const delta = dm ? readDelta(dm[1]) : am ? guessDelta(opt, strike, am[1], entry) : 0.5;
  if (!delta) return { err: dm ? "Delta 0.05 se 1 ke beech likho, jaise: Nifty 25800 CE 120 delta 0.35" : `ATM ${am[1]} aur entry ${entry} mel nahi khate, ATM check karo.` };
  return { auto: !dm && !am, call: { kind: "option", index, opt, strike: String(strike), entry, delta, cut: 2, ...(/\d\.\d/.test(t) ? { dp: 1 } : {}) } };
}
// "RELIANCE buy 2450 sl 2420 t 2480 2510 swing" ya "TCS 4200 CE buy 45 sl 35 t 55"
function parseStock(t) {
  const m = t.match(/^([a-z0-9&-]+)(?:\s+(\d+(?:\.\d+)?)\s*(ce|pe))?\s+(buy|sell)\s+(\d+(?:\.\d+)?)\s+sl\s+(\d+(?:\.\d+)?)\s+(?:t|tgt|target)s?\s+((?:\d+(?:\.\d+)?[\s,\/]*){1,3})(intraday|btst|swing|positional|expiry)?$/);
  if (!m) return null;
  const seg = m[3] ? m[3].toUpperCase() : "EQ", side = m[4].toUpperCase(), entry = +m[5], sl = +m[6];
  const targets = m[7].trim().split(/[\s,\/]+/).filter(Boolean).map(Number), up = side === "BUY", term = (m[8] || "intraday").toUpperCase();
  if (seg !== "EQ" && !up) return { err: "Stock option mein sirf buy likho." };
  const chain = [sl, entry, ...targets];
  if (!chain.every((v, i) => !i || (up ? v > chain[i - 1] : v < chain[i - 1])))
    return { err: up ? "Check karo: SL < Entry < T1 < T2 < T3 hona chahiye." : "Sell mein: SL > Entry > T1 > T2 > T3 hona chahiye." };
  const call = { kind: "stock", name: m[1].toUpperCase(), seg, side, term, strike: m[2] || "", entry, sl, targets, when: "", focus: false };
  if ([m[5], m[6], m[7]].some(x => x.includes("."))) call.dp = 1;
  if (term === "EXPIRY") call.exp = stockExpiry(todayIST());
  if (term === "POSITIONAL") call.hold = "2–4 Days";
  if (term === "SWING") { call.hold = "1–3 Weeks"; call.exp = stockExpiry(todayIST()); }
  return { call };
}

// ================= Calls =================
function canDo(r, type) {   // wahi niyam jo app ke buttons mein hain
  const d = derive(r.call), st = statusOf(r), all = d.targets.length;
  const closed = r.sl || r.cost || r.cancel || r.exit || (!st.open && !st.dayEnd) || (r.hit && r.hit === all);
  if (type === "noentry") return !r.noentry;
  if (closed) return false;
  if (type[0] === "t") return +type[1] > r.hit && +type[1] <= all;
  if (type === "sl") return d.hasSL !== false && d.hasE !== false;
  if (type === "slcost") return d.hasE !== false;
  if (type === "movesl") return d.hasE !== false && !r.moved;
  if (type === "wait") return !r.hit && !r.wait;
  if (type === "go") return !r.hit && !!r.wait;
  if (type === "cancel") return !r.hit;
  return type === "exit";
}
const isLive = r => r.day === todayIST() || (isSwing(r) && closeDay(r) >= todayIST());
const name = r => { const d = derive(r.call); return d.label + (d.E !== null ? ` (₹${d.E})` : ""); };
function keysFor(r) {
  const d = derive(r.call), b = (type, text) => canDo(r, type) ? [{ text, callback_data: `u:${type}:${r.id}` }] : [];
  return [d.targets.flatMap((v, i) => b("t" + (i + 1), `T${i + 1} ₹${px(r.call, v)}`)),
    [...b("sl", `SL ₹${d.sl === 0 ? 0 : px(r.call, d.sl)} ❌`), ...b("movesl", "SL on cost 🔄"), ...b("slcost", "Cost ⚪")],
    [...b("wait", "Wait ✋"), ...b("go", "Ab lo 🟢"), ...b("cancel", "Cancel 🚫"), ...b("exit", "Exit 🚪")],
    b("noentry", "No entry again ⛔")].filter(x => x.length);
}
const card = r => { const s = statusOf(r); return `${s.icon} ${name(r)}: ${s.text}${r.moved ? " · 🔄 SL cost par" : ""}${r.noentry ? " · ⛔ No entry again" : ""}`; };

function draftText(cfg, log, d) {   // bhejte waqt dobara banta hai, taaki time sahi rahe
  use(cfg, log);
  const W = getW();
  if (d.kind === "new" || d.kind === "reentry") return buildFromCall(d.call, d.kind, nowIST());
  if (d.kind === "update") { const r = log.find(x => x.id === d.id); return r ? buildFromCall(r.call, d.type, nowIST()) : { err: "Yeh call ab nahi mili." }; }
  if (d.kind === "raw") return d.text;   // aapki taiyaar post, jaisi hai waisi
  if (d.kind === "close") return closeText();
  return d.kind === "book" ? finish(["💰 PROFIT BOOKING", "", withDay(wl(W, "book")), "", wl(W, "edu")], W)
                           : finish(["📜 OUR CLEAR POLICY", "", wl(W, "policy"), "", wl(W, "edu")], W);
}
async function ask(env, cfg, log, d, note) {   // pehle dikhao, haan par hi bhejo
  const text = draftText(cfg, log, d);
  if (typeof text !== "string") return say(env, "⚠️ " + (text.err || "Post nahi bani."));
  const id = crypto.randomUUID().slice(0, 8);
  await once(env, "d:" + id, JSON.stringify(d));
  return say(env, `Yeh post bhejni hai?\n${note ? note + "\n" : ""}➡️ ${chatsOf(cfg).join(", ")}\n\n${text}`, [[{ text: "🚀 Bhejo", callback_data: "s:" + id }, { text: "✖️ Rehne do", callback_data: "c:" + id }],
    ...(["raw", "policy"].includes(d.kind) ? [[{ text: "⏰ Baad mein bhejo", callback_data: "l:" + id }]] : [])]);
}

async function doUpdate(env, cfg, log, id, type) {
  const r = log.find(x => x.id === id);
  if (!r) return say(env, "Yeh call ab nahi mili.");
  if (!canDo(r, type)) return say(env, `${NAMES[type]} yahan nahi lag sakta.\n${card(r)}`);
  const text = draftText(cfg, log, { kind: "update", id, type });
  if (typeof text !== "string") return say(env, "⚠️ " + text.err);
  // Do baar tap ho toh bhi ek hi post. wait/go baar baar ho sakte hain, isliye unki ginti ke saath.
  const claim = `x:${id}:${type}:${["wait", "go"].includes(type) ? r.ups.length : 0}`;
  if (!(await once(env, claim))) return;
  const res = await broadcast(env, cfg, text, { replyTo: r.msgs });
  if (!res.done.length) { await take(env, claim); return say(env, resText(res)); }
  const now = await putCall(env, id, old => { const x = old || r; applyUpdate(x, type, res.msgs); return x; });
  if (type[0] === "t") await sticker(env, cfg, res.done);
  use(cfg, log);
  if (!now) return say(env, resText(res));
  await say(env, `${NAMES[type]}: ${resText(res)}\n\n${card(now)}`, keysFor(now));
  // Intraday ke saare target aur koi aur intraday call khuli nahi: Profit booking poocho (3:30 se pehle)
  const intra = x => x.call.kind === "option" || x.call.term === "INTRADAY";
  if (type[0] !== "t" || !intra(now) || now.hit < 2 || now.hit !== derive(now.call).targets.length || istMin() >= 930) return;
  if (log.some(x => x.id !== id && x.day === todayIST() && intra(x) && statusOf(x).open)) return;
  await ask(env, cfg, log, { kind: "book" });
}

async function sendDraft(env, cfg, log, d) {
  if (d.kind === "update") return doUpdate(env, cfg, log, d.id, d.type);
  const text = draftText(cfg, log, d);
  if (typeof text !== "string") return say(env, "⚠️ " + text.err);
  const isCall = d.kind === "new" || d.kind === "reentry";
  const prev = d.kind === "reentry" ? log.find(r => r.day === todayIST() && contractKey(r.call) === contractKey(d.call)) : null;
  const res = await broadcast(env, cfg, text, { replyTo: prev && prev.msgs, pin: d.kind === "new" && getW().pin });
  if (!isCall || !res.done.length) return say(env, resText(res));
  const at = Date.now(), r = { id: at.toString(36) + "b", at, day: todayIST(), call: d.call, text, msgs: res.msgs, hit: 0, sl: false, cost: false, ups: [], u: at };
  await putCall(env, r.id, () => r);
  use(cfg, log);
  return say(env, `${resText(res)}\n\n${card(r)}`, keysFor(r));
}

const HELP = `🤖 Post Maker control

Nayi call:
Nifty 25800 CE 120 (ATM aur delta khud, live bhav se)
Nifty 26000 CE 60 delta 0.35
Nifty 26000 CE 60 atm 25800 (apna ATM dena ho toh)
RELIANCE buy 2450 sl 2420 t 2480 2510
(aakhir mein btst / swing / positional / expiry likh sakte ho)

Dobara entry:
again Nifty 25800 CE 110

Update:
T1, T2, T3 → turant channel par
SL, cost, SL on cost, exit, cancel, wait, ab lo, no entry → pehle poochega
Ek se zyada call ho toh: T1 25800

Taiyaar post (Stocks to Watch, news):
yahan paste ya forward karo → poochkar channel par

calls → aaj ki calls, buttons ke saath
close → Market close post
book → Profit booking post
policy → Our policy post
schedule → tay waqt wali posts (post bhejo, phir ⏰ Baad mein dabao)
/app → website wale app se jodne ka code`;

async function onText(env, origin, raw) {
  const t = raw.trim().toLowerCase().replace(/\s+/g, " ").replace(/^(\/\w+)@\w+/, "$1");
  if (["/start", "/help", "help"].includes(t)) return say(env, HELP);
  if (t === "/app") {
    await say(env, "App mein 🤖 Telegram se control kholo aur neeche wala code paste karo. Yeh code kisi ko na bhejein.");
    return say(env, `${origin}#${await appKey(env)}`);
  }
  const cfg = await getCfg(env), log = await getLog(env);
  use(cfg, log);
  // 3 ya zyada line = taiyaar post (Stocks to Watch, Insider Activity...), likho ya forward karo
  if (raw.split("\n").filter(l => l.trim()).length >= 3) {
    const text = raw.trim();
    if (text.length > 3800) return say(env, `⚠️ Post bahut lambi hai (${text.length} akshar). 3800 tak rakho ya do hisson mein bhejo.`);
    return ask(env, cfg, log, { kind: "raw", text });
  }
  if (/^\/?schedule$/.test(t)) {
    const list = (await listSched(env)).filter(s => s.st === 0);
    if (!list.length) return say(env, "Koi post schedule nahi hai." + await tickWarn(env));
    for (const s of list) await say(env, `⏰ ${whenText(s.at)}\n➡️ ${s.chats.join(", ")}\n\n${s.text}`, [[{ text: "🗑 Hatao", callback_data: "z:" + s.id }]]);
    const w = await tickWarn(env); return w ? say(env, w.trim()) : undefined;
  }
  const at = parseWhen(t);
  if (at) {   // ⏰ Baad mein ke baad ka time
    const w = await env.DB.prepare("SELECT at, v FROM kv WHERE k = 'later'").first();
    if (w && Date.now() - w.at < DRAFT_MS) {
      if (at < Date.now()) return say(env, `${whenText(at)} nikal chuka hai. Aage ka time likho, jaise: kal 9:00`);
      await take(env, "later");
      const row = await take(env, "d:" + w.v); if (!row) return say(env, "Yeh post ab nahi mili, dobara bhejo.");
      const text = draftText(cfg, log, JSON.parse(row.v)), err = await addSched(env, { id: w.v, at, chats: chatsOf(cfg), text });
      return say(env, err ? "⚠️ " + err : `✅ ${whenText(at)} ko jayegi.\n➡️ ${chatsOf(cfg).join(", ")}${await tickWarn(env)}`, err ? null : [[{ text: "🗑 Hatao", callback_data: "z:" + w.v }]]);
    }
  }
  const m = t.match(/^\/?(close|book|policy)$/); if (m) return ask(env, cfg, log, { kind: m[1] });
  if (["/calls", "calls", "call", "list"].includes(t)) {
    const live = log.filter(isLive).slice(0, 15);
    if (!live.length) return say(env, "Aaj abhi koi call nahi bheji.");
    for (const r of live.reverse()) { use(cfg, log); await say(env, card(r), keysFor(r)); }
    return;
  }
  const up = parseUpdate(t);
  if (up) {
    const words = up.rest.split(" ").filter(Boolean);
    const fit = log.filter(r => isLive(r) && words.every(w => derive(r.call).label.toLowerCase().split(/\s+/).includes(w.replace("₹", ""))));
    const list = fit.filter(r => canDo(r, up.type));
    if (!list.length) return say(env, `${NAMES[up.type]} ke liye koi call nahi mili.\n"calls" likh kar aaj ki calls dekho.`);
    if (list.length > 1) return say(env, `${NAMES[up.type]} kis call ka?`, list.slice(0, 15).map(r => [{ text: name(r), callback_data: `u:${up.type}:${r.id}` }]));
    return up.type[0] === "t" ? doUpdate(env, cfg, log, list[0].id, up.type) : ask(env, cfg, log, { kind: "update", id: list[0].id, type: up.type });
  }
  const again = t.match(/^\/?(?:entry\s+)?again\s+/), body = again ? t.slice(again[0].length) : t;
  const p = parseStock(body) || parseOption(body);
  if (!p) return say(env, "Samajh nahi aaya. /help likh kar tareeka dekho.");
  if (p.err) return say(env, "⚠️ " + p.err);
  const note = p.auto ? await liveDelta(p.call) : "";
  use(cfg, log);
  return ask(env, cfg, log, { kind: again ? "reentry" : "new", call: p.call }, note);
}

async function onButton(env, q) {
  await tg(env.CONTROL_TOKEN, "answerCallbackQuery", { callback_query_id: q.id }).catch(() => { });
  const [k, a, b] = String(q.data || "").split(":");
  const clear = () => q.message && tg(env.CONTROL_TOKEN, "editMessageReplyMarkup", { chat_id: env.OWNER_ID, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => { });
  if (k === "c") { await take(env, "d:" + a); await clear(); return say(env, "Theek hai, nahi bheji."); }
  if (k === "z") { const ok = await delSched(env, a); await clear(); return say(env, ok ? "🗑 Schedule se hata di." : "Yeh post ab schedule mein nahi hai."); }
  if (k === "l") {
    await env.DB.prepare("INSERT INTO kv (k, at, v) VALUES ('later', ?, ?) ON CONFLICT(k) DO UPDATE SET at = excluded.at, v = excluded.v").bind(Date.now(), a).run();
    return say(env, "⏰ Kab bhejna hai? Time likho:\n9:15\nkal 9:15\n28/12 3:30 pm");
  }
  const cfg = await getCfg(env), log = await getLog(env);
  use(cfg, log);
  if (k === "s") {
    const row = await take(env, "d:" + a);   // ek hi baar milta hai, isliye do tap par bhi ek post
    await clear();
    if (!row) return;
    if (Date.now() - row.at > DRAFT_MS) return say(env, "Yeh post purani ho gayi (30 minute), dobara likho.");
    return sendDraft(env, cfg, log, JSON.parse(row.v));
  }
  if (k === "u" && NAMES[a]) return a[0] === "t" ? doUpdate(env, cfg, log, b, a) : ask(env, cfg, log, { kind: "update", id: b, type: a });
}

// ================= App se sync =================
async function hash(t) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("").slice(0, 40); }
const appKey = env => hash("app:" + env.CONTROL_TOKEN), hookKey = env => hash("hook:" + env.CONTROL_TOKEN);
const okRec = r => r && typeof r.id === "string" && /^[a-z0-9]{4,20}$/.test(r.id) && Number.isFinite(r.at) && r.call && typeof r.call === "object" && r.msgs && Array.isArray(r.ups);
async function onSync(env, b) {
  const since = Date.now() - KEEP_MS;
  for (const id of (b.deleted || []).slice(-100)) if (typeof id === "string")
    await env.DB.prepare("INSERT INTO calls (id, at, rev, del, v) VALUES (?, ?, 1, 1, '{}') ON CONFLICT(id) DO UPDATE SET del = 1, v = '{}' WHERE del = 0").bind(id, Date.now()).run();
  const { results } = await env.DB.prepare("SELECT id, v, del FROM calls WHERE at > ?").bind(since).all(), have = new Map(results.map(x => [x.id, x]));
  for (const r of (b.log || []).slice(0, 100)) {
    if (!okRec(r) || r.at < since) continue;
    const h = have.get(r.id);
    if (h && (h.del || JSON.stringify(mergeRec(JSON.parse(h.v), r)) === h.v)) continue;   // kuch naya nahi
    await putCall(env, r.id, old => old ? mergeRec(old, r) : r);
  }
  if (b.cfg && typeof b.cfg === "object")
    await env.DB.prepare("INSERT INTO kv (k, at, v) VALUES ('cfg', ?, ?) ON CONFLICT(k) DO UPDATE SET at = excluded.at, v = excluded.v").bind(Date.now(), JSON.stringify(b.cfg)).run();
  const del = await env.DB.prepare("SELECT id FROM calls WHERE del = 1 AND at > ?").bind(since).all();
  return { ok: true, log: await getLog(env), deleted: del.results.map(x => x.id) };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), path = url.pathname, txt = (s, status = 200) => new Response(s, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    const cors = { "Access-Control-Allow-Origin": env.APP_ORIGIN || APP_ORIGIN, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Max-Age": "86400" };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const miss = ["CONTROL_TOKEN", "CHANNEL_TOKEN", "OWNER_ID", "DB"].filter(k => !env[k]);
    if (miss.length) return txt("Abhi yeh baaki hai: " + miss.join(", "), 500);

    if (path === "/setup" && request.method === "GET") {
      await init(env);
      const r = await tg(env.CONTROL_TOKEN, "setWebhook", { url: url.origin + "/tg", secret_token: await hookKey(env), allowed_updates: ["message", "callback_query"] });
      await tg(env.CONTROL_TOKEN, "setMyCommands", { commands: [["calls", "Aaj ki calls"], ["close", "Market close post"], ["book", "Profit booking post"], ["policy", "Our policy post"], ["schedule", "Tay waqt wali posts"], ["app", "App se jodne ka code"], ["help", "Tareeka"]].map(([command, description]) => ({ command, description })) });
      const me = await tg(env.CHANNEL_TOKEN, "getMe", {});
      return txt((r.ok ? "✅ Control bot jud gaya. Telegram mein use /help bhejo." : "❌ Control bot nahi juda: " + (r.description || "Error")) + (me.ok ? "\n✅ Channel wala bot: @" + me.result.username : "\n❌ CHANNEL_TOKEN galat hai"));
    }
    if (path === "/tg" && request.method === "POST") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== await hookKey(env)) return txt("forbidden", 403);
      const u = await request.json().catch(() => ({})), m = u.message, q = u.callback_query, own = x => String(x) === String(env.OWNER_ID).trim();
      const mine = m ? own(m.from?.id) && own(m.chat?.id) : q ? own(q.from.id) : false;
      if (!mine) return txt("ok");
      try {
        await init(env);
        if (!(await once(env, "m:" + u.update_id))) return txt("ok");   // Telegram ne wahi message dobara bheja
        if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM kv WHERE k <> 'cfg' AND at < ?").bind(Date.now() - 45 * 864e5).run();
        if (q) await onButton(env, q);
        else if (typeof m.text === "string") await onText(env, url.origin, m.text);
      } catch (e) { await say(env, "⚠️ Gadbad: " + (e.message || e) + "\nChannel dekh kar hi dobara bhejein.").catch(() => { }); }
      return txt("ok");
    }
    if (["/sync", "/schedule", "/spot"].includes(path) && request.method === "POST") {
      const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", ...cors } });
      if (request.headers.get("Authorization") !== "Bearer " + await appKey(env)) return json({ ok: false }, 401);
      const raw = await request.text(); if (raw.length > 1e6) return json({ ok: false }, 413);
      let b; try { b = JSON.parse(raw); } catch { return json({ ok: false }, 400); }
      if (path === "/spot") { const s = await spot(b.index); return json(s ? { ok: true, ...s } : { ok: false }); }
      if (path === "/schedule") try {
        await init(env);
        if (b.op === "add") { const err = await addSched(env, b); if (err) return json({ ok: false, err }); }
        if (b.op === "del" && !(await delSched(env, b.id))) return json({ ok: false, err: "Yeh post ab schedule mein nahi hai." });
        return json({ ok: true, list: await listSched(env), tick: await lastTick(env) });
      } catch { return json({ ok: false, err: "Server error" }, 500); }
      try { await init(env); return json(await onSync(env, b)); } catch { return json({ ok: false }, 500); }
    }
    return txt("Post Maker control chal raha hai.");
  },
  async scheduled(event, env) { await runSched(env); },   // har minute (Cron Trigger)
};
