// Apne aap post: GitHub Actions isse time par chalata hai.
// Kaam: market_poll | promo | day_poll | check (kuch post nahi karta, sirf bot aur channels jaanchta hai)   (node auto/auto-post.mjs <kaam>)
// Token sirf GitHub Secret TELEGRAM_BOT_TOKEN se aata hai, kabhi print nahi hota.
import { readFileSync } from "node:fs";

const job = process.argv[2];
const cfg = JSON.parse(readFileSync(new URL("./schedule.json", import.meta.url), "utf8"));
const token = process.env.TELEGRAM_BOT_TOKEN || "";
const DRY = process.env.DRY_RUN === "1";

const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const stop = msg => { console.log(msg); process.exit(0); };

if (!["market_poll", "promo", "day_poll", "check"].includes(job)) { console.error("Kaam galat: " + job); process.exit(1); }
if (!cfg.enabled && job !== "check") stop("schedule.json mein enabled false hai, kuch nahi bheja.");
if (!token && !DRY) stop("TELEGRAM_BOT_TOKEN secret nahi mila, kuch nahi bheja.");
if (job === "market_poll" && (cfg.skipDates || []).includes(todayIST())) stop(`Aaj ${todayIST()} market chhutti hai, poll nahi bheja.`);
if (job === "promo" && (cfg.skipPromoDates || []).includes(todayIST())) stop(`Aaj ${todayIST()} promo band hai (skipPromoDates), kuch nahi bheja.`);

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
const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Pehli line bold, jaise page par
function html(text) {
  const lines = text.split("\n"), first = lines.findIndex(l => l.trim());
  return lines.map((l, i) => i === first ? `<b>${esc(l)}</b>` : esc(l)).join("\n");
}
const msg = (chat_id, text, extra = {}) => tg("sendMessage", { chat_id, text: html(text), parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });

let failed = 0;
const report = (ch, r) => { if (r.ok) console.log(`✓ ${ch}`); else { failed++; console.log(`✗ ${ch}: ${r.description || "Error"}`); } };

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
      .filter(l => !(/\{insta\}/.test(l) && !P.insta) && !(/\{yt\}/.test(l) && !P.yt))
      .join("\n").replace(/\{insta\}/g, P.insta || "").replace(/\{yt\}/g, P.yt || "").replace(/\n{3,}/g, "\n\n").trim();
    const row = [];
    if (P.insta) row.push({ text: "📸 Instagram Follow", url: P.insta });
    if (P.yt) row.push({ text: "▶️ YouTube Subscribe", url: P.yt });
    for (const ch of chats) report(ch, await msg(ch, t, row.length ? { reply_markup: { inline_keyboard: [row] } } : {}));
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

if (job === "check") await check();
else if (job === "market_poll") await sendPoll(cfg.polls.market);
else if (job === "day_poll") await sendPoll(cfg.polls.day);
else await sendPromo();
if (failed) process.exit(1);
