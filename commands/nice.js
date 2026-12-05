const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const viewOnceCache = require('../lib/viewOnceCache');

module.exports = [
  {
    name: 'vv',
    aliases: ['viewonce', 'nice'],
    description: 'Retrieve view-once media',
    category: 'general',
    async execute(ctx) {
      const { sock, msg, from } = ctx;
      
      const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      if (!quoted) {
        return ctx.reply('❌ Kisi view-once message par reply karke .vv likhein.');
      }

      const quotedId = msg.message.extendedTextMessage.contextInfo.stanzaId;
      const cachedMsg = viewOnceCache.get(quotedId);
      
      if (!cachedMsg) {
        return ctx.reply('❌ Cache mein message nahi mila. Shayad bot restart ho gaya hai.');
      }

      try {
        // Baileys v7 ke liye asli message unwrap karein
        let actualMsg = cachedMsg.message;
        if (actualMsg.viewOnceMessage) actualMsg = actualMsg.viewOnceMessage.message;
        if (actualMsg.viewOnceMessageV2) actualMsg = actualMsg.viewOnceMessageV2.message;
        if (actualMsg.viewOnceMessageV2Extension) actualMsg = actualMsg.viewOnceMessageV2Extension.message;

        const buffer = await downloadMediaMessage(
          { key: cachedMsg.key, message: actualMsg }, 
          'buffer', 
          {}, 
          { logger: console, reuploadRequest: sock.updateMediaMessage }
        );

        if (!buffer) {
          return ctx.reply('❌ Media download nahi ho saka.');
        }

        const type = Object.keys(actualMsg)[0].replace('Message', '');
        
        if (type === 'image') {
          await sock.sendMessage(from, { image: buffer, caption: '✅ View Once Image' }, { quoted: msg });
        } else if (type === 'video') {
          await sock.sendMessage(from, { video: buffer, caption: '✅ View Once Video' }, { quoted: msg });
        } else {
          await sock.sendMessage(from, { document: buffer, mimetype: 'application/octet-stream', fileName: 'viewonce' }, { quoted: msg });
        }
      } catch (err) {
        console.error('[NICE] download failed:', err.message);
        await ctx.reply(`❌ Media download failed: ${err.message}`);
      }
    }
  }
];
