// Apne aap post: GitHub Actions isse time par chalata hai.
// Kaam: market_poll | promo | day_poll | holiday_notice | check (kuch post nahi karta) | find_me (Start dabane wale ki ID, encrypt karke)   (node auto/auto-post.mjs <kaam>)
// Token sirf GitHub Secret TELEGRAM_BOT_TOKEN se aata hai, kabhi print nahi hota.
import { readFileSync } from "node:fs";
import { publicEncrypt, constants } from "node:crypto";

const job = process.argv[2];
const cfg = JSON.parse(readFileSync(new URL("./schedule.json", import.meta.url), "utf8"));
const token = process.env.TELEGRAM_BOT_TOKEN || "";
const DRY = process.env.DRY_RUN === "1";
const ADMIN = (process.env.ADMIN_CHAT_ID || "").trim();   // report yahan jayegi (GitHub Secret)
const JOB_NAME = { holiday_notice: "🏖 Holiday notice", market_poll: "📊 Market open poll", promo: "📣 Promo", day_poll: "🌟 Din kaisa raha poll", check: "🔎 Check", find_me: "🔎 ID" };
const nowIST = () => new Date().toLocaleTimeString("en-US", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });
const lines = [];   // report ki lines

const todayIST = () => process.env.FAKE_TODAY || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const stop = async (msg, tell = false) => {
  console.log(msg);
  if (tell) await notify(`⏸ ${JOB_NAME[job]}: ${msg}`);
  process.exit(0);
};

if (!["market_poll", "promo", "day_poll", "holiday_notice", "check", "find_me"].includes(job)) { console.error("Kaam galat: " + job); process.exit(1); }
if (!cfg.enabled && job !== "check") stop("schedule.json mein enabled false hai, kuch nahi bheja.");
if (!token && !DRY) stop("TELEGRAM_BOT_TOKEN secret nahi mila, kuch nahi bheja.");
if (job === "promo" && (cfg.skipPromoDates || []).includes(todayIST())) await stop(`Aaj ${todayIST()} promo band hai, kuch nahi bheja.`, true);

const chans = cfg.channels || {};
const allChats = [...new Set([...(chans.guruji || []), ...(chans.sp || [])])];
if (!allChats.length) stop("schedule.json mein koi channel nahi, kuch nahi bheja.");

async function tg(method, body) {
  if (DRY) { console.log(`[DRY] ${method} -> ${body.chat_id}: ${String(body.text || body.question || "").split("\n")[0]}`); return { ok: true, result: { message_id: 1 } }; }
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  return r.json();
}
// ================= Market holidays =================
// NSE ki website se roz taazi list; na mile toh schedule.json ki "holidays" + "skipDates"
const MON = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };
async function nseHolidays() {
  const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
  const page = "https://www.nseindia.com/resources/exchange-communication-holidays";
  const home = await fetch(page, { headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(15000) });
  const cookie = (home.headers.getSetCookie ? home.headers.getSetCookie() : []).map(c => c.split(";")[0]).join("; ");
  const r = await fetch("https://www.nseindia.com/api/holiday-master?type=trading", {
    headers: { "User-Agent": UA, Accept: "application/json", "Accept-Language": "en-US,en;q=0.9", Referer: page, cookie }, signal: AbortSignal.timeout(15000) });
  const j = await r.json();
  return (j.CM || []).map(h => { const [d, m, y] = h.tradingDate.split("-"); return { date: `${y}-${MON[m]}-${d}`, name: h.description.replace(/\*/g, "").trim() }; });
}
async function loadHolidays() {
  const map = new Map();
  for (const d of cfg.skipDates || []) map.set(d, "Market holiday");
  for (const h of cfg.holidays || []) map.set(h.date, h.name);
  let source = "schedule.json";
  if (!DRY) try {
    const n = await nseHolidays();
    if (n.length) { for (const h of n) map.set(h.date, h.name); source = `NSE website (${n.length})`; }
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

async function sendPromo() {
  // Har din alag wording: saal ke din ke hisaab se baari baari
  const d = new Date(todayIST() + "T00:00:00Z"), day = Math.floor((d - new Date(Date.UTC(d.getUTCFullYear(), 0, 1))) / 864e5);
  for (const brand of ["guruji", "sp"]) {
    const P = cfg.promo[brand], chats = chans[brand] || [];
    if (!P || !chats.length || !P.texts.length) { console.log(`${brand}: channel ya wording nahi, chhod diya`); continue; }
    const t = P.texts[day % P.texts.length].split("\n")
      .filter(l => !(/\{insta\}/.test(l) && !P.insta) && !(/\{yt\}/.test(l) && !P.yt) && !(/\{web\}/.test(l) && !P.web))
      .join("\n").replace(/\{insta\}/g, P.insta || "").replace(/\{yt\}/g, P.yt || "").replace(/\{web\}/g, P.web || "").replace(/\n{3,}/g, "\n\n").trim();
    const row = [];
    if (P.insta) row.push({ text: "📸 Instagram Follow", url: P.insta });
    if (P.yt) row.push({ text: "▶️ YouTube Subscribe", url: P.yt });
    const rows = [row, P.web ? [{ text: "🌐 Website: Free tools", url: P.web }] : []].filter(r => r.length);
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
    const text = t.replace(/\{day\}/g, day).replace(/\{date\}/g, shortDate(next)).replace(/\{name\}/g, name);
    for (const ch of chats) report(ch, await msg(ch, text));
  }
  lines.unshift(`${day} (${shortDate(next)}): ${name}`);
  return true;
}

if (job === "find_me") { await findMe(); process.exit(0); }
let H = null;
if (["market_poll", "day_poll", "holiday_notice", "check"].includes(job)) {
  H = await loadHolidays();
  const w = yearWarn(H); if (w) lines.push(w);
}
if (["market_poll", "day_poll"].includes(job) && H.map.has(todayIST())) await stop(`Aaj ${todayIST()} market chhutti hai (${H.map.get(todayIST())}), poll nahi bheja.`, true);
// GitHub tay waqt wale kaam der se bhi chalata hai. Market khulne (9:15) ke baad "Market Open" poll bekaar hai,
// isliye apne aap wala run tab nahi bhejega. Haath se (Run workflow) chalao toh phir bhi chala jayega.
const minsIST = () => { const [h, m] = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour12: false }).split(":").map(Number); return h * 60 + m; };
if (job === "market_poll" && process.env.SCHEDULE && !process.env.FAKE_TODAY && minsIST() >= 9 * 60 + 15)
  await stop(`GitHub ne der se chalaya (${nowIST()}), market khul chuka hai, isliye poll nahi bheja.`, true);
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
if (job === "check") await notify(`🔎 Check ${nowIST()}: ${failed ? "❌ kuch gadbad, GitHub log dekho" : "✅ bot aur dono channel theek"}\n🏖 Holiday list: ${H.source}${lines.length ? "\n" + lines.join("\n") : ""}`);
else await notify(`${failed ? "❌" : "✅"} ${nowIST()} ${JOB_NAME[job]} ${failed ? "mein gadbad" : "chali gayi"}\n${lines.join("\n")}${failed ? "\n\nGitHub Actions mein log dekho." : ""}`);
if (failed) process.exit(1);
