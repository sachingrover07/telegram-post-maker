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
const unxml = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
export async function ytVideos(id) {
  const b = await get("https://www.youtube.com/feeds/videos.xml?channel_id=" + id); if (!b) return null;
  return [...b.toString("utf8").matchAll(/<entry>[\s\S]*?<\/entry>/g)].map(([e]) => ({
    id: e.match(/<yt:videoId>([\w-]+)</)?.[1], title: unxml(e.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "").trim(),
    link: e.match(/<link rel="alternate" href="([^"]+)"/)?.[1], at: Date.parse(e.match(/<published>([^<]+)</)?.[1]) })).filter(v => v.id && v.link && v.title && v.at);
}
