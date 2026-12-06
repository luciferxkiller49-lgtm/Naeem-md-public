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
      const cachedMsg = viewOnceCache.get(quotedId);
      
      if (!cachedMsg) {
        return ctx.reply('❌ Cache khali hai. Bot restart hua tha ya message purana hai. Naya view-once bhej kar test karein.');
      }

      try {
        // Baileys v7 ko poora message object dein, woh khud unwrap kar lega
        const buffer = await downloadMediaMessage(
          cachedMsg, 
          'buffer', 
          {}, 
          { logger: console, reuploadRequest: sock.updateMediaMessage }
        );

        if (!buffer || buffer.length === 0) {
          return ctx.reply('❌ Media download nahi ho saka (buffer khali hai).');
        }

        // Type detect karein
        const actualMsg = normalizeMessageContent(cachedMsg.message);
        let mediaType = Object.keys(actualMsg || {})[0];
        
        // Agar wrapper ke andar hai toh nikaal lein
        if (mediaType === 'viewOnceMessageV2' || mediaType === 'viewOnceMessage' || mediaType === 'viewOnceMessageV2Extension') {
            const inner = actualMsg[mediaType].message;
            mediaType = Object.keys(inner)[0];
            actualMsg = inner;
        }

        const caption = actualMsg[mediaType]?.caption || '';

        if (mediaType.includes('image')) {
          await sock.sendMessage(from, { image: buffer, caption: caption || '✅ View Once Image' }, { quoted: msg });
        } else if (mediaType.includes('video')) {
          await sock.sendMessage(from, { video: buffer, caption: caption || '✅ View Once Video' }, { quoted: msg });
        } else if (mediaType.includes('audio')) {
          await sock.sendMessage(from, { audio: buffer, mimetype: 'audio/mp4' }, { quoted: msg });
        } else {
          await ctx.reply('❌ Yeh view-once media (image/video) nahi hai.');
        }
      } catch (err) {
        console.error('[VIEWONCE] Error:', err.message);
        await ctx.reply(`❌ Download failed: ${err.message}`);
      }
    }
  }
];
