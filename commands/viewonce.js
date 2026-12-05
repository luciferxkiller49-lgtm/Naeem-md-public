const { downloadMediaMessage, normalizeMessageContent } = require('@whiskeysockets/baileys');
const viewOnceCache = require('../lib/viewOnceCache');

const OWNER_ONLY = '❌ This command is only for the bot owner.';

module.exports = [
  {
    name: 'vv',
    aliases: ['viewonce'],
    description: 'Retrieve view-once media',
    category: 'owner',
    async execute(ctx) {
      const { sock, msg, from, isInstanceOwner } = ctx;
      if (!isInstanceOwner) return ctx.reply(OWNER_ONLY);

      const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      if (!quoted) return ctx.reply('❌ Kisi view-once message par reply karke .vv likhein.');

      const quotedId = msg.message.extendedTextMessage.contextInfo.stanzaId;
      
      // 1. Cache se nikaalein
      let cachedMsg = viewOnceCache.get(quotedId);
      let targetMessage = cachedMsg ? cachedMsg.message : quoted;
      let keyToUse = cachedMsg ? cachedMsg.key : {
        remoteJid: msg.key.remoteJid,
        fromMe: false,
        id: quotedId,
        participant: msg.message.extendedTextMessage.contextInfo.participant
      };

      // 2. Wrapper ko khol lein
      let actualMsg = normalizeMessageContent(targetMessage);
      while (actualMsg?.viewOnceMessage || actualMsg?.viewOnceMessageV2 || actualMsg?.viewOnceMessageV2Extension) {
        actualMsg = actualMsg.viewOnceMessage?.message ||
                    actualMsg.viewOnceMessageV2?.message ||
                    actualMsg.viewOnceMessageV2Extension?.message;
      }

      const mediaType = Object.keys(actualMsg || {})[0];
      if (!mediaType || !['imageMessage', 'videoMessage', 'audioMessage'].includes(mediaType)) {
        return ctx.reply('❌ Yeh view-once media (image/video) nahi hai.');
      }

      try {
        // 3. Download karein
        const buffer = await downloadMediaMessage(
          { key: keyToUse, message: actualMsg },
          'buffer',
          {},
          { logger: console, reuploadRequest: sock.updateMediaMessage }
        );

        if (!buffer) return ctx.reply('❌ Media download nahi ho saka.');

        const caption = actualMsg[mediaType]?.caption || '';

        if (mediaType === 'imageMessage') {
          await sock.sendMessage(from, { image: buffer, caption: caption || '✅ View Once Image' }, { quoted: msg });
        } else if (mediaType === 'videoMessage') {
          await sock.sendMessage(from, { video: buffer, caption: caption || '✅ View Once Video' }, { quoted: msg });
        } else if (mediaType === 'audioMessage') {
          await sock.sendMessage(from, { audio: buffer, mimetype: 'audio/mp4' }, { quoted: msg });
        }
      } catch (err) {
        console.error('[VIEWONCE] Error:', err.message);
        await ctx.reply(`❌ Media download failed: ${err.message}`);
      }
    }
  }
];
