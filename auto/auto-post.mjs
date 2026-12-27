// Apne aap post: GitHub Actions isse time par chalata hai.
// Naye kaam: morning | recap | quiz | seekh | youtube | members   (schedule.json ki "jobs" mein false = band)
// TEST_TO_ME=1: sab kuch sirf ADMIN_CHAT_ID ko, channel par kuch nahi
// Kaam: market_poll | promo | day_poll | holiday_notice | check (kuch post nahi karta) | find_me (Start dabane wale ki ID, encrypt karke)   (node auto/auto-post.mjs <kaam>)
// Token sirf GitHub Secret TELEGRAM_BOT_TOKEN se aata hai, kabhi print nahi hota.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { publicEncrypt, constants } from "node:crypto";
import { QUIZ, SEEKH, BOOKS, QUIZ_BOOK, SEEKH_BOOK } from "./content.mjs";
import { indices, movers, expiries, ytVideos, giftNifty, fiiDii, world, nseApi, mergeHolidays } from "./market.mjs";

const job = process.argv[2];
const cfg = JSON.parse(readFileSync(new URL("./schedule.json", import.meta.url), "utf8"));
const token = process.env.TELEGRAM_BOT_TOKEN || "";
const DRY = process.env.DRY_RUN === "1";
const ADMIN = (process.env.ADMIN_CHAT_ID || "").trim();   // report yahan jayegi (GitHub Secret)
const JOB_NAME = { holiday_notice: "🏖 Holiday notice", market_poll: "📊 Market open poll", promo: "📣 Promo", day_poll: "🌟 Din kaisa raha poll", morning: "🌅 Subah ka post", recap: "📊 Market recap", quiz: "🧠 Quiz", seekh: "📖 Aaj ki seekh", youtube: "🎬 Naya video", members: "👥 Member report", pin_message: "📌 Pin message", pin_update: "📌 Pin message ka badlaav", check: "🔎 Check", find_me: "🔎 ID" };
const nowIST = () => new Date().toLocaleTimeString("en-US", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });
const lines = [];   // report ki lines

const todayIST = () => process.env.FAKE_TODAY || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const stop = async (msg, tell = false) => {
  console.log(msg);
  if (tell) await notify(`⏸ ${JOB_NAME[job]}: ${msg}`);
  process.exit(0);
};

if (!JOB_NAME[job]) { console.error("Kaam galat: " + job); process.exit(1); }
if (!cfg.enabled && job !== "check") stop("schedule.json mein enabled false hai, kuch nahi bheja.");
if ((cfg.jobs || {})[job] === false && !process.env.TEST_TO_ME) await stop(`schedule.json mein ${job} band hai, kuch nahi bheja.`);
if (!token && !DRY) stop("TELEGRAM_BOT_TOKEN secret nahi mila, kuch nahi bheja.");
if (job === "promo" && (cfg.skipPromoDates || []).includes(todayIST())) await stop(`Aaj ${todayIST()} promo band hai, kuch nahi bheja.`, true);

const TEST = process.env.TEST_TO_ME === "1";
if (TEST && !ADMIN && !DRY) await stop("ADMIN_CHAT_ID secret nahi hai, test nahi ho sakta.");
const chans = TEST ? { guruji: [ADMIN || "admin"], sp: [ADMIN || "admin"] } : cfg.channels || {};
const allChats = [...new Set([...(chans.guruji || []), ...(chans.sp || [])])];
if (!allChats.length) stop("schedule.json mein koi channel nahi, kuch nahi bheja.");

// Kisi bhi post mein brand ka naam nahi jaana chahiye (sirf dikhne wala text; button ka link nahi)
const BRAND_RX = /stock\s*market\s*guru|guru\s*ji|sp\s*trader|गुरु\s*जी|ਐਸ\s*ਪੀ\s*ਟ੍ਰੇਡਰ/i;
async function tg(method, body) {
  if (/^(send|edit)/.test(method) && BRAND_RX.test([body.text, body.question, body.explanation, ...(body.options || []).map(o => o.text)].filter(Boolean).join("\n")))
    return { ok: false, description: "post mein brand ka naam hai, isliye nahi bheji" };
  if (DRY) { console.log(process.env.DRY_FULL ? `[DRY] ${method} -> ${body.chat_id}\n${body.text || body.question + "\n" + JSON.stringify(body.options) + "\n" + (body.explanation || "")}\n` : `[DRY] ${method} -> ${body.chat_id}: ${String(body.text || body.question || "").split("\n")[0]}`); return { ok: true, result: { message_id: 1 } }; }
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  return r.json();
}
// ================= Market holidays =================
// NSE ki website se roz taazi list; na mile toh schedule.json ki "holidays" + "skipDates"
const MON = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };
async function nseHolidays() {
  const j = await nseApi("holiday-master?type=trading");
  return (j.CM || []).map(h => { const [d, m, y] = h.tradingDate.split("-"); return { date: `${y}-${MON[m]}-${d}`, name: h.description.replace(/\*/g, "").trim() }; });
}
// Pichhli baar mili list: auto/state/holidays.json. NSE kabhi kabhi GitHub ko mana kar deta hai (403), tab yahi chalti hai
const holFile = new URL("./state/holidays.json", import.meta.url);
async function loadHolidays() {
  let saved = []; try { saved = JSON.parse(readFileSync(holFile, "utf8")); } catch {}

  const map = new Map();
  for (const d of cfg.skipDates || []) map.set(d, "Market holiday");
  for (const h of cfg.holidays || []) map.set(h.date, h.name);
  for (const h of saved) map.set(h.date, h.name);
  let source = saved.length ? `pichhli save ki hui (${saved.length})` : "schedule.json";
  if (!DRY) try {
    const n = await nseHolidays();
    if (n.length) { for (const h of n) map.set(h.date, h.name); source = `NSE website (${n.length})`;
      const all = mergeHolidays(saved, n);
      if (!TEST && JSON.stringify(all) !== JSON.stringify(saved)) { mkdirSync(new URL("./state/", import.meta.url), { recursive: true }); writeFileSync(holFile, "[\n" + all.map(h => " " + JSON.stringify(h)).join(",\n") + "\n]\n"); console.log(`Holiday list save ki: ${all.length}`); }
    }
  } catch (e) { console.log("NSE list nahi mili: " + (e.message || e)); }
  console.log(`Holiday list: ${source}`);
  return { map, source };
}
const addDays = (ds, n) => new Date(Date.parse(ds + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const weekday = ds => new Date(ds + "T12:00:00Z").getUTCDay();
const VAAR = ["Ravivaar", "Somvaar", "Mangalvaar", "Budhvaar", "Guruvaar", "Shukravaar", "Shanivaar"];
const shortDate = ds => new Date(ds + "T12:00:00Z").toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });
const yearWarn = H => [...H.map.keys()].some(d => d.startsWith(todayIST().slice(0, 4))) ? null : `⚠️ ${todayIST().slice(0, 4)} ki NSE holiday list abhi nahi mili`;

const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Pehli line bold, jaise page par
function html(text) {
  const lines = text.split("\n"), first = lines.findIndex(l => l.trim());
  return lines.map((l, i) => i === first ? `<b>${esc(l)}</b>` : esc(l)).join("\n");
}
const msg = (chat_id, text, extra = {}) => tg("sendMessage", { chat_id, text: html(text), parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });

let failed = 0;
const report = (ch, r) => {
  const l = r.ok ? `✓ ${ch}` : `✗ ${ch}: ${r.description || "Error"}`;
  if (!r.ok) failed++;
  console.log(l); lines.push(l);
};
// Aapko private message: kya gaya, kya nahi
async function notify(text) {
  if (!ADMIN || DRY) return;
  try {
    const r = await tg("sendMessage", { chat_id: ADMIN, text, link_preview_options: { is_disabled: true } });
    console.log(r.ok ? "Report bhej di" : "Report nahi gayi: " + (r.description || "Error"));
  } catch { console.log("Report nahi gayi"); }
}

async function sendPoll(p) {
  for (const ch of allChats) {
    if (p.intro && p.intro.trim()) {
      const m = await msg(ch, p.intro.trim());
      if (!m.ok) { report(ch, m); continue; }
    }
    report(ch, await tg("sendPoll", { chat_id: ch, question: p.question, options: p.options.map(text => ({ text })), is_anonymous: true }));
  }
}

// Website ke button: seedha books, free chapter aur journal ke page par
const siteButtons = (web, brand) => !web ? [] : [[{ text: brand === "sp" ? "📚 ਸਾਰੀਆਂ 8 books ਦੇਖੋ" : "📚 Sabhi 8 books dekho", url: new URL("combo.html", web).href }],
  [{ text: brand === "sp" ? "📖 Free chapter ਪੜ੍ਹੋ" : "📖 Free chapter padho", url: new URL("books.html", web).href }, { text: "📒 Trading Journal", url: new URL("journal.html", web).href }]];
// Ek hi baar haath se bhejne wala swagat message; pin aap Telegram mein karte ho
const pinButtons = (l, brand) => { const pa = brand === "sp", at = p => "https://stockmarketguruji.co.in/" + p; return { reply_markup: { inline_keyboard: [
    [{ text: pa ? "📖 Free chapter ਪੜ੍ਹੋ" : "📖 Free chapter padho", url: at("books.html") }],
    [{ text: "🎮 Free Paper Trading", url: at("paper-trading.html") }], [{ text: "🧮 Free Tools", url: at("tools.html") }, { text: "📒 Trading Journal", url: at("journal.html") }]] } }; };
const pinMessage = () => toBrands((l, brand) => cfg.pinText[brand], pinButtons);
// Channel mein pehle se pin kiya hua swagat message naye text se badlo (naya message nahi jata, notification bhi nahi)
async function pinUpdate() {
  for (const [brand, l] of EACH) for (const ch of chans[brand] || []) {
    const c = await tg("getChat", { chat_id: ch }), p = c.ok && c.result.pinned_message, text = cfg.pinText[brand];
    if (!p || !(p.text || "").startsWith("👋")) { report(ch, { ok: false, description: c.ok ? "swagat message pin nahi mila" : c.description }); continue; }
    if (p.text.trim() === text.trim()) { lines.push(`• ${ch}: pehle se sahi`); console.log(`• ${ch}: pehle se sahi`); continue; }
    report(ch, await tg("editMessageText", { chat_id: ch, message_id: p.message_id, text: html(text), parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...pinButtons(l, brand) }));
  }
}
async function sendPromo() {
  // Har din alag wording: saal ke din ke hisaab se baari baari
  const d = new Date(todayIST() + "T00:00:00Z"), day = Math.floor((d - new Date(Date.UTC(d.getUTCFullYear(), 0, 1))) / 864e5);
  for (const brand of ["guruji", "sp"]) {
    const P = cfg.promo[brand], chats = chans[brand] || [];
    if (!P || !chats.length || !P.texts.length) { console.log(`${brand}: channel ya wording nahi, chhod diya`); continue; }
    let raw = P.texts[day % P.texts.length];
    // Naam wale link sirf button mein, text mein nahi
    for (const k of ["insta", "yt", "web"]) if (BRAND_RX.test(P[k] || ""))
      raw = raw.replace(new RegExp(`:[ \\t]*\\n[^\\n]*\\{${k}\\}[^\\n]*`, "g"), " 👇").split("\n").filter(l => !l.includes(`{${k}}`)).join("\n");
    const sale = Date.now() < (cfg.promoSaleEnd || 0);
    const t = raw.split("\n").filter(l => !l.startsWith(sale ? "{nosale}" : "{sale}")).map(l => l.replace(/^\{(no)?sale\}/, ""))
      .filter(l => !(/\{insta\}/.test(l) && !P.insta) && !(/\{yt\}/.test(l) && !P.yt) && !(/\{web\}/.test(l) && !P.web))
      .join("\n").replace(/\{insta\}/g, P.insta || "").replace(/\{yt\}/g, P.yt || "").replace(/\{web\}/g, P.web || "").replace(/\n{3,}/g, "\n\n").trim();
    const row = [];
    if (P.insta) row.push({ text: "📸 Instagram Follow", url: P.insta });
    if (P.yt) row.push({ text: "▶️ YouTube Subscribe", url: P.yt });
    const rows = [row, ...siteButtons(P.web, brand)].filter(r => r.length);
    for (const ch of chats) report(ch, await msg(ch, t, rows.length ? { reply_markup: { inline_keyboard: rows } } : {}));
  }
}

async function check() {
  const me = await tg("getMe", {});
  if (!me.ok) { console.log("✗ Token galat hai: " + (me.description || "Error")); process.exit(1); }
  console.log(`✓ Token sahi: @${me.result.username}`);
  for (const ch of allChats) {
    const m = await tg("getChatMember", { chat_id: ch, user_id: me.result.id });
    if (!m.ok) { failed++; console.log(`✗ ${ch}: ${m.description || "Error"}`); continue; }
    const r = m.result, admin = r.status === "administrator" || r.status === "creator";
    if (!admin) { failed++; console.log(`✗ ${ch}: bot Admin nahi hai (${r.status})`); continue; }
    const post = r.status === "creator" || r.can_post_messages !== false;
    if (!post) failed++;
    console.log(`${post ? "✓" : "✗"} ${ch}: Admin, post kar sakta hai: ${post ? "haan" : "NAHI"}, pin/edit: ${r.can_edit_messages ? "haan" : "nahi"}`);
  }
}

// Bot ko Start dabane walon ki ID: public log mein khuli nahi, sirf encrypt karke (key sirf Claude ke paas)
async function findMe() {
  const pub = readFileSync(new URL("./finder.pub", import.meta.url), "utf8");
  const u = await tg("getUpdates", { allowed_updates: ["message"], limit: 100 });
  if (!u.ok) { console.log("getUpdates nahi chala: " + (u.description || "Error")); process.exit(1); }
  const seen = new Map();
  for (const x of u.result || []) {
    const m = x.message; if (!m || !m.chat || m.chat.type !== "private") continue;
    seen.set(m.chat.id, { id: m.chat.id, name: [m.chat.first_name, m.chat.last_name].filter(Boolean).join(" "), user: m.chat.username || "", text: (m.text || "").slice(0, 20), at: m.date });
  }
  // Channel ke owner / admin (bot ke alawa) bhi
  for (const ch of allChats) {
    const r = await tg("getChatAdministrators", { chat_id: ch });
    if (!r.ok) { console.log(`${ch}: admins nahi mile (${r.description || "Error"})`); continue; }
    for (const a of r.result) if (!a.user.is_bot && !seen.has(a.user.id))
      seen.set(a.user.id, { id: a.user.id, name: [a.user.first_name, a.user.last_name].filter(Boolean).join(" "), user: a.user.username || "", text: `${a.status} of ${ch}`, at: 0 });
  }
  console.log(`Log mile: ${seen.size}`);
  for (const v of seen.values())
    console.log("ENC " + publicEncrypt({ key: pub, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(JSON.stringify(v))).toString("base64"));
}

async function holidayNotice(H) {
  // Agla hafte ka din (Shanivaar/Ravivaar chhod kar)
  let next = addDays(todayIST(), 1);
  while ([0, 6].includes(weekday(next))) next = addDays(next, 1);
  const name = H.map.get(next);
  if (!name) { console.log(`Agla trading din ${next}: chhutti nahi, kuch nahi bheja.`); return false; }
  const day = next === addDays(todayIST(), 1) ? "Kal" : VAAR[weekday(next)];
  for (const brand of ["guruji", "sp"]) {
    const t = (cfg.holidayNotice || {})[brand], chats = chans[brand] || [];
    if (!t || !chats.length) continue;
    const text = t.replace(/\{day\}/g, brand === "sp" ? (day === "Kal" ? "ਕੱਲ੍ਹ" : PA_VAAR[weekday(next)]) : day).replace(/\{date\}/g, brand === "sp" ? paDate(next) : shortDate(next)).replace(/\{name\}/g, name);
    for (const ch of chats) report(ch, await msg(ch, text));
  }
  lines.unshift(`${day} (${shortDate(next)}): ${name}`);
  return true;
}

// ================= Naye kaam =================
// Yaadasht: auto/state/<kaam>.json (GitHub Actions kaam ke baad save karta hai)
const stateFile = new URL(`./state/${job}.json`, import.meta.url);
const loadState = () => { try { return JSON.parse(readFileSync(stateFile, "utf8")); } catch { return {}; } };
const saveState = s => { if (DRY || TEST) return; mkdirSync(new URL("./state/", import.meta.url), { recursive: true }); writeFileSync(stateFile, JSON.stringify(s, null, 1) + "\n"); };
const EDU = "⚠️Educational purpose only.";
const inr = n => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sign = n => (n < 0 ? "−" : "+") + inr(Math.abs(n));
const move = x => `${x.chg < 0 ? "🔴" : "🟢"} ${inr(x.close)} (${sign(x.chg)}, ${sign(x.pct)}%)`;
const fullDate = ds => new Date(ds + "T12:00:00Z").toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" });
const isOpen = (H, ds) => ![0, 6].includes(weekday(ds)) && !H.map.has(ds);
// Som-Shukra ki ginti: har din agla sawaal, list khatam ho toh phir shuru se
const workdayNo = () => { const d = Math.floor(Date.parse(todayIST() + "T12:00:00Z") / 864e5) - 4; return Math.floor(d / 7) * 5 + Math.min(d % 7, 4); };
const EACH = [["guruji", "hi"], ["sp", "pa"]];
async function toBrands(make, extra) {
  for (const [brand, l] of EACH) for (const ch of chans[brand] || []) report(ch, await msg(ch, make(l, brand), extra ? extra(l, brand) : {}));
}

// Subah ke post ke shabd: Hindi Roman mein, Punjabi Gurmukhi mein (index aur FII/DII ke naam English hi)
const PA_VAAR = ["ਐਤਵਾਰ", "ਸੋਮਵਾਰ", "ਮੰਗਲਵਾਰ", "ਬੁੱਧਵਾਰ", "ਵੀਰਵਾਰ", "ਸ਼ੁੱਕਰਵਾਰ", "ਸ਼ਨੀਵਾਰ"];
const PA_MON = ["ਜਨਵਰੀ", "ਫ਼ਰਵਰੀ", "ਮਾਰਚ", "ਅਪ੍ਰੈਲ", "ਮਈ", "ਜੂਨ", "ਜੁਲਾਈ", "ਅਗਸਤ", "ਸਤੰਬਰ", "ਅਕਤੂਬਰ", "ਨਵੰਬਰ", "ਦਸੰਬਰ"];
const paDate = (ds, full) => { const t = `${Number(ds.slice(8))} ${PA_MON[Number(ds.slice(5, 7)) - 1]}`; return full ? `${PA_VAAR[weekday(ds)]}, ${t} ${ds.slice(0, 4)}` : t; };
const MORNING_TEXT = {
  hi: { us: d => `US market (${d} ka close)`, asia: "Asia market (abhi)", crude: "Brent crude", close: "Pichhla close", range: (h, l) => `NIFTY ka pichhla High ${h} | Low ${l}`,
    fd: "FII/DII cash", crore: "crore", now: "Aaj expiry hai", later: "Agli expiry", plan: "Pehle plan, phir trade. SL ke bina entry nahi.", edu: EDU },
  pa: { us: d => `ਅਮਰੀਕਾ ਦਾ ਬਾਜ਼ਾਰ (${d} ਦਾ close)`, asia: "ਏਸ਼ੀਆ ਦੇ ਬਾਜ਼ਾਰ (ਹੁਣੇ)", crude: "Brent crude", close: "ਪਿਛਲਾ close", range: (h, l) => `NIFTY ਦਾ ਪਿਛਲਾ High ${h} | Low ${l}`,
    fd: "FII/DII cash", crore: "ਕਰੋੜ", now: "ਅੱਜ expiry ਹੈ", later: "ਅਗਲੀ expiry", plan: "ਪਹਿਲਾਂ plan, ਫਿਰ trade। SL ਤੋਂ ਬਿਨਾਂ entry ਨਹੀਂ।", edu: "⚠️ਸਿਰਫ਼ ਸਿੱਖਿਆ ਲਈ। Educational purpose only." },
};
async function morning(H) {
  let d = addDays(todayIST(), -1);
  for (let i = 0; i < 10 && !isOpen(H, d); i++) d = addDays(d, -1);
  const [ix, ex, gift, fd, w] = await Promise.all([indices(d), expiries(d), giftNifty(todayIST()), fiiDii(d), world(todayIST())]);
  if (!ix) { failed++; lines.push(`${d} ka data nahi mila, post nahi bheji`); return; }
  const miss = [!gift && "GIFT Nifty", !w.us && "US market", !w.asia.length && "Asia market", !w.crude && "Crude", !fd && "FII/DII"].filter(Boolean);
  if (miss.length) lines.push(`ℹ️ Taaza data nahi mila, isliye post mein nahi hai: ${miss.join(", ")}`);
  const pc = x => `${x.pct < 0 ? "🔴" : "🟢"} ${sign(x.pct)}%`, cr = n => `${n < 0 ? "🔴 −" : "🟢 +"}₹${Math.round(Math.abs(n)).toLocaleString("en-IN")}`;
  const next = Object.fromEntries(Object.entries(ex).map(([k, v]) => [k, v.find(x => x >= todayIST())]).filter(x => x[1]));
  const now = Object.keys(next).filter(k => next[k] === todayIST()), later = Object.keys(next).filter(k => next[k] !== todayIST());
  await toBrands(l => { const T = MORNING_TEXT[l], dt = l === "pa" ? paDate : shortDate, list = a => a.map(([k, x]) => `${k}: ${pc(x)}`).join("\n"); return [
    "🌅 GOOD MORNING TRADERS", `📅 ${l === "pa" ? paDate(todayIST(), true) : fullDate(todayIST())}`, "",
    gift && `🎁 GIFT NIFTY: ${move(gift)}`, "",
    w.us && `🇺🇸 ${T.us(dt(w.us.day))}\n${list(w.us.list)}`, "",
    w.asia.length ? `🌏 ${T.asia}\n${list(w.asia)}` : null, "",
    w.crude && `🛢 ${T.crude}: $${inr(w.crude.close)} ${pc(w.crude)}`, "",
    `📊 ${T.close} (${l === "pa" ? `${PA_VAAR[weekday(d)]}, ${paDate(d)}` : fullDate(d).replace(/,? \d{4}$/, "")})`,
    `NIFTY 50: ${move(ix.NIFTY)}`, `BANK NIFTY: ${move(ix.BANKNIFTY)}`, ix.SENSEX && `SENSEX: ${move(ix.SENSEX)}`, "",
    ix.NIFTY.high && ix.NIFTY.low && `📏 ${T.range(inr(ix.NIFTY.high), inr(ix.NIFTY.low))}`,
    ix.VIX && ix.VIX.close && `🌡 India VIX: ${inr(ix.VIX.close)}`, "",
    fd && `💰 ${T.fd} (${dt(d)})\nFII: ${cr(fd.fii)} ${T.crore}\nDII: ${cr(fd.dii)} ${T.crore}`, "",
    now.length ? `⏰ ${T.now}: ${now.join(", ")}` : null,
    later.length ? `🗓 ${T.later}: ${later.map(k => `${k} ${dt(next[k])}`).join(" | ")}` : null, "",
    `📌 ${T.plan}`, "", T.edu,
  ].filter(x => x !== null && x !== undefined && x !== false).join("\n").replace(/\n{3,}/g, "\n\n"); });
}

async function recap() {
  const st = loadState(), day = todayIST();
  if (st.day === day && !TEST) return false;                    // pehle wala run bhej chuka
  const [ix, mv] = await Promise.all([indices(day), movers(day)]);
  if (!ix || !mv) {
    if (minsIST() < 21 * 60) { console.log("Aaj ka data abhi nahi aaya, agle run mein dekhenge."); return false; }
    failed++; lines.push("Aaj ka data nahi mila, recap nahi gaya"); return true;
  }
  const sec = Object.entries(ix).filter(([k, v]) => !["NIFTY", "BANKNIFTY", "SENSEX", "VIX"].includes(k) && v.pct !== null).sort((a, b) => b[1].pct - a[1].pct);
  const up = mv.filter(x => x.pct > 0).slice(0, 3), dn = mv.filter(x => x.pct < 0).slice(-3).reverse(), row = x => `${x.sym} ${sign(x.pct)}%`;
  const adv = mv.filter(x => x.pct > 0).length, dec = mv.filter(x => x.pct < 0).length;
  await toBrands(l => { const hi = l === "hi"; return [
    "📊 MARKET RECAP", `📅 ${hi ? fullDate(day) : paDate(day, true)}`, "",
    `NIFTY 50: ${move(ix.NIFTY)}`, `BANK NIFTY: ${move(ix.BANKNIFTY)}`, ix.SENSEX && `SENSEX: ${move(ix.SENSEX)}`,
    ix.VIX && ix.VIX.close && `🌡 India VIX: ${inr(ix.VIX.close)}`, "",
    `⚖️ NIFTY 50 ${hi ? "mein" : "ਵਿੱਚ"}: ${adv} ${hi ? "upar" : "ਉੱਪਰ"}, ${dec} ${hi ? "neeche" : "ਥੱਲੇ"}`, "",
    up.length ? `🟢 Top gainers (NIFTY 50)\n${up.map(row).join("\n")}\n` : null,
    dn.length ? `🔴 Top losers (NIFTY 50)\n${dn.map(row).join("\n")}\n` : null,
    sec.length > 1 ? `🏭 Sector: ${sec[0][0]} ${sign(sec[0][1].pct)}% ${hi ? "sabse aage" : "ਸਭ ਤੋਂ ਅੱਗੇ"}, ${sec.at(-1)[0]} ${sign(sec.at(-1)[1].pct)}% ${hi ? "sabse peeche" : "ਸਭ ਤੋਂ ਪਿੱਛੇ"}\n` : null,
    MORNING_TEXT[l].edu, "Not a buy/sell recommendation",
  ].filter(x => x !== null && x !== undefined && x !== false).join("\n").replace(/\n{3,}/g, "\n\n"); });
  if (failed < allChats.length) saveState({ day });
  return true;
}

// Usi topic ki book ka page, jahan Chapter 1 free khulta hai
const bookButton = n => !BOOKS[n] ? {} : { reply_markup: { inline_keyboard: [[{ text: `📖 Free Chapter 1: ${BOOKS[n]}`, url: `https://stockmarketguruji.co.in/book${n === 1 ? "" : "-" + n}.html` }]] } };
async function quiz() {
  const book = bookButton(QUIZ_BOOK[workdayNo() % QUIZ.length]);
  const [qh, qp, opts, ok, eh, ep] = QUIZ[workdayNo() % QUIZ.length];
  for (const [brand, l] of EACH) for (const ch of chans[brand] || [])
    report(ch, await tg("sendPoll", { chat_id: ch, question: `🧠 ${l === "hi" ? "Aaj ka quiz" : "ਅੱਜ ਦਾ quiz"}: ${l === "hi" ? qh : qp}`, options: (Array.isArray(opts) ? opts : opts[l]).map(text => ({ text })),
      type: "quiz", is_anonymous: true, correct_option_id: ok, correct_option_ids: [ok], explanation: l === "hi" ? eh : ep, ...book }));
}
async function seekh() {
  const [word, h, p, wp] = SEEKH[workdayNo() % SEEKH.length];
  await toBrands(l => `📖 ${l === "hi" ? "AAJ KI SEEKH" : "ਅੱਜ ਦੀ ਸਿੱਖਿਆ"}: ${l === "hi" ? word : wp || word}\n\n${l === "hi" ? h : p}\n\n${l === "hi" ? "🔖 Save kar lo, kaam aayega." : "🔖 Save ਕਰ ਲਓ, ਕੰਮ ਆਵੇਗਾ।"}\n\n${MORNING_TEXT[l].edu}`, () => bookButton(SEEKH_BOOK[workdayNo() % SEEKH.length]));
}

// Pehli baar chale toh purane video sirf yaad rakhta hai, bhejta nahi
async function youtube() {
  const st = loadState(); let any = false;
  for (const [brand, l] of EACH) {
    const id = (cfg.youtube || {})[brand], vids = id && await ytVideos(id);
    if (!vids || !vids.length) { console.log(`${brand}: YouTube feed nahi mila`); continue; }
    const first = !st[brand], seen = new Set(st[brand] || []);
    const fresh = TEST ? vids.slice(0, 1) : first ? [] : vids.filter(v => !seen.has(v.id) && Date.now() - v.at < 2 * 864e5).slice(0, 3).reverse();
    const bad = new Set();
    for (const v of fresh) {
      any = true;
      const t = cfg.videoText[brand].replace(/\{title\}/g, () => v.title).replace(/\{link\}/g, () => v.link);
      let done = 0;
      for (const ch of chans[brand] || []) {
        const r = await msg(ch, t, { reply_markup: { inline_keyboard: [[{ text: l === "hi" ? "▶️ Video dekho" : "▶️ Video dekho", url: v.link }]] } });
        report(ch, r); if (r.ok) done++;
      }
      if (!done) bad.add(v.id);   // agle run mein phir koshish
    }
    const ids = [...new Set([...vids.map(v => v.id).filter(x => !bad.has(x)), ...seen])].slice(0, 60);
    if (JSON.stringify(ids) !== JSON.stringify(st[brand])) { st[brand] = ids; saveState(st); }
  }
  return any;
}

async function members() {
  const st = loadState(), hist = st.hist || [], cur = {};
  const real = cfg.channels || {}, old = hist.filter(h => h.day < todayIST()).at(-1), out = [];
  for (const [brand, name] of [["guruji", "📈"], ["sp", "🦁"]]) for (const ch of real[brand] || []) {
    const r = await tg("getChatMemberCount", { chat_id: ch });
    if (!r.ok) { failed++; out.push(`✗ ${ch}: ${r.description || "Error"}`); continue; }
    const n = DRY ? 100 : r.result, was = old && old.n[ch]; cur[ch] = n;
    out.push(`${name} ${ch}: ${n.toLocaleString("en-IN")} member${was === undefined || was === null ? "" : `, ${n === was ? "koi badlaav nahi" : n > was ? `🟢 +${n - was}` : `🔴 −${was - n}`} (${shortDate(old.day)} se)`}`);
  }
  if (Object.keys(cur).length) saveState({ hist: [...hist.filter(h => h.day !== todayIST()), { day: todayIST(), n: cur }].slice(-60) });
  await notify(`👥 HAFTE KI MEMBER REPORT\n📅 ${fullDate(todayIST())}\n\n${out.join("\n")}${old ? "" : "\n\nYeh pehli report hai. Kitne bade ya ghate, agle hafte se dikhega."}`);
  console.log(DRY ? out.join("\n") : `Channel gine: ${Object.keys(cur).length}`);
}

if (job === "find_me") { await findMe(); process.exit(0); }
let H = null;
if (["market_poll", "day_poll", "holiday_notice", "check", "morning", "recap"].includes(job)) {
  H = await loadHolidays();
  const w = yearWarn(H); if (w) lines.push(w);
}
if (["market_poll", "day_poll"].includes(job) && H.map.has(todayIST())) await stop(`Aaj ${todayIST()} market chhutti hai (${H.map.get(todayIST())}), poll nahi bheja.`, true);
if (["morning", "recap"].includes(job) && !isOpen(H, todayIST()) && !TEST) await stop(`Aaj ${todayIST()} market band hai, kuch nahi bheja.`);
// GitHub tay waqt wale kaam der se bhi chalata hai. Market khulne (9:15) ke baad "Market Open" poll bekaar hai,
// isliye apne aap wala run tab nahi bhejega. Haath se (Run workflow) chalao toh phir bhi chala jayega.
const minsIST = () => { const [h, m] = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour12: false }).split(":").map(Number); return h * 60 + m; };
if (["market_poll", "morning"].includes(job) && process.env.SCHEDULE && !process.env.FAKE_TODAY && minsIST() >= 9 * 60 + 15)
  await stop(`GitHub ne der se chalaya (${nowIST()}), market khul chuka hai, isliye nahi bheja.`, true);
if (job === "holiday_notice") {
  const sent = await holidayNotice(H);
  if (!sent) { if (lines.length) await notify(`🏖 Holiday check: ${lines.join(" | ")}`); process.exit(0); }
}
if (job === "check") {
  await check();
  const up = [...H.map.entries()].filter(([d]) => d >= todayIST()).sort()[0];
  console.log(`Agli chhutti: ${up ? up[0] + " " + up[1] : "koi nahi mili"}`);
}
else if (job === "market_poll") await sendPoll(cfg.polls.market);
else if (job === "day_poll") await sendPoll(cfg.polls.day);
else if (job === "promo") await sendPromo();
else if (job === "pin_message") await pinMessage();
else if (job === "pin_update") await pinUpdate();
else if (job === "morning") await morning(H);
else if (job === "recap") { if (!(await recap())) process.exit(0); }
else if (job === "quiz") await quiz();
else if (job === "seekh") await seekh();
else if (job === "youtube") { if (!(await youtube())) { console.log("Koi naya video nahi."); process.exit(0); } }
else if (job === "members") { await members(); process.exit(failed ? 1 : 0); }
if (job === "check") await notify(`🔎 Check ${nowIST()}: ${failed ? "❌ kuch gadbad, GitHub log dekho" : "✅ bot aur dono channel theek"}\n🏖 Holiday list: ${H.source}${lines.length ? "\n" + lines.join("\n") : ""}`);
else await notify(`${failed ? "❌" : "✅"} ${nowIST()} ${JOB_NAME[job]} ${failed ? "mein gadbad" : "chali gayi"}\n${lines.join("\n")}${failed ? "\n\nGitHub Actions mein log dekho." : ""}`);
if (failed) process.exit(1);
