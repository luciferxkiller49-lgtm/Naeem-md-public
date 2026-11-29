const store = require('./store');
const { removeAndNotify, targetOf } = require('./removeNotice');
const deleteGuard = require('./deleteGuard');
const { warn, userOf } = require('./warnNotice');
const { MARKER } = require('./signature');
const { safeDelete } = require('./deleteQueue');

// Bot ke apne jawab (menu, channel link, group link waghera) par hamesha signature hota hai. Doosre bots ke antilink unhe delete na karein.
// EXEMPT_BOT_SIGNATURE=off se band (koi spammer signature copy kar le to is se bachne ke liye)
const EXEMPT_SIG = String(process.env.EXEMPT_BOT_SIGNATURE || 'on').toLowerCase() !== 'off';

const WHATSAPP_LINK_REGEX = /chat\.whatsapp\.com\/([0-9A-Za-z]{20,24})/i;
const ALL_LINK_REGEX = /(https?:\/\/[^\s]+)/i; // 'g' flag nahi: .test() ke saath wo agle message par galat jagah se dhoondhta hai

const warnings = new Map();

/**
 * Handle Antilink moderation for incoming message
 */
// Hamare linked bot numbers (Mongo ki instance:<number> settings), 5 minute ke cache ke saath
let botNums = new Set(); let botNumsAt = 0;
async function isKnownBotSender(jid) {
  const num = String(jid || '').split('@')[0].split(':')[0];
  if (!num) return false;
  if (Date.now() - botNumsAt > 5 * 60 * 1000) {
    botNumsAt = Date.now();
    try {
      const col = require('./store').collection;
      if (col) {
        const docs = await col.find({ _id: { $regex: /^instance:/ } }).toArray();
        botNums = new Set(docs.map((d) => String(d._id).slice('instance:'.length)));
      }
    } catch (e) { /* DB na ho to exemption nahi milta */ }
  }
  return botNums.has(num);
}

async function handleAntilink(sock, msg, from, sender, isGroup, isBotAdmin, isSenderAdmin) {
  if (!isGroup || isSenderAdmin) return false;      // group admin ka link kabhi delete nahi
  if (msg.key?.fromMe) return false;                 // bot ka apna (owner ka apna / bot ka apna jawab) kabhi delete nahi

  const groupSettings = await store.getGroupSettings(from);
  // mode: kick | warn | delete. Scope: sirf WhatsApp links ya har URL (antilinkAll).
  // (Purani setting antilink === 'all' = har URL + delete; usse yahin samjha jata hai. Ab 'all' mode ko kick/warn se nahi hatata.)
  let mode = groupSettings.antilink;
  let scopeAll = !!groupSettings.antilinkAll;
  if (!mode) return false;
  if (mode === 'all') { mode = 'delete'; scopeAll = true; }

  const text = msg.message?.conversation ||
               msg.message?.extendedTextMessage?.text ||
               msg.message?.imageMessage?.caption ||
               msg.message?.videoMessage?.caption || '';

  if (!text) return false;
  // Signature exemption sirf hamare apne linked bot numbers ke liye (pehle koi bhi member ka message bach jata tha)
  if (EXEMPT_SIG && text.includes(MARKER) && (await isKnownBotSender(msg.key?.participantAlt || sender))) return false;

  const hasLink = scopeAll ? ALL_LINK_REGEX.test(text) : WHATSAPP_LINK_REGEX.test(text);
  if (!hasLink) return false;

  if (!isBotAdmin) return false;
  // Ek hi server par is group mein kai bots hon to sirf pehla bot kaam karta hai (baqi ko wohi message milta hai)
  if (deleteGuard.has(msg.key.id)) return true;

  console.log(`[ANTILINK] link from ${sender} in ${from}: mode ${mode}${scopeAll ? ' (all urls)' : ''}`);

  // Kick mode: pehle member ko nikalo (delete ki qatar ka intezar nahi), phir uske messages delete
  if (mode === 'kick') {
    await removeAndNotify(sock, from, targetOf(msg, sender), 'group mein links bhejna mana hai').catch(() => {});
  }

  // Delete: per-group qatar + server ke error par dobara koshish (burst mein kuch messages reh jate the)
  const res = await safeDelete(sock, from, { remoteJid: from, fromMe: false, id: msg.key.id, participant: msg.key.participant || msg.key.participantAlt });
  if (res.ok) deleteGuard.mark(msg.key.id);
  else console.error(`[ANTILINK] delete fail ${msg.key.id}: ${res.error} (${res.attempts} koshish)`);

  if (mode === 'kick') return true; // member nikal diya gaya (ya nikal na saka to log mein hai)
  if (!res.ok) return false; // delete na hua to warning bhi nahi (message wahin rehta)

  if (mode === 'warn') {
    // warning ginti har bot ki apni (pehle sab bots ek hi ginti barhate the -> pehle hi link par kick)
    const userKey = `${userOf(sock.user?.id)}:${from}:${sender}`;
    const count = (warnings.get(userKey) || 0) + 1;
    if (count >= 3) {
      warnings.delete(userKey);
      await removeAndNotify(sock, from, targetOf(msg, sender), 'group mein baar baar links bhejna mana hai (3 warnings)');
    } else {
      warnings.set(userKey, count);
      await warn(sock, from, sender, `sending links is not allowed! (${count}/3)`);
    }
  } else {
    await warn(sock, from, sender, 'sending links is not allowed!');
  }
  return true;
}

module.exports = {
  handleAntilink
};
