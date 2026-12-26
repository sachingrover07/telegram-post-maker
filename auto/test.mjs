// node auto/test.mjs : quiz aur seekh ki list Telegram ki had mein hai ya nahi
import assert from "node:assert/strict";
import { QUIZ, SEEKH } from "./content.mjs";
QUIZ.forEach(([qh, qp, o, ok, eh, ep], i) => {
  for (const q of [qh, qp]) assert(q && q.length <= 270, "sawaal " + i);
  for (const l of Array.isArray(o) ? [o] : [o.hi, o.pa]) { assert.equal(l.length, 4, "options " + i); assert.equal(new Set(l).size, 4); assert(l.every(x => x.length <= 100)); }
  assert(ok >= 0 && ok < 4); for (const e of [eh, ep]) assert(e && e.length <= 200, `wajah ${i}: ${e.length}`);
});
SEEKH.forEach(([w, h, p], i) => assert(w && h.includes("💡") && p.includes("💡"), "seekh " + i));
console.log(`✓ ${QUIZ.length} quiz, ${SEEKH.length} seekh theek`);
