// index.html ke <bot> ... </bot> hisse + worker.src.js → worker.js
import { readFileSync, writeFileSync } from "node:fs";
const at = p => new URL(p, import.meta.url), read = p => readFileSync(at(p), "utf8").replace(/\r\n/g, "\n");
const parts = [...read("../index.html").matchAll(/^ *\/\/ <bot>\n([\s\S]*?)^ *\/\/ <\/bot>\n/gm)].map(m => m[1].replace(/^ {2}/gm, ""));
if (parts.length !== 11) throw new Error("index.html mein <bot> hisse: " + parts.length);
const out = read("worker.src.js").replace("/*SHARED*/", () => "// ===== index.html se (saajha) =====\n" + parts.join("\n") + "// ===== saajha khatam =====");
if (process.argv[2] === "--check") { if (read("worker.js") !== out) { console.error("worker.js purani hai: node bot/build.mjs chalao"); process.exit(1); } }
else writeFileSync(at("worker.js"), out);
