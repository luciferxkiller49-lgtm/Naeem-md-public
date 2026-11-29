// Group status (story) delete karne ka madadgar — kai tareeke aazmata hai aur har ek ka asar CHECK karta hai.
//
// Masla: sendMessage(group, { delete: key }) group status par "kamyab" dikhta tha (koi error nahi) lekin status wahin rehta tha.
// Ab: pehla tareeka -> WhatsApp ke jawab/event se confirm karte hain. Confirm na ho (ya server error de) to agla tareeka.
// Confirm ka matlab: bot ko "ye message revoke ho gaya" ki khabar mili (messages.delete / messages.update / revoke message).
// Confirm na milna = pakka nahi ke delete nahi hua (kuch surat mein WhatsApp bot ko khabar nahi deta), is liye result
// "confirmed" aur "sent" (bheja, confirm nahi) alag rakhe gaye hain.
const crypto = require('crypto');
const gcTrace = require('./gcTrace');

const WAIT_MS = Math.max(1500, parseInt(process.env.REVOKE_CONFIRM_MS || '4000', 10));
const newId = () => `3EB0${crypto.randomBytes(8).toString('hex').toUpperCase()}`;

// gcdiag ke liye: kaun sa tareeka kitni baar chala/confirm hua/kis error par fail
const stats = { revokes: 0, confirmed: 0, sent: 0, failed: 0, byStrategy: {} };
let preferred = null; // jis tareeke se aakhri baar confirm mila

function bump(name, field, extra) {
  const s = (stats.byStrategy[name] = stats.byStrategy[name] || { tries: 0, confirmed: 0, errors: {} });
  if (field) s[field] += 1;
  if (extra) s.errors[extra] = (s.errors[extra] || 0) + 1;
}

const baseKey = (groupJid, key) => ({
  remoteJid: groupJid,
  fromMe: !!key.fromMe,
  id: key.id,
  ...(key.participant ? { participant: key.participant } : {}),
});

const STRATEGIES = [
  {
    name: 'standard',
    // Aam delete (admin ho to Baileys khud admin-revoke lagata hai)
    run: async (sock, groupJid, key) => {
      const sent = await sock.sendMessage(groupJid, { delete: baseKey(groupJid, key) });
      return sent?.key?.id || null;
    },
  },
  {
    name: 'standard-clean',
    // Apne bheje hue message ke key mein participant nahi hota — wo hata kar
    when: (key) => !!key.fromMe && !!key.participant,
    run: async (sock, groupJid, key) => {
      const k = baseKey(groupJid, key);
      delete k.participant;
      const sent = await sock.sendMessage(groupJid, { delete: k });
      return sent?.key?.id || null;
    },
  },
  {
    name: 'wrapped',
    // Group status ka post groupStatusMessageV2 ke andar lipta hota hai — revoke bhi usi tarah lipta hua
    run: async (sock, groupJid, key) => {
      const id = newId();
      await sock.relayMessage(
        groupJid,
        { groupStatusMessageV2: { message: { protocolMessage: { key: baseKey(groupJid, key), type: 0 } } } },
        { messageId: id, additionalAttributes: { edit: key.fromMe ? '7' : '8' } }
      );
      return id;
    },
  },
];

/** Sunta hai: target message ka revoke hona (confirm) ya revoke message par server ka error. Wapas { done, stop } */
function watch(sock, targetId, ms) {
  let resolveFn;
  let revokeId = null;
  let settled = false;
  const finish = (v) => { if (settled) return; settled = true; clearTimeout(timer); detach(); resolveFn(v); };

  const onDelete = (ev) => {
    if ((ev?.keys || []).some((k) => k?.id === targetId)) finish({ confirmed: true, via: 'messages.delete' });
  };
  const onUpdate = (updates) => {
    for (const u of updates || []) {
      const id = u?.key?.id;
      if (id === targetId && (u.update?.messageStubType === 1 || u.update?.message === null)) { finish({ confirmed: true, via: 'messages.update' }); return; }
      if (revokeId && id === revokeId) {
        const params = u.update?.messageStubParameters;
        if (u.update?.status === 0 || (Array.isArray(params) && params.length)) { finish({ error: String(params?.[0] ?? 'server error') }); return; }
      }
    }
  };
  const onUpsert = (ev) => {
    for (const m of ev?.messages || []) {
      const p = m?.message?.protocolMessage || m?.message?.groupStatusMessageV2?.message?.protocolMessage;
      if (p?.key?.id === targetId && (p.type === 0 || p.type === 'REVOKE')) { finish({ confirmed: true, via: 'revoke message mila' }); return; }
    }
  };
  const detach = () => {
    const off = sock.ev.off || sock.ev.removeListener;
    try { off.call(sock.ev, 'messages.delete', onDelete); off.call(sock.ev, 'messages.update', onUpdate); off.call(sock.ev, 'messages.upsert', onUpsert); } catch (e) {}
  };
  sock.ev.on('messages.delete', onDelete);
  sock.ev.on('messages.update', onUpdate);
  sock.ev.on('messages.upsert', onUpsert);
  const done = new Promise((r) => { resolveFn = r; });
  const timer = setTimeout(() => finish({ timeout: true }), ms);
  return { done, setRevokeId: (id) => { revokeId = id; }, stop: () => finish({ stopped: true }) };
}

/**
 * Group status delete karo.
 *  mode 'confirm' (default): tareeqe ek ek karke, har ek ko confirm karne ka intezar.
 *  mode 'fast': agar koi tareeka pehle confirm ho chuka hai to sirf wahi, warna sab tareeqe bina intezar ke bhej do
 *               (bulk .delstory mein har status par intezar na ho).
 * Wapas: { state: 'confirmed'|'sent'|'failed', via, error, tried:[...] }
 */
async function revokeGroupStatus(sock, groupJid, key, { mode = 'confirm' } = {}) {
  stats.revokes += 1;
  const list = STRATEGIES.filter((s) => !s.when || s.when(key));
  if (preferred) list.sort((a, b) => (a.name === preferred ? -1 : b.name === preferred ? 1 : 0));
  const tried = [];
  let lastError = null;
  let anySent = false;

  const fast = mode === 'fast';
  const runList = fast && preferred ? list.filter((s) => s.name === preferred) : list;

  for (const st of runList) {
    bump(st.name, 'tries');
    const w = fast ? null : watch(sock, key.id, WAIT_MS);
    try {
      const rid = await st.run(sock, groupJid, key);
      anySent = true;
      if (w && rid) w.setRevokeId(rid);
      if (!w) { tried.push(`${st.name}: bheja`); continue; }
      const r = await w.done;
      if (r.confirmed) {
        preferred = st.name;
        bump(st.name, 'confirmed');
        stats.confirmed += 1;
        tried.push(`${st.name}: CONFIRM (${r.via})`);
        gcTrace.add({ kind: 'revoke', group: groupJid, result: `delete confirm hua — tareeka: ${st.name} (${r.via})` });
        return { state: 'confirmed', via: st.name, tried };
      }
      if (r.error) { lastError = r.error; bump(st.name, null, r.error); tried.push(`${st.name}: server error ${r.error}`); }
      else tried.push(`${st.name}: confirm nahi mila`);
    } catch (e) {
      w?.stop();
      lastError = e.message;
      bump(st.name, null, `exc:${String(e.message).slice(0, 30)}`);
      tried.push(`${st.name}: exception ${e.message}`);
    }
  }

  const state = anySent && !(lastError && tried.every((t) => /error|exception/.test(t))) ? 'sent' : 'failed';
  stats[state === 'sent' ? 'sent' : 'failed'] += 1;
  gcTrace.add({ kind: 'revoke', group: groupJid, result: `delete ${state === 'sent' ? 'bheja par confirm nahi' : 'FAIL'} — ${tried.join(' | ')}` });
  return { state, error: lastError, tried };
}

module.exports = { revokeGroupStatus, stats, STRATEGIES };
