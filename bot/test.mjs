// Nakli Telegram + nakli D1 par test: node bot/test.mjs   (asli channel par kuch nahi jata)
// node bot/test.mjs --serve  → http://localhost:8787 par nakli server, app se jodkar dekhne ke liye
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import worker from "./worker.js";

const RD = Date; let off = 0;
const at = s => { off = RD.parse(s + ":00+05:30") - RD.now(); };
globalThis.Date = class extends RD { constructor(...a) { a.length ? super(...a) : super(RD.now() + off); } static now() { return RD.now() + off; } };

export function fakeD1() {
  const db = new DatabaseSync(":memory:");
  const mk = (q, a = []) => ({ bind: (...x) => mk(q, x),
    async run() { return { meta: { changes: Number(db.prepare(q).run(...a).changes) } }; },
    async first() { return db.prepare(q).get(...a) ?? null; }, async all() { return { results: db.prepare(q).all(...a) }; } });
  return { prepare: q => mk(q), batch: async l => { for (const x of l) await x.run(); } };
}
let sent = [], mid = 0, broken = false;
let quotes = {};   // nakla Yahoo: symbol → { p, t, prev, bars }
const serve = process.argv.includes("--serve"), realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  if (String(u).includes("yahoo")) {
    if (serve) return realFetch(u, o);
    const q = quotes[decodeURIComponent(String(u).match(/chart\/([^?]+)/)[1])]; if (!q) return new Response("", { status: 429 });
    return Response.json({ chart: { result: [{ meta: { regularMarketPrice: q.p, regularMarketTime: q.t, chartPreviousClose: q.prev }, timestamp: (q.bars || []).map(b => b[0]), indicators: { quote: [{ close: (q.bars || []).map(b => b[1]) }] } }] } });
  }
  const [, token, method] = String(u).match(/bot([^/]+)\/(\w+)$/), body = JSON.parse(o.body);
  await new Promise(r => setTimeout(r, 1));
  sent.push({ token, method, ...body });
  if (broken && token === "CH") return Response.json({ ok: false, description: "Bad Request: chat not found" });
  return Response.json({ ok: true, result: { message_id: ++mid, username: "fake_bot" } });
};
const env = { CONTROL_TOKEN: "CTL", CHANNEL_TOKEN: "CH", OWNER_ID: "42", DB: fakeD1() };
const B = "https://bot.test";
const sha = async t => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))).toString("hex").slice(0, 40);
const hook = await sha("hook:CTL"), app = await sha("app:CTL");
let uid = 0;
const post = (u, secret = hook) => worker.fetch(new Request(B + "/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": secret }, body: JSON.stringify(u) }), env);
const msg = (text, from = 42, id = ++uid) => post({ update_id: id, message: { text, from: { id: from }, chat: { id: from } } });
const tap = (data, from = 42) => post({ update_id: ++uid, callback_query: { id: "q", data, from: { id: from }, message: { message_id: 1 } } });
const sync = async (b, k = app) => { const r = await worker.fetch(new Request(B + "/sync", { method: "POST", headers: { Authorization: "Bearer " + k }, body: JSON.stringify(b) }), env); return { status: r.status, ...(await r.json()) }; };
const chan = () => sent.filter(x => x.token === "CH" && x.method === "sendMessage"), own = () => sent.filter(x => x.token === "CTL" && x.method === "sendMessage");
const btn = re => own().flatMap(x => (x.reply_markup?.inline_keyboard || []).flat()).filter(b => re.test(b.text)).at(-1)?.callback_data;
const run = async f => { sent = []; await f(); };
const go = async text => { await run(() => msg(text)); assert.equal(chan().length, 0, "pehle poochna chahiye: " + text); const s = btn(/Bhejo/); assert(s, "button nahi: " + text + " → " + own().at(-1)?.text); await run(() => tap(s)); return s; };

if (process.argv.includes("--serve")) {
  env.APP_ORIGIN = "http://localhost:8765";
  createServer(async (q, s) => {
    const c = []; for await (const x of q) c.push(x);
    if (q.url === "/_key") return s.end(app);
    if (q.url === "/_sent") return s.end(JSON.stringify(sent));
    if (q.url === "/_msg") { await msg(Buffer.concat(c).toString()); return s.end("ok"); }
    if (q.url === "/_tap") { const re = new RegExp(Buffer.concat(c).toString()); await tap(btn(re)); return s.end("ok"); }
    const r = await worker.fetch(new Request("http://localhost:8787" + q.url, { method: q.method, headers: q.headers, ...(c.length ? { body: Buffer.concat(c) } : {}) }), env);
    s.writeHead(r.status, Object.fromEntries(r.headers)); s.end(Buffer.from(await r.arrayBuffer()));
  }).listen(8787, "127.0.0.1");
} else {
  at("2026-12-24T11:00");
  // Suraksha
  await run(() => msg("T1", 99)); assert.equal(sent.length, 0);
  assert.equal((await post({ update_id: 9e6, message: { text: "/help", from: { id: 42 }, chat: { id: 42 } } }, "galat")).status, 403);
  await run(() => post({ update_id: 9e6 + 1, message: { text: "/help", from: { id: 42 }, chat: { id: -5 } } })); assert.equal(sent.length, 0);
  assert.equal((await sync({}, "x")).status, 401);
  const setup = await (await worker.fetch(new Request(B + "/setup"), env)).text(); assert.match(setup, /✅ Control bot/);
  assert.match(await (await worker.fetch(new Request(B + "/setup"), {})).text(), /baaki hai: CONTROL_TOKEN/);

  // Delta: pehle hi likha ho ya ATM se nikle (sirf preview dekho, bhejo nahi)
  const pv = async t => { await run(() => msg(t)); assert.equal(chan().length, 0); return own().map(x => x.text).join("\n"); };
  let p = await pv("nifty 26000 ce 60 delta 0.35"); assert.match(p, /Risk: ₹32 /); assert.match(p, /T1 ₹76\b[\s\S]*T2 ₹95\b[\s\S]*T3 ₹113\b/);
  assert.match(await pv("nifty 25800 ce 120 atm 25800"), /T3 ₹200[\s\S]*Risk: ₹80 /);
  p = await pv("nifty 26000 ce 60 atm 25800"); assert.match(p, /T1 ₹73\b/);
  assert.match(await pv("sensex 84800 pe 340 d 25"), /T1 ₹350[\s\S]*Risk: ₹310 /);
  assert.match(await pv("nifty 25800 ce 20"), /Risk: ₹10 /);
  assert.match(await pv("nifty 25800 ce 120 delta 0"), /Delta 0\.05/); assert.match(await pv("nifty 25000 ce 120 atm 25800"), /mel nahi/);
  // Live ATM
  assert.match(await pv("nifty 25800 ce 120"), /Live ATM nahi mila[\s\S]*Risk: ₹80 /);
  const sec = s => Date.parse(s + ":00+05:30") / 1000, spotOf = async (index, k = app) => { const r = await worker.fetch(new Request(B + "/spot", { method: "POST", headers: { Authorization: "Bearer " + k }, body: JSON.stringify({ index }) }), env); return { status: r.status, ...(await r.json()) }; };
  assert.equal((await spotOf("NIFTY", "x")).status, 401); assert.equal((await spotOf("KUCHBHI")).ok, false);
  quotes = { "^NSEI": { p: 25810, t: sec("2026-12-24T11:00"), prev: 25000, bars: [[sec("2026-12-24T10:43"), 25600], [sec("2026-12-24T10:44"), 25500], [sec("2026-12-24T10:50"), 25700]] }, "^BSESN": { p: 85000, t: sec("2026-12-24T10:45"), prev: 84000 } };
  assert.equal((await spotOf("NIFTY")).p, 25810);
  assert.equal((await spotOf("SENSEX")).p, Math.round(85000 * 25810 / 25500 * 100) / 100);   // 15 min purana + NIFTY ki chaal
  at("2026-12-24T11:00"); { const o = quotes; off += 20000;   // SENSEX 9:15:25 par: gap do baar na jude
    quotes = { "^NSEI": { ...o["^NSEI"], bars: [[sec("2026-12-24T09:15"), 25800]] }, "^BSESN": { p: 85000, t: sec("2026-12-24T09:15") + 25, prev: 84000 } };
    assert.equal((await spotOf("SENSEX")).p, Math.round(85000 * 25810 / 25800 * 100) / 100); quotes = o; off += 20000; }
  p = await pv("nifty 26000 ce 60"); assert.match(p, /Live ATM 25800/); assert.match(p, /T1 ₹73\b/);   // = "atm 25800" wala
  p = await pv("nifty 25800 ce 120"); assert.match(p, /delta 0\.50/); assert.match(p, /Risk: ₹80 /);
  assert.match(await pv("nifty 25000 ce 120"), /mel nahi khate/);
  at("2026-12-24T11:01"); quotes["^BSESN"].t = sec("2026-12-23T15:30");   // subah: SENSEX abhi kal ka
  assert.equal((await spotOf("SENSEX")).p, Math.round(85000 * 25810 / 25000 * 100) / 100);
  at("2026-12-24T11:02"); quotes["^NSEI"].t = sec("2026-12-23T15:30"); assert.match(await pv("nifty 26000 ce 60"), /Live ATM nahi mila/);
  quotes = {}; at("2026-12-24T11:00");
  // Nayi call: pehle preview, phir ek hi baar post
  const s = await go("Nifty 25800 ce 120");
  assert.deepEqual(chan().map(x => x.chat_id), ["@stockmarket2028", "@punjabi2028"]);
  assert(btn(/^SL ₹80 ❌$/));
  assert.match(chan()[0].text, /^<b>📊 NIFTY 25800 CE \| STUDY<\/b>\n⏰ 11:00 AM/); assert.match(chan()[0].text, /🎯T3 ₹200/);
  await run(() => tap(s)); assert.equal(chan().length, 0);
  // T1: seedha, reply mein; do tap ek saath = ek post; dobara wahi update_id = kuch nahi
  const t1 = btn(/^T1/) || `u:t1:${(await sync({})).log[0].id}`;
  await run(() => Promise.all([tap(t1), tap(t1)])); assert.equal(chan().length, 2); assert.match(chan()[0].text, /T1 DONE[\s\S]*SHARE karo/); assert.equal(chan()[0].reply_parameters.message_id > 0, true);
  let log = (await sync({})).log; assert.equal(log[0].hit, 1); assert.equal(log[0].moved, true);
  await run(async () => { await msg("t2", 42, 777); await msg("t2", 42, 777); }); assert.equal(chan().length, 2);
  // Baaki update pehle poochte hain
  await run(() => msg("sl on cost")); assert.equal(btn(/Bhejo/), undefined);   // T1 ke baad pehle se cost par
  // Doosri call: T1 kis ka?
  await go("sensex 84800 pe 340"); await run(() => msg("T1")); assert.equal(chan().length, 2, "sirf Sensex bachi, seedha");
  await go("Nifty 25900 PE 100"); await go("banknifty 59000 ce 300"); await run(() => msg("T1")); assert.equal(chan().length, 0); assert.match(own()[0].text, /kis call ka/);
  await run(() => msg("T1 25900")); assert.equal(chan().length, 2); assert.match(chan()[0].text, /25900 PE/);
  // Saare target, par doosri khuli hain → Profit booking nahi
  await run(() => msg("t3 25800")); assert.match(chan()[0].text, /ALL TARGETS[\s\S]*(exit|close)/); assert.equal(own().some(x => /PROFIT BOOKING/.test(x.text)), false);
  await go("sl 59000"); assert.match(chan()[0].text, /SL HIT/); await go("exit 84800"); assert.match(chan()[0].text, /EXIT/);
  await run(() => msg("t2 25900")); await run(() => msg("t3 25900")); assert.match(own().at(-1).text, /PROFIT BOOKING[\s\S]*Somvaar ko phir/);
  await go("no entry 25800"); assert.match(chan()[0].text, /NO ENTRY AGAIN/);
  await go("again nifty 25800 ce 110"); assert.match(chan()[0].text, /ENTRY AGAIN/); assert(chan()[0].reply_parameters);
  await go("wait"); await go("ab lo"); await go("wait"); assert.equal(chan().length, 2);
  await go("sl on cost"); assert.match(chan()[0].text, /SL ON COST/); await go("cost"); assert.match(chan()[0].text, /SL HIT AT COST/);
  // Stock
  await go("RELIANCE buy 2450 sl 2420 t 2480 2510 swing"); assert.match(chan()[0].text, /RELIANCE \| SWING[\s\S]*Holding/);
  await go("infy buy 1500.50 sl 1480 t 1520 1540.00 expiry"); assert.match(chan()[0].text, /INFY \| EXPIRY[\s\S]*₹1500\.50[\s\S]*T1 ₹1520\.00[\s\S]*T2 ₹1540\.00[\s\S]*SL: ₹1480\.00[\s\S]*Expiry: 29 Dec 2026/); await go("cancel infy");
  await go("adaniports 1840 ce buy 2.2 sl 0 t 4 5 7 expiry"); assert.match(chan()[0].text, /₹2\.20[\s\S]*SL: ₹0 \(poora/); assert(btn(/^SL ₹0 ❌$/)); await go("sl adaniports"); assert.match(chan()[0].text, /SL HIT[\s\S]*₹0: poora/);
  await go("tcs 4200 ce buy 45 sl 35 t 55"); assert.match(chan()[0].text, /TCS 4200 CE/);
  await run(() => msg("reliance buy 2450 sl 2500 t 2480")); assert.match(own()[0].text, /SL < Entry/);
  for (const bad of ["hello", "nifty 25800 120", "nifty 25800 ce", "nifty 84800 ce 100", "T1 99999"]) { await run(() => msg(bad)); assert.equal(btn(/Bhejo/), undefined, bad); assert.equal(chan().length, 0, bad); }
  await go("policy"); assert.match(chan()[0].text, /VIP group[\s\S]*ᴅɪsᴄʟᴀɪᴍᴇʀ[\s\S]*sᴇʙɪ/); at("2026-12-24T15:35"); await go("/close@x_bot"); assert.match(chan()[0].text, /MARKET CLOSED[\s\S]*25800/); at("2026-12-24T11:30");
  // Taiyaar post: jaisi hai waisi, "sl"/"t1" jaise shabd hon toh bhi update na samjhe
  const watch = "👀 STOCKS TO WATCH TODAY\n📅 22 December 2026\n\n🔹 Lupin\n🔹 HCL Tech\n\n📌 Ye stocks aaj focus me rahenge, levels ka wait karein.\n\n⚠️Educational purpose only.\nNot a buy/sell recommendation";
  const insider = "📊 INSIDER / PROMOTER ACTIVITY\n📅 22 December 2026\n\n🔴 PROMOTER SELLING\n\n1️⃣ Nazara Technologies – ₹350 Cr\n🔹 Mitter Infotech LLP sold 33.23 lakh shares @ ₹375 (~₹125 Cr)\n\n🔴 A & B <group>\n\n⚠️Educational purpose only.";
  for (const p of [watch, insider, "SL update\nNifty 25800 CE 120\nT1"]) {
    await go(p); assert.equal(chan().length, 2);
    assert.equal(chan()[0].text.replace(/<\/?b>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"), p);
  }
  await run(() => msg("a\nb\n" + "x".repeat(3900))); assert.equal(btn(/Bhejo/), undefined); assert.match(own()[0].text, /lambi/);
  // Channel fail ho toh call ka hit nahi badhta, dobara bhej sakte hain
  await go("Nifty 26000 CE 100"); broken = true; await run(() => msg("T1 26000")); assert.match(own().at(-1).text, /❌/); broken = false;
  await run(() => msg("T1 26000")); assert.match(chan()[0].text, /T1 DONE/);
  // 30 minute purana preview
  await run(() => msg("Nifty 26100 CE 100")); const old = btn(/Bhejo/); at("2026-12-24T12:10"); await run(() => tap(old)); assert.equal(chan().length, 0);
  // Sync: app ki call bot mein, dono taraf ke update jude rahen, delete dono jagah
  const rec = { id: "apprec1", at: Date.now(), day: "2026-12-24", call: { kind: "option", index: "NIFTY", opt: "CE", strike: "26200", entry: 80 }, text: "x", msgs: { "@a_test": 5 }, hit: 0, sl: false, cost: false, ups: [], u: Date.now() };
  await sync({ log: [rec], cfg: { W: { edu: "MERA DISCLAIMER", bold: false, footers: { "@a_test": "JOIN" } }, chats: ["@a_test"], stk: "e:🎉", hol: [] } });
  await run(() => msg("T1 26200")); assert.deepEqual(chan().map(x => x.chat_id), ["@a_test", "@a_test"]); assert.match(chan()[0].text, /MERA DISCLAIMER\n\nJOIN$/); assert.equal(chan()[0].parse_mode, undefined); assert.equal(chan()[0].reply_parameters.message_id, 5); assert.equal(chan()[1].text, "🎉");
  let j = await sync({ log: [{ ...rec, noentry: true, u: rec.u - 5, ups: [{ type: "noentry", msgs: { "@a_test": 9 } }] }] }), m = j.log.find(x => x.id === "apprec1");
  assert.equal(m.hit, 1); assert.equal(m.noentry, true); assert.equal(m.ups.length, 2);
  assert.equal(JSON.stringify((await sync({ log: j.log })).log), JSON.stringify(j.log), "dobara sync se kuch na badle");
  j = await sync({ deleted: ["apprec1"], log: [rec] }); assert(j.deleted.includes("apprec1")); assert(!j.log.some(x => x.id === "apprec1"));
  await run(() => msg("/app")); assert.equal(own().at(-1).text, `${B}#${app}`);
  // Tay waqt ki post
  const sch = async (b, k = app) => { const r = await worker.fetch(new Request(B + "/schedule", { method: "POST", headers: { Authorization: "Bearer " + k }, body: JSON.stringify(b) }), env); return { status: r.status, ...(await r.json()) }; };
  const tick = () => worker.scheduled({}, env), T = s => RD.parse(s + ":00+05:30");
  at("2026-12-28T08:00"); assert.equal((await sch({ op: "list" }, "x")).status, 401);
  assert.equal((await sch({ op: "add", id: "old1", at: T("2026-12-28T07:00"), chats: ["@a"], text: "x" })).ok, false);
  j = await sch({ op: "add", id: "post1", at: T("2026-12-28T09:00"), chats: ["@a_test"], text: "KAL KI POST\nline" }); assert.equal(j.list.length, 1); assert.equal(j.tick, 0);
  await run(tick); assert.equal(chan().length, 0); assert((await sch({ op: "list" })).tick > 0);
  at("2026-12-28T09:01"); await run(() => Promise.all([tick(), tick()])); assert.equal(chan().length, 1, "ek hi baar"); assert.match(chan()[0].text, /KAL KI POST/); assert.match(own().at(-1).text, /chali gayi/);
  await run(tick); assert.equal(chan().length, 0); assert.equal((await sch({ op: "list" })).list[0].st, 1); assert.equal((await sch({ op: "del", id: "post1" })).ok, false);
  await sch({ op: "add", id: "post2", at: T("2026-12-28T10:00"), chats: ["@a_test"], text: "DER" }); at("2026-12-28T11:30"); await run(tick); assert.equal(chan().length, 0, "bahut der"); assert.match(own()[0].text, /nahi bheji/);
  await sch({ op: "add", id: "post3", at: T("2026-12-28T12:00"), chats: ["@a_test"], text: "FAIL" }); at("2026-12-28T12:00"); broken = true; await run(tick); broken = false; assert.equal((await sch({ op: "list" })).list.find(x => x.id === "post3").st, 2);
  // Bot se: post → ⏰ → time → Hatao / bhejna
  const later = async when => { await run(() => msg("LATER POST\nek\ndo")); const l = btn(/Baad mein/); await tap(l); await run(() => msg(when)); };
  await later("11:00"); assert.match(own().at(-1).text, /nikal chuka/); await run(() => msg("kal 9:15")); assert.match(own().at(-1).text, /✅ Tue.*29 Dec.*9:15/i);
  await tap(btn(/Hatao/)); assert.equal((await sch({ op: "list" })).list.filter(x => !x.st).length, 0);
  await later("5/1 3:30 pm"); assert.match(own().at(-1).text, /5 Jan.*3:30/i); await run(() => msg("schedule")); assert.match(own()[0].text, /LATER POST/);
  at("2027-01-05T15:30"); await run(tick); assert.equal(chan().length, 1); assert.match(chan()[0].text, /LATER POST/);
  await run(() => msg("9:15")); assert.match(own().at(-1).text, /Samajh nahi aaya/); await run(() => msg("Nifty 25800 CE 120")); assert.equal(btn(/Baad mein/), undefined);
  // Brand ka naam kisi post mein nahi
  for (const p of ["Stock Market Guru Ji\nek\ndo", "ek\ndo\nt.me/stockmarketguruji07", "SP  Trader\nek\ndo"]) { await run(() => msg(p)); const s = btn(/Bhejo/); await run(() => tap(s)); assert.equal(chan().length, 0, p); assert.match(own().at(-1).text, /naam hai/); }
  assert.match((await sch({ op: "add", id: "naam1", at: Date.now() + 36e5, chats: ["@a_test"], text: "guruji" })).err, /naam hai/);
  console.log("✓ Saare test pass");
}
