// node auto/test.mjs : quiz aur seekh ki list Telegram ki had mein hai ya nahi
import assert from "node:assert/strict";
import { QUIZ, SEEKH, BOOKS, QUIZ_BOOK, SEEKH_BOOK } from "./content.mjs";
import { pickGift, pickFii, pickYahoo, sortWorld, mergeHolidays } from "./market.mjs";
QUIZ.forEach(([qh, qp, o, ok, eh, ep], i) => {
  for (const q of [qh, qp]) assert(q && q.length <= 270, "sawaal " + i);
  for (const l of Array.isArray(o) ? [o] : [o.hi, o.pa]) { assert.equal(l.length, 4, "options " + i); assert.equal(new Set(l).size, 4); assert(l.every(x => x.length <= 100)); }
  assert(ok >= 0 && ok < 4); for (const e of [eh, ep]) assert(e && e.length <= 200, `wajah ${i}: ${e.length}`);
});
SEEKH.forEach(([w, h, p], i) => assert(w && h.includes("💡") && p.includes("💡"), "seekh " + i));
console.log(`✓ ${QUIZ.length} quiz, ${SEEKH.length} seekh theek`);

// Subah ka extra data: purana ya adhoora ho toh null
const G = (e, t, p = "25397.50") => ({ SYMBOL: "NIFTY", INSTRUMENTTYPE: "FUTIDX", EXPIRYDATE: e, LASTPRICE: p, DAYCHANGE: "-49.50", PERCHANGE: "-.19", TIMESTMP: t });
const two = [G("25-Jan-2027", "28-Dec-2026 07:00:00", "25533.50"), G("29-Dec-2026", "28-Dec-2026 07:00:00")];
assert.deepEqual(pickGift(two, "2026-12-28"), { close: 25397.5, chg: -49.5, pct: -0.19 });
assert.equal(pickGift(two, "2026-12-29"), null);                          // kal ka bhaav
assert.equal(pickGift([G("29-Dec-2026", "28-Dec-2026 07:00", "")], "2026-12-28"), null);
assert.equal(pickGift(undefined, "2026-12-28"), null);
const F = [{ category: "DII", date: "24-Dec-2026", netValue: "2211.2" }, { category: "FII/FPI", date: "24-Dec-2026", netValue: "-1855.15" }];
assert.deepEqual(pickFii(F, "2026-12-24"), { fii: -1855.15, dii: 2211.2 });
assert.equal(pickFii(F, "2026-12-28"), null); assert.equal(pickFii(F.slice(1), "2026-12-24"), null); assert.equal(pickFii({}, "2026-12-24"), null);
const Y = (p, c, t, z) => pickYahoo({ chart: { result: [{ meta: { regularMarketPrice: p, regularMarketChangePercent: c, regularMarketTime: t, exchangeTimezoneName: z } }] } });
const dow = Y(50539.15, 0.864, 1798138251, "America/New_York");
assert.equal(dow.day, "2026-12-24"); assert(Math.abs(dow.chg - 432.9) < 0.5);
assert.equal(Y(100, null, 1798138251, "Asia/Tokyo"), null); assert.equal(pickYahoo({}), null);
const nk = Y(60245.04, -0.611, 1798181103, "Asia/Tokyo"), q = { "Dow Jones": dow, Nikkei: nk, crude: Y(87.94, -0.317, 1798137817, "America/New_York") };
assert.equal(sortWorld(q, "2026-12-28").us.day, "2026-12-24"); assert.equal(sortWorld(q, "2026-12-28").asia.length, 0); assert.equal(sortWorld(q, "2026-12-28").crude, null);
assert.equal(sortWorld(q, "2026-12-25").asia.length, 1); assert.equal(sortWorld(q, "2026-12-31").us, null); assert.equal(sortWorld({}, "2026-12-28").us, null);
console.log("✓ Subah ka data: taaza aata hai, purana chhoot jata hai");
const hd = (date, name = "x") => ({ date, name });
assert.deepEqual(mergeHolidays([hd("2026-01-26"), hd("2026-03-03")], [hd("2027-01-26")]).map(h => h.date), ["2026-01-26", "2026-03-03", "2027-01-26"]);
assert.deepEqual(mergeHolidays([hd("2026-01-26"), hd("2026-03-03")], [hd("2026-03-04")]).map(h => h.date), ["2026-03-04"]);
console.log("✓ Chhutti ki list: naya saal judta hai, usi saal ki purani badalti hai");
assert.equal(QUIZ_BOOK.length, QUIZ.length); assert.equal(SEEKH_BOOK.length, SEEKH.length); assert([...QUIZ_BOOK, ...SEEKH_BOOK].every(n => BOOKS[n]));
console.log("✓ Har quiz aur seekh ki book tay hai");
