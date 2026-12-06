const { downloadMediaMessage, normalizeMessageContent } = require('@whiskeysockets/baileys');
const viewOnceCache = require('../lib/viewOnceCache');

module.exports = [
  {
    name: 'vv',
    aliases: ['viewonce'],
    category: 'owner',
    async execute(ctx) {
      const { sock, msg, from, isInstanceOwner } = ctx;
      if (!isInstanceOwner) return ctx.reply('❌ Only for owner.');

      const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      if (!quoted) return ctx.reply('❌ Reply to a view-once message with .vv');

      const quotedId = msg.message.extendedTextMessage.contextInfo.stanzaId;
      const cachedMsg = viewOnceCache.get(quotedId);
      
      if (!cachedMsg) {
        return ctx.reply('❌ Cache khali hai. Naya view-once bhejein.');
      }

      try {
        // Message ko unwrap karein taake downloadMediaMessage ko sahi media mile
        let actualMsg = normalizeMessageContent(cachedMsg.message);
        
        // Deep unwrap
        while (actualMsg?.viewOnceMessage || actualMsg?.viewOnceMessageV2 || actualMsg?.viewOnceMessageV2Extension) {
          actualMsg = actualMsg.viewOnceMessage?.message ||
                      actualMsg.viewOnceMessageV2?.message ||
                      actualMsg.viewOnceMessageV2Extension?.message;
        }

        const buffer = await downloadMediaMessage(
          { key: cachedMsg.key, message: actualMsg }, // Yahan unwrapped message bhejein
          'buffer',
          {},
          { logger: console, reuploadRequest: sock.updateMediaMessage }
        );

        if (!buffer || buffer.length === 0) {
          return ctx.reply('❌ Media download fail (empty buffer).');
        }

        const mediaType = Object.keys(actualMsg)[0];
        const caption = actualMsg[mediaType]?.caption || '';

        if (mediaType.includes('image')) {
          await sock.sendMessage(from, { image: buffer, caption: caption || '✅ View Once Image' }, { quoted: msg });
        } else if (mediaType.includes('video')) {
          await sock.sendMessage(from, { video: buffer, caption: caption || '✅ View Once Video' }, { quoted: msg });
        }
      } catch (err) {
        console.error('[VIEWONCE] Error:', err.message);
        await ctx.reply(`❌ Error: ${err.message}`);
      }
    }
  }
];
