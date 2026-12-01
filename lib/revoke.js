// Group status (story) delete karne ka madadgar.
//
// Masla: sendMessage(group, { delete: key }) group status par server accept kar leta hai (koi error nahi) lekin status wahin rehta hai.
// Bot ko apne revoke ka "asar" local taur par pata nahi chal sakta: Baileys bheje hue message ka apna "echo" khud upsert/update
// kar deta hai (is liye pehle wali "confirm" jhooti thi). Isliye ab:
//   • har tareeka (alag shakal ka revoke) bheja jata hai,
//   • sirf SERVER KA ERROR (ack) dekha jata hai — error aaye to wo tareeka "fail", warna "bheja gaya (asar group mein dekh kar pakka karein)",
//   • REVOKE_STRATEGY Config Var (default 'auto' = meta-standard + meta-wrapped; 'all' = sab) ya .delstory <tareeka> se tareeka chunna mumkin hai.
const crypto = require('crypto');
const gcTrace = require('./gcTrace');
const { normalizeKey } = require('./jid');
const sniff = require('./sniff');

const ACK_WAIT_MS = Math.max(600, parseInt(process.env.REVOKE_ACK_MS || '1500', 10));
const newId = () => `3EB0${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// gcdiag ke liye hisaab: har tareeke ki koshishen aur server ke errors
const stats = { revokes: 0, sent: 0, failed: 0, byStrategy: {} };
function bump(name, field, err) {
  const s = (stats.byStrategy[name] = stats.byStrategy[name] || { tries: 0, errors: {} });
  if (field) s[field] += 1;
  if (err) s.errors[err] = (s.errors[err] || 0) + 1;
}

const keyFor = (groupJid, key, remoteJid) => {
  // device-suffix hata kar; apne message mein participant hota hi nahi
  const k = normalizeKey({ fromMe: !!key.fromMe, participant: key.participant });
  return { remoteJid: remoteJid || groupJid, fromMe: k.fromMe, id: key.id, ...(k.participant ? { participant: k.participant } : {}) };
};
const wrap = (k) => ({ groupStatusMessageV2: { message: { protocolMessage: { key: k, type: 0 } } } });
const editAttr = (key) => (key.fromMe ? '7' : '8'); // 7 = bhejne wale ka revoke, 8 = admin ka revoke

// Asli group-status stanza mein <meta is_group_status="true"/> hota hai (.gcsniff se dekha); revoke mein bhi wohi lagakar aazmaate hain
const META = () => [{ tag: 'meta', attrs: { is_group_status: 'true' } }];
async function viaRelay(sock, groupJid, message, key, withAttr, withMeta) {
  const id = newId();
  await sock.relayMessage(groupJid, message, {
    messageId: id,
    ...(withAttr ? { additionalAttributes: { edit: editAttr(key) } } : {}),
    ...(withMeta ? { additionalNodes: META() } : {}),
  });
  return id;
}
const plainRevoke = (k) => ({ protocolMessage: { key: k, type: 0 } });

// Tareeqe (jis tarteeb se aazmaye jate hain). "standard" pehle ek hi tha jo status par asar nahi karta tha.
const STRATEGIES = [
  // Sab se mumkin: group-status wala <meta> + admin/sender revoke attribute (edit 8/7)
  { name: 'meta-standard', run: (sock, g, key) => viaRelay(sock, g, plainRevoke(keyFor(g, key)), key, true, true) },
  { name: 'meta-wrapped', run: (sock, g, key) => viaRelay(sock, g, wrap(keyFor(g, key)), key, true, true) },
  { name: 'wrapped', run: (sock, g, key) => viaRelay(sock, g, wrap(keyFor(g, key)), key, true) },
  { name: 'wrapped-noattr', run: (sock, g, key) => viaRelay(sock, g, wrap(keyFor(g, key)), key, false) },
  { name: 'broadcast-key', run: async (sock, g, key) => (await sock.sendMessage(g, { delete: keyFor(g, key, 'status@broadcast') }))?.key?.id || null },
  { name: 'wrapped-broadcast-key', run: (sock, g, key) => viaRelay(sock, g, wrap(keyFor(g, key, 'status@broadcast')), key, true) },
  { name: 'standard', run: async (sock, g, key) => (await sock.sendMessage(g, { delete: keyFor(g, key) }))?.key?.id || null },
  {
    name: 'standard-clean', // apne message ke key mein participant nahi hota
    when: (key) => !!key.fromMe && !!key.participant,
    run: async (sock, g, key) => { const k = keyFor(g, key); delete k.participant; return (await sock.sendMessage(g, { delete: k }))?.key?.id || null; },
  },
];
const NAMES = STRATEGIES.map((s) => s.name);
const AUTO = ['meta-standard', 'meta-wrapped'];

/** Server ke error-ack sunta hai (messages.update status ERROR) — sirf wo ids jo hum bataen */
function errorWatcher(sock) {
  const errors = new Map();
  const onUpdate = (updates) => {
    for (const u of updates || []) {
      const id = u?.key?.id;
      if (!id) continue;
      const params = u.update?.messageStubParameters;
      if (u.update?.status === 0 || (Array.isArray(params) && params.length)) errors.set(id, String(params?.[0] ?? 'server error'));
    }
  };
  sock.ev.on('messages.update', onUpdate);
  return {
    get: (id) => errors.get(id) || null,
    stop: () => { try { (sock.ev.off || sock.ev.removeListener).call(sock.ev, 'messages.update', onUpdate); } catch (e) {} },
  };
}

/**
 * Group status delete karo.
 *  strategy: undefined = REVOKE_STRATEGY env (default 'auto'), 'all' = sab tareeqe, ya ek tareeqe ka naam.
 * Wapas: { state: 'sent'|'failed', tried: ['wrapped: bheja', 'standard: server error 479', ...], error }
 *  sent   = kam az kam ek tareeqa bina server error ke gaya (asar group mein dekh kar pakka karein)
 *  failed = har tareeqe par server ka error ya exception
 */
async function revokeGroupStatus(sock, groupJid, key, { strategy } = {}) {
  stats.revokes += 1;
  // Default 'auto' = sirf 2 tareeqe jo asli status-stanza (.gcsniff se pakde hue <meta is_group_status>) jaise hain. 'all' (sab 7) sirf tajurbe ke liye
  // (server sab accept karta tha magar kuch nahi hota tha, aur ek status par bohot protocol messages account ke liye achhe nahi).
  const want = String(strategy || process.env.REVOKE_STRATEGY || 'auto').toLowerCase();
  let list = STRATEGIES.filter((s) => !s.when || s.when(key));
  if (want === 'auto') list = list.filter((s) => AUTO.includes(s.name));
  else if (want !== 'all') {
    const one = list.filter((s) => s.name === want);
    if (one.length) list = one;
  }

  const watcher = errorWatcher(sock);
  const sentIds = []; // { name, id }
  const tried = [];
  let lastError = null;
  try {
    for (const st of list) {
      bump(st.name, 'tries');
      try {
        const id = await st.run(sock, groupJid, key);
        sentIds.push({ name: st.name, id });
        if (id) sniff.markOurs(id);
        if (sniff.active()) sniff.add({ bot: String(sock.user?.id || '').split(':')[0].split('@')[0], kind: 'ours-revoke', strategy: st.name, remote: sniff.shortJid(groupJid), id, revokedKey: { ...key, remoteJid: sniff.shortJid(key.remoteJid), participant: sniff.shortJid(key.participant) } });
      } catch (e) {
        lastError = e.message;
        bump(st.name, null, `exc:${String(e.message).slice(0, 24)}`);
        tried.push(`${st.name}: exception ${e.message}`);
      }
      await sleep(150);
    }
    if (sentIds.length) await sleep(ACK_WAIT_MS); // server ke error ack ka intezar (sab ke liye ek hi baar)
  } finally {
    watcher.stop();
  }

  let okCount = 0;
  for (const s of sentIds) {
    const err = s.id ? watcher.get(s.id) : null;
    if (err) { lastError = err; bump(s.name, null, err); tried.push(`${s.name}: server error ${err}`); }
    else { okCount += 1; tried.push(`${s.name}: bheja`); }
  }

  const state = okCount ? 'sent' : 'failed';
  stats[state] += 1;
  gcTrace.add({ kind: 'revoke', group: groupJid, result: `delete ${state === 'sent' ? 'bheja (asar group mein dekhein)' : 'FAIL'} — ${tried.join(' | ')}` });
  return { state, error: lastError, tried };
}

module.exports = { revokeGroupStatus, stats, STRATEGIES, NAMES, AUTO };
