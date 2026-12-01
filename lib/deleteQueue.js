// Moderation ke deletes (antilink / antipic / antisticker ...) ek group mein EK ek karke, thore gap se, aur server ke error par retry ke saath.
//
// Pehle: ek group mein 4 link ek saath aaye to 4 deletes ek saath chalte the; WhatsApp kuch ko rate-limit/reject kar deta tha
// (kuch messages ghayab, kuch wahin) aur bot ko pata hi nahi chalta tha (sendMessage ka "kamyab" hona server ke error ack ka intezar nahi karta).
// Ab: per-group qatar + server ka error ack dekhna + 1-2 dobara koshish.
const GAP_MS = Math.max(0, parseInt(process.env.DELETE_GAP_MS || '300', 10));
const ACK_MS = Math.max(500, parseInt(process.env.DELETE_ACK_MS || '1200', 10));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tails = new Map(); // group -> aakhri kaam ka promise
const pending = new Map(); // group -> kitne kaam qatar mein

function enqueue(group, fn) {
  const prev = tails.get(group) || Promise.resolve();
  pending.set(group, (pending.get(group) || 0) + 1);
  const run = prev.catch(() => {}).then(async () => {
    try { return await fn(); } finally { await sleep(GAP_MS); }
  });
  const tail = run.catch(() => {});
  tails.set(group, tail);
  run.finally(() => {
    const n = (pending.get(group) || 1) - 1;
    if (n <= 0) { pending.delete(group); if (tails.get(group) === tail) tails.delete(group); } else pending.set(group, n);
  });
  return run;
}

function ackWatcher(sock) {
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

const RETRYABLE = /rate|overlimit|time.?out|closed|not.?connected|429|503|conflict|stream/i;

/**
 * Message delete (for everyone) — qatar + retry. Wapas { ok, error, attempts }.
 * ok = server ne error nahi diya (asli delete ka asar WhatsApp ke haath mein hai, lekin error ack ab pakda jata hai).
 */
function safeDelete(sock, group, rawKey, { maxAttempts = 3 } = {}) {
  const key = require('./jid').normalizeKey(rawKey);
  return enqueue(group, async () => {
    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const w = ackWatcher(sock);
      try {
        const sent = await sock.sendMessage(group, { delete: key });
        const id = sent?.key?.id;
        if (id) await sleep(ACK_MS);
        const err = id ? w.get(id) : null;
        w.stop();
        if (!err) return { ok: true, attempts: attempt };
        lastErr = `server error ${err}`;
      } catch (e) {
        w.stop();
        lastErr = e.message || String(e);
        if (!RETRYABLE.test(lastErr)) break; // pakka nakami (jaise permission) — dobara koshish bekar
      }
      if (attempt < maxAttempts) await sleep(1200 * attempt);
    }
    return { ok: false, error: lastErr, attempts: maxAttempts };
  });
}

module.exports = { safeDelete, enqueue, pendingCount: (g) => pending.get(g) || 0 };
