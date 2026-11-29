// Group ki maloomat (participants/admin) ka cache — bot.js aur commands (jaise .gcstatus all) dono isi ko istemal karte hain,
// taake kisi bhi group mein bhejne se pehle cache waisa hi garam ho jaisa us group ke andar command chalane par hota hai.
const NodeCache = require('node-cache');

const groupMetaCache = new NodeCache({ stdTTL: 300, checkperiod: 120, useClones: false });
// FIX: pehle har message par alag groupMetadata call jati thi (busy group mein sab ek saath -> WhatsApp rate-limit ->
// fail -> bot admin nahi samajhta -> antilink/commands chup). Ab:
//  - ek waqt mein ek group ki ek hi call (baqi usi ka intezar karte hain)
//  - fail ho to aakhri achhi maloomat (stale) kuch der ke liye istemal hoti hai
//  - fail ka log (throttled) taake pata chale
const groupMetaInflight = new Map(); // "bot|group" -> promise
const groupMetaStale = new Map();    // group -> aakhri achhi meta
const groupMetaFailLog = new Map();  // group -> time
function getGroupMeta(sock, jid) {
  const cached = groupMetaCache.get(jid);
  if (cached) return Promise.resolve(cached);
  const k = `${sock.user?.id || ''}|${jid}`;
  if (groupMetaInflight.has(k)) return groupMetaInflight.get(k);
  const p = (async () => {
    try {
      const m = await sock.groupMetadata(jid);
      groupMetaCache.set(jid, m);
      groupMetaStale.set(jid, m);
      if (groupMetaStale.size > 500) groupMetaStale.delete(groupMetaStale.keys().next().value);
      return m;
    } catch (err) {
      const now = Date.now();
      if (now - (groupMetaFailLog.get(jid) || 0) > 60000) {
        groupMetaFailLog.set(jid, now);
        if (groupMetaFailLog.size > 500) groupMetaFailLog.delete(groupMetaFailLog.keys().next().value);
        console.warn(`[GROUPMETA] ${jid} ki maloomat nahi mil saki: ${err?.message || err}`);
      }
      const old = groupMetaStale.get(jid);
      if (old) { groupMetaCache.set(jid, old, 30); return old; } // 30s purani maloomat se kaam chalao, phir dobara koshish
      throw err;
    } finally {
      groupMetaInflight.delete(k);
    }
  })();
  groupMetaInflight.set(k, p);
  return p;
}

module.exports = { groupMetaCache, getGroupMeta };
