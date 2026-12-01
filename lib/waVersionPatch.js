// HOTFIX: har number par "Connection closed (reason: 405)" — WhatsApp ne connection ki shuruaat hi reject kar di.
// 405 ka sab se aam sabab: socket ko purana / ghalat / gayab WhatsApp-Web `version` milna.
//   • Baileys ka fetchLatestBaileysVersion() GitHub se list na la sake to chup chaap purana bundled version deta hai (throw nahi karta),
//     aur use 6 ghante cache karna 405 ko 6 ghante tak rok leta tha.
//   • Dashboard jaisi tabdeeli mein agar `version` pass karna hat jaye to bhi yehi hota hai.
//
// Ye file KISI aur file ko edit kiye bina kaam karti hai (bot.js / server.js / Procfile ko haath nahi lagati):
//   Heroku Config Var:   NODE_OPTIONS = --require ./lib/waVersionPatch.js
// Wapas hatane ke liye bas wo Config Var delete kar do.
//
// Kya karta hai:
//   1. Start par aur har 30 minute baad web.whatsapp.com se ASLI maujooda WhatsApp-Web version laata hai.
//   2. makeWASocket() ko lapet kar har naye socket mein wohi (taza) version daalta hai (chahe app ne koi aur diya ho ya na diya ho).
//   3. Kisi socket par 405 aaye to version foran dobara fetch (30s se zyada ke gap se).
'use strict';

const REFRESH_MS = 30 * 60 * 1000;
const MIN_FORCE_GAP_MS = 30 * 1000;
const tag = '[WA-VERSION]';

let real;
let resolved;
try {
  resolved = require.resolve('@whiskeysockets/baileys');
  real = require('@whiskeysockets/baileys');
} catch (e) {
  console.warn(`${tag} Baileys nahi mila, patch nahi laga:`, e.message);
}

if (real) {
  const realMake = real.default || real.makeWASocket;
  let current = null; // { v: [2,3000,N], t }
  let lastRefresh = 0;
  let refreshing = null;

  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  const refresh = (force) => {
    if (refreshing) return refreshing;
    if (!force && current && Date.now() - current.t < REFRESH_MS) return Promise.resolve(current.v);
    if (force && Date.now() - lastRefresh < MIN_FORCE_GAP_MS) return Promise.resolve(current && current.v);
    lastRefresh = Date.now();
    refreshing = (async () => {
      try {
        if (typeof real.fetchLatestWaWebVersion === 'function') {
          const r = await withTimeout(real.fetchLatestWaWebVersion({}), 10000);
          // isLatest === false => Baileys ne fetch fail hone par apna purana bundled version diya: use qubool nahi karte
          if (r && r.isLatest !== false && Array.isArray(r.version)) {
            const changed = !current || current.v.join('.') !== r.version.join('.');
            current = { v: r.version, t: Date.now() };
            if (changed) console.log(`${tag} maujooda WhatsApp-Web version: ${r.version.join('.')}`);
            return current.v;
          }
          console.warn(`${tag} taaza version nahi mila${r && r.error ? ` (${r.error.message || r.error})` : ''}; ${current ? 'pichla istemal ho raha hai' : 'app ka apna version chalega'}`);
        }
      } catch (e) {
        console.warn(`${tag} version fetch fail: ${e.message}`);
      }
      return current && current.v;
    })().finally(() => { refreshing = null; });
    return refreshing;
  };

  refresh(false);
  const iv = setInterval(() => refresh(false), REFRESH_MS);
  if (iv.unref) iv.unref();

  function patchedMake(config) {
    const cfg = config || {};
    const v = current && current.v;
    const sock = realMake(v ? { ...cfg, version: v } : cfg);
    try {
      sock.ev.on('connection.update', (u) => {
        const code = u && u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.output && u.lastDisconnect.error.output.statusCode;
        if (u && u.connection === 'close' && code === 405) {
          console.warn(`${tag} 405 aaya — WhatsApp-Web version dobara fetch kar raha hu`);
          refresh(true);
        }
      });
    } catch (e) { /* listener na lage to bhi socket chale */ }
    return sock;
  }

  if (typeof realMake === 'function') {
    require.cache[resolved].exports = new Proxy(real, {
      get(target, key, receiver) {
        if (key === 'default' || key === 'makeWASocket') return patchedMake;
        return Reflect.get(target, key, receiver);
      },
    });
    console.log(`${tag} patch laga (NODE_OPTIONS preload).`);
  }
}
