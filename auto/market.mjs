// NSE / BSE / Yahoo ka din ke ant wala data. Kuch na mile toh null, galat number kabhi nahi.
import { inflateRawSync } from "node:zlib";
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36" };
const NSE = "https://nsearchives.nseindia.com/";
async function get(url, headers = {}) {
  for (let i = 1; ; i++) try {
    const r = await fetch(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(30000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error("HTTP " + r.status);
    return Buffer.from(await r.arrayBuffer());
  } catch (e) { if (i === 3) { console.log(`Data nahi mila: ${url.split("/").pop()} (${e.message})`); return null; } await new Promise(ok => setTimeout(ok, 3000 * i)); }
}
const rows = buf => buf.toString("utf8").split(/\r?\n/).filter(l => l.trim()).map(l => l.split(",").map(x => x.trim()));
const num = s => { const n = Number(s); return s !== "" && Number.isFinite(n) ? n : null; };
const dmy = d => d.slice(8, 10) + d.slice(5, 7) + d.slice(0, 4);

// Index: { NIFTY: { close, chg, pct, high, low } ... }
export async function indices(day) {
  const b = await get(`${NSE}content/indices/ind_close_all_${dmy(day)}.csv`); if (!b) return null;
  const want = { "nifty 50": "NIFTY", "nifty bank": "BANKNIFTY", "india vix": "VIX", "nifty it": "IT", "nifty auto": "Auto", "nifty fmcg": "FMCG", "nifty metal": "Metal",
    "nifty pharma": "Pharma", "nifty realty": "Realty", "nifty psu bank": "PSU Bank", "nifty media": "Media", "nifty energy": "Energy" }, out = {};
  for (const r of rows(b).slice(1)) {
    const k = want[r[0].toLowerCase()]; if (!k) continue;
    if (r[1] !== `${day.slice(8, 10)}-${day.slice(5, 7)}-${day.slice(0, 4)}`) return null;
    out[k] = { high: num(r[3]), low: num(r[4]), close: num(r[5]), chg: num(r[6]), pct: num(r[7]) };
  }
  const ok = x => x && [x.close, x.chg, x.pct].every(v => v !== null);
  if (!ok(out.NIFTY) || !ok(out.BANKNIFTY)) return null;
  const bse = await sensex(day); if (bse) out.SENSEX = bse;
  return out;
}
async function sensex(day) {
  const b = await get("https://query1.finance.yahoo.com/v8/finance/chart/%5EBSESN?interval=1d&range=1mo"); if (!b) return null;
  try {
    const r = JSON.parse(b).chart.result[0], c = r.indicators.quote[0].close;
    const i = r.timestamp.findIndex(t => new Date(t * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) === day);
    if (i < 1 || !c[i] || !c[i - 1]) return null;
    return { close: c[i], chg: c[i] - c[i - 1], pct: (c[i] / c[i - 1] - 1) * 100 };
  } catch { return null; }
}
// NIFTY 50 ke shares: [{ sym, close, pct }] sabse upar wala pehle
export async function movers(day) {
  const [l, b] = await Promise.all([get(NSE + "content/indices/ind_nifty50list.csv"), get(`${NSE}products/content/sec_bhavdata_full_${dmy(day)}.csv`)]);
  if (!l || !b) return null;
  const set = new Set(rows(l).slice(1).map(r => r[2])), out = [];
  for (const r of rows(b).slice(1)) if (r[1] === "EQ" && set.has(r[0])) {
    const p = num(r[3]), c = num(r[8]); if (p && c) out.push({ sym: r[0], close: c, pct: (c / p - 1) * 100 });
  }
  return out.length >= 45 ? out.sort((a, b) => b.pct - a.pct) : null;
}
function unzipFirst(z) {
  const e = z.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])), c = z.readUInt32LE(e + 16), size = z.readUInt32LE(c + 20), h = z.readUInt32LE(c + 42);
  const at = h + 30 + z.readUInt16LE(h + 26) + z.readUInt16LE(h + 28), raw = z.subarray(at, at + size);
  return z.readUInt16LE(c + 10) === 0 ? raw : inflateRawSync(raw);
}
// Exchange ki asli F&O file se expiry ki tareekhein (chhutti ho toh wahan pehle se badli hoti hain)
export async function expiries(day) {
  const ymd = day.replace(/-/g, ""), out = {};
  const read = (buf, names) => {
    const t = rows(buf), H = t[0], s = H.indexOf("TckrSymb"), x = H.indexOf("XpryDt"), k = H.indexOf("FinInstrmTp");
    for (const r of t.slice(1)) if (r[k] === "IDO" && names.includes(r[s])) (out[r[s]] ||= new Set()).add(r[x]);
  };
  const [n, b] = await Promise.all([get(`${NSE}content/fo/BhavCopy_NSE_FO_0_0_0_${ymd}_F_0000.csv.zip`),
    get(`https://www.bseindia.com/download/Bhavcopy/Derivative/BhavCopy_BSE_FO_0_0_0_${ymd}_F_0000.CSV`, { Referer: "https://www.bseindia.com/" })]);
  try { if (n) read(unzipFirst(n), ["NIFTY", "BANKNIFTY"]); } catch (e) { console.log("NSE expiry: " + e.message); }
  try { if (b) read(b, ["SENSEX"]); } catch (e) { console.log("BSE expiry: " + e.message); }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v].sort()]));
}
// ================= Subah ke post ka extra data =================
// Har cheez tabhi milti hai jab taazi ho. Purani ya adhoori ho toh null, aur post mein woh line nahi aati.
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// "24-Dec-2026 06:58:10" → "2026-12-24"
const isoDay = s => { const x = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(s || ""), i = x ? MON.indexOf(x[2].toLowerCase()) : -1; return i < 0 ? null : `${x[3]}-${String(i + 1).padStart(2, "0")}-${x[1].padStart(2, "0")}`; };
const val = v => v === null || v === undefined || String(v).trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const dayIn = (sec, timeZone) => new Date(sec * 1000).toLocaleDateString("en-CA", { timeZone });

// NSE ki API: pehle page se cookie, phir data. nseindia.com ab nseindia.in par bhejta hai, isliye pehle wahi
export async function nseApi(path) {
  let err;
  for (const base of ["https://www.nseindia.in", "https://www.nseindia.com"]) try {
    const page = base + "/resources/exchange-communication-holidays", h = { ...UA, "Accept-Language": "en-US,en;q=0.9" };
    const home = await fetch(page, { headers: { ...h, Accept: "text/html" }, signal: AbortSignal.timeout(15000) });
    const cookie = home.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
    const r = await fetch(base + "/api/" + path, { headers: { ...h, Accept: "application/json", Referer: page, cookie }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } catch (e) { err = e; }
  throw err;
}
// Nayi list jis saal ki hai, us saal ki purani hatao; baaki saal rehne do
export function mergeHolidays(saved, fresh) {
  const years = new Set(fresh.map(h => h.date.slice(0, 4)));
  return [...saved.filter(h => !years.has(h.date.slice(0, 4))), ...fresh].sort((a, b) => a.date.localeCompare(b.date));
}
// GIFT Nifty: sabse paas wali expiry ka future, sirf aaj ka bhaav
export function pickGift(list, today) {
  const c = (list || []).filter(x => x.SYMBOL === "NIFTY" && x.INSTRUMENTTYPE === "FUTIDX" && isoDay(x.TIMESTMP) === today && isoDay(x.EXPIRYDATE) >= today)
    .sort((a, b) => isoDay(a.EXPIRYDATE).localeCompare(isoDay(b.EXPIRYDATE)))[0];
  if (!c) return null;
  const o = { close: val(c.LASTPRICE), chg: val(c.DAYCHANGE), pct: val(c.PERCHANGE) };
  return o.close > 0 && o.chg !== null && o.pct !== null ? o : null;
}
export async function giftNifty(today) {
  const b = await get("https://www.nseix.com/api/market-rate?type=derivatives");
  try { const g = b && pickGift(JSON.parse(b).data, today); if (g) return g; } catch (e) { console.log("GIFT Nifty: " + e.message); }
  try { return pickGift([(await nseApi("marketStatus")).giftnifty].filter(Boolean), today); } catch (e) { console.log("GIFT Nifty (NSE): " + e.message); return null; }
}
// FII/DII cash market, ₹ crore: sirf pichhle trading din (day) ka
export function pickFii(list, day) {
  const f = rx => { const x = (Array.isArray(list) ? list : []).find(r => rx.test(r.category) && isoDay(r.date) === day); return x ? val(x.netValue) : null; };
  const o = { fii: f(/^FII/i), dii: f(/^DII/i) };
  return o.fii === null || o.dii === null ? null : o;
}
export async function fiiDii(day) {
  try { return pickFii(await nseApi("fiidiiTradeReact"), day); } catch (e) { console.log("FII/DII: " + e.message); return null; }
}
// Yahoo: { close, chg, pct, day (us desh ki tareekh), dayIST }
export function pickYahoo(json) {
  const m = json?.chart?.result?.[0]?.meta, close = val(m?.regularMarketPrice), pct = val(m?.regularMarketChangePercent);
  if (!(close > 0) || pct === null || Math.abs(pct) > 25 || !m.regularMarketTime) return null;
  return { close, pct, chg: close - close / (1 + pct / 100), day: dayIn(m.regularMarketTime, m.exchangeTimezoneName), dayIST: dayIn(m.regularMarketTime, "Asia/Kolkata") };
}
async function yahoo(sym) {
  const b = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`);
  try { return b && pickYahoo(JSON.parse(b)); } catch (e) { console.log(sym + ": " + e.message); return null; }
}
// US: aakhri band hua session (tareekh saath). Asia aur crude: sirf aaj ka chalta bhaav
export function sortWorld(q, today) {
  const us = ["Dow Jones", "S&P 500", "Nasdaq"].filter(k => q[k]), day = us.map(k => q[k].day).sort().at(-1);
  const old = day ? (Date.parse(today) - Date.parse(day)) / 864e5 : 99;
  return { us: old >= 1 && old <= 5 ? { day, list: us.filter(k => q[k].day === day).map(k => [k, q[k]]) } : null,
    asia: ["Nikkei", "Hang Seng", "Kospi"].filter(k => q[k] && q[k].day === today).map(k => [k, q[k]]),
    crude: q.crude && q.crude.dayIST === today ? q.crude : null };
}
export async function world(today) {
  const S = { "Dow Jones": "^DJI", "S&P 500": "^GSPC", Nasdaq: "^IXIC", Nikkei: "^N225", "Hang Seng": "^HSI", Kospi: "^KS11", crude: "BZ=F" };
  return sortWorld(Object.fromEntries(await Promise.all(Object.entries(S).map(async ([k, s]) => [k, await yahoo(s)]))), today);
}

const unxml = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
export async function ytVideos(id) {
  const b = await get("https://www.youtube.com/feeds/videos.xml?channel_id=" + id); if (!b) return null;
  return [...b.toString("utf8").matchAll(/<entry>[\s\S]*?<\/entry>/g)].map(([e]) => ({
    id: e.match(/<yt:videoId>([\w-]+)</)?.[1], title: unxml(e.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "").trim(),
    link: e.match(/<link rel="alternate" href="([^"]+)"/)?.[1], at: Date.parse(e.match(/<published>([^<]+)</)?.[1]) })).filter(v => v.id && v.link && v.title && v.at);
}
