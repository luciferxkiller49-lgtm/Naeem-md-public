// .gcsniff — asli WhatsApp ka group status post/delete ka tareeka pakadna (sirf bot owner)
const sniff = require('../lib/sniff');

const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 90 ? `${s}s` : `${Math.round(s / 60)}m`; };
// shape ko chhota karo: sirf keys (gehrai 2 tak), bhari/bekar fields hata kar — taake message WhatsApp mein kate bina copy ho sake
const NOISE = new Set(['interactiveAnnotations', 'scanLengths', 'annotations', 'jpegThumbnail', 'fileSha256', 'fileEncSha256', 'mediaKey', 'directPath', 'url', 'fileLength', 'mediaKeyTimestamp', 'height', 'width', 'scansSidecar', 'midQualityFileSha256', 'thumbnailDirectPath', 'thumbnailSha256', 'mimetype']);
const brief = (o, d = 0) => {
  if (!o || typeof o !== 'object') return o;
  if (d >= 3) return '{…}';
  const out = {};
  for (const [k, v] of Object.entries(o)) { if (!NOISE.has(k)) out[k] = brief(v, d + 1); }
  return out;
};
const chunk = (text, n = 3000) => { const out = []; for (let i = 0; i < text.length; i += n) out.push(text.slice(i, i + n)); return out; };

module.exports = [
  {
    name: 'gcsniff',
    aliases: ['gcrecord'],
    description: 'Asli WhatsApp ka group status post/delete ka tareeka pakadta hai (sirf bot owner)',
    category: 'group',
    async execute(ctx) {
      const { args, prefix, isInstanceOwner, botNumber, reply } = ctx;
      if (!isInstanceOwner) return reply('❌ This command is only for the bot owner.');
      const sub = (args[0] || '').toLowerCase();

      if (sub === 'on') {
        const mins = parseInt(args[1], 10) || 20;
        sniff.enable(mins);
        return reply(
          `🎙️ *Sniff ON* (${mins} minute)\n\n` +
          `Ab apne *phone* se (jis number par ye bot linked hai) ye 2 kaam karo, ek ke baad ek:\n` +
          `1️⃣ Kisi group mein (jahan ye bot bhi ho) *pic wala group status* lagao.\n` +
          `2️⃣ Phir kisi member ka (ya apna) group status *admin ban kar delete* karo.\n\n` +
          `Uske baad: *${prefix}gcsniff phone* likh kar jo aaye wo mujhe bhej do (bot ke apne entries is mein nahi aate).`
        );
      }
      if (sub === 'off') { sniff.disable(); return reply('🎙️ Sniff OFF.'); }

      const list = sniff.entries(botNumber);
      if (sub === 'phone') {
        // Sirf asli (phone ya doosre members ke) group status post/delete — bot ke apne bheje aur unke echo nahi. Ek chhota message.
        const ph = sniff.phoneEntries(botNumber);
        if (!ph.length) return reply(`📭 Phone wala koi group status post/delete record nahi hua.\n\nPehle ${prefix}gcsniff on likho, phir *phone se* (is bot wale number se) pic wala group status lagao aur dobara admin ban kar delete karo, phir ${prefix}gcsniff phone.`);
        const compact = ph.slice(-4).map((e) => ({ t: ago(e.t), kind: e.kind, own: e.own, stanza: e.stanza, revokedKey: e.revokedKey, shape: brief(e.shape) }));
        const body = JSON.stringify(compact);
        const parts = chunk(body);
        for (let i = 0; i < parts.length; i++) await reply(`📱 *gcsniff phone ${i + 1}/${parts.length}* (${ph.length} event)\n\`\`\`${parts[i]}\`\`\``);
        return undefined;
      }
      if (sub === 'raw') {
        if (!list.length) return reply(`📭 Abhi kuch record nahi hua. Pehle ${prefix}gcsniff on, phir phone se status post + delete karo.`);
        const body = JSON.stringify(list.map((e) => ({ ...e, t: ago(e.t), ...(sniff.isOurs(e) ? { shape: '(bot ka apna / echo)' } : {}) })), null, 1);
        const parts = chunk(body);
        for (let i = 0; i < parts.length; i++) await reply(`🧱 *gcsniff raw ${i + 1}/${parts.length}*\n\`\`\`${parts[i]}\`\`\``);
        return undefined;
      }

      const lines = [`🎙️ *GCSNIFF* — ${sniff.active() ? `ON (${sniff.remainingMin()} min baqi)` : 'OFF'}`, ''];
      if (!list.length) {
        lines.push(sniff.active() ? 'Abhi tak kuch record nahi hua. Phone se group status post/delete karein.' : `${prefix}gcsniff on likh kar shuru karein.`);
      } else {
        for (const e of list.slice(-12)) {
          const st = e.stanza?.attrs;
          const enc = e.stanza?.children?.find((c) => c.tag === 'enc')?.attrs;
          const extra = st ? ` • stanza type=${st.type ?? '-'}${st.edit ? ` edit=${st.edit}` : ''}${enc?.mediatype ? ` mediatype=${enc.mediatype}` : ''}` : ' • (stanza nahi mila)';
          lines.push(`• ${ago(e.t)} [${e.kind}${e.own ? ' • apna' : ''}${e.strategy ? ` • ${e.strategy}` : ''}]${extra}`);
        }
      }
      lines.push('', `Poora data: ${prefix}gcsniff raw • band: ${prefix}gcsniff off`);
      return reply(lines.join('\n'));
    },
  },
];
