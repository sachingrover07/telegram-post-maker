// NSE ki official list se stocks.json banata hai (app ki stock search isi se chalti hai).
// Chalao: node auto/update-stocks.mjs   |   Roz apne aap: .github/workflows/update-stocks.yml
import { writeFileSync } from "node:fs";

const BASE = "https://nsearchives.nseindia.com/";
const OUT = new URL("../stocks.json", import.meta.url);

async function csv(path) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(BASE + path, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.text()).split(/\r?\n/).filter(l => l.trim()).map(l => l.split(",").map(x => x.trim().replace(/^"|"$/g, "")));
    } catch (e) {
      if (i === 3) throw new Error(`${path}: ${e.message}`);
      await new Promise(ok => setTimeout(ok, 5000 * i));
    }
  }
}
const okSym = s => /^[A-Z0-9][A-Z0-9&-]*$/.test(s || "");
const short = n => n.replace(/\s+/g, " ").replace(/\s*\b(Limited|Ltd)\b\.?$/i, "").trim();

const [main, sme, lots] = await Promise.all([
  csv("content/equities/EQUITY_L.csv"),
  csv("emerge/corporates/content/SME_EQUITY_L.csv"),
  csv("content/fo/fo_mktlots.csv"),
]);
const names = new Map();
for (const rows of [main, sme]) for (const [sym, name] of rows.slice(1))
  if (okSym(sym) && name && !names.has(sym)) names.set(sym, short(name));
// Index (NIFTY waghairah) stock list mein nahi hote, isliye yahan apne aap hat jate hain
const fo = [...new Set(lots.map(r => r[1]))].filter(s => names.has(s)).sort();

// Adhoori list aaye toh purani wali hi rehne do
if (main.length < 2000 || sme.length < 300 || fo.length < 150)
  throw new Error(`List adhoori lagti hai: main ${main.length}, SME ${sme.length}, F&O ${fo.length}`);

const all = [...names].sort((a, b) => (a[0] < b[0] ? -1 : 1));
writeFileSync(OUT, `{"fo":${JSON.stringify(fo)},\n"all":[\n${all.map(x => JSON.stringify(x)).join(",\n")}\n]}\n`);
console.log(`stocks.json: ${all.length} stocks, ${fo.length} F&O`);
