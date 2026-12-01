// .gcsniff — asli WhatsApp (maslan tumhara phone) group status post/delete karte waqt kya bhejta hai, wo pakadna.
// Is se hum bot ke bheje hue message ko asli app ke bheje hue message se bilkul milate hain (andaze ke bajaye).
// Sirf tab chalta hai jab .gcsniff on kiya ho (default 20 min), warna koi kharch nahi.
const MAX_LOG = 150;
const MAX_STANZAS = 500;
const log = [];
const stanzas = new Map(); // "bot:id" -> stanza ka khulasa
let until = 0;

const active = () => Date.now() < until;
const enable = (minutes = 20) => { until = Date.now() + Math.max(1, Math.min(120, minutes)) * 60000; log.length = 0; stanzas.clear(); return until; };
const disable = () => { until = 0; };
const remainingMin = () => Math.max(0, Math.round((until - Date.now()) / 60000));

// jid chhote karo (…tail@server) taake output chhota rahe
const shortJid = (v) => (typeof v === 'string' && /@(g\.us|s\.whatsapp\.net|lid|broadcast|newsletter)$/.test(v) ? `…${v.split('@')[0].slice(-6)}@${v.split('@')[1]}` : v);
const cleanAttrs = (a = {}) => {
  const out = {};
  for (const [k, v] of Object.entries(a)) {
    if (k === 't' || k === 'notify' || k === 'id') continue;
    out[k] = shortJid(typeof v === 'string' ? v.slice(0, 40) : v);
  }
  return out;
};

function summarizeNode(node) {
  const children = Array.isArray(node?.content)
    ? node.content.map((c) => ({
      tag: c.tag,
      attrs: cleanAttrs(c.attrs),
      ...(Array.isArray(c.content) ? { kids: c.content.map((k) => ({ tag: k.tag, attrs: cleanAttrs(k.attrs) })) } : {}),
    }))
    : [];
  return { attrs: cleanAttrs(node?.attrs), children };
}

function attach(sock, bot) {
  try {
    sock.ws.on('CB:message', (node) => {
      if (!active()) return;
      const id = node?.attrs?.id;
      if (!id) return;
      stanzas.set(`${bot}:${id}`, summarizeNode(node));
      if (stanzas.size > MAX_STANZAS) stanzas.delete(stanzas.keys().next().value);
    });
  } catch (e) { /* ws na ho to sniff ke bina chalta rahe */ }
}

const stanzaFor = (bot, id) => stanzas.get(`${bot}:${id}`) || null;

// Bot ke apne bheje hue message ke ids (inka "echo" wapas aata hai — wo phone ka asli kaam nahi)
const oursIds = new Set();
const markOurs = (id) => { if (!id) return; oursIds.add(id); if (oursIds.size > 500) oursIds.delete(oursIds.values().next().value); };
const isOurs = (e) => String(e.kind).startsWith('ours') || (e.own && oursIds.has(e.id));

function add(entry) {
  if (!active()) return;
  log.push({ t: Date.now(), ...entry });
  // Buffer bhare to pehle BOT KE APNE entries/echo nikalo — phone ke asli entries bachay rahen (pehle sab se purana nikalta tha)
  while (log.length > MAX_LOG) {
    const i = log.findIndex(isOurs);
    log.splice(i >= 0 ? i : 0, 1);
  }
}

const entries = (bot) => log.filter((e) => !bot || e.bot === bot);
// Sirf asli (phone/doosron ke) events — bot ke apne bheje aur unke echo nahi
const phoneEntries = (bot) => entries(bot).filter((e) => !isOurs(e));

// message ke andar kahin bhi protocolMessage dhoondo (aam ya groupStatus wrapper ke andar)
function findProto(m, depth = 0) {
  if (!m || typeof m !== 'object' || depth > 4) return null;
  if (m.protocolMessage) return m.protocolMessage;
  for (const v of Object.values(m)) {
    const r = typeof v === 'object' ? findProto(v, depth + 1) : null;
    if (r) return r;
  }
  return null;
}

module.exports = { active, enable, disable, remainingMin, attach, stanzaFor, add, entries, phoneEntries, isOurs, markOurs, findProto, shortJid };
