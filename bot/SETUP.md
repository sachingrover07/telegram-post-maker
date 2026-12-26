# Telegram control bot: chalu karne ke steps (ek hi baar)

Token kisi ko na bhejein aur kisi file mein na likhein. Woh sirf Cloudflare ke **Secret** mein jaate hain.
Cloudflare ke button ke naam thode alag dikh sakte hain.

## 1. Naya control bot banao
1. Telegram mein **@BotFather** kholo, `/newbot` bhejo.
2. Naam: `SMG Post Control`. Username: jo khaali ho, aakhir mein `bot`.
3. Token mile toh sambhal kar rakho. Yeh **CONTROL_TOKEN** hai.
4. Naye bot ko kholo aur **Start** dabao.

Isse channel ka admin banane ki zaroorat nahi. Channel par post purana bot hi karega.

## 2. Cloudflare par database
1. dash.cloudflare.com → **Storage & databases** → **D1** → **Create database**.
2. Naam: `smg-post`. Bas itna hi, table bot khud banayega.

## 3. Cloudflare par Worker
1. **Workers & Pages** → **Create** → **Create Worker** (Hello World). Naam: `smg-post`. **Deploy**.
2. **Edit code** → purana sab hatao → `bot/worker.js` ka poora code paste karo → **Deploy**.
3. Worker ke **Settings** → **Variables and Secrets** → teen baar **Add**, type **Secret**:
   - `CONTROL_TOKEN`: step 1 wala naya token
   - `CHANNEL_TOKEN`: channel par post karne wale bot ka token (jo app mein dala hai)
   - `OWNER_ID`: aapki Telegram ID (wahi number jo SMG Inbox Worker mein `CHAT_ID` hai, ya @userinfobot se)
4. **Settings** → **Bindings** → **Add** → **D1 database** → Variable name `DB`, database `smg-post`.
5. **Deploy**.

## 3b. Schedule ke liye Cron Trigger
Worker ke **Settings** → **Trigger Events** (ya **Triggers**) → **Add** → **Cron Trigger** → `* * * * *` → **Add**.
Yeh na ho toh ⏰ schedule wali post nahi jayegi (app khud bata degi).

## 4. Jodo
1. Browser mein Worker ka link kholo, aakhir mein `/setup` lagakar. Do ✅ dikhne chahiye.
2. Control bot ko `/app` bhejo. Jo code mile use Post Maker app mein **🤖 Telegram se control** mein paste karke **Jodo** dabao.
3. Bot ko `/help` bhejo.

## Code badalne par
`index.html` mein post ka format badle toh `node bot/build.mjs` aur `node bot/test.mjs` chalao, phir nayi `worker.js` Cloudflare mein paste karo.
