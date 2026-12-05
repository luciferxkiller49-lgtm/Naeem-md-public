const { downloadMediaMessage } = require('@whiskeysockets/baileys');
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
      if (!quoted) {
        return ctx.reply('❌ Kisi view-once message par reply karke .vv likhein.');
      }

      const quotedId = msg.message.extendedTextMessage.contextInfo.stanzaId;
      const cachedMsg = viewOnceCache.get(quotedId);
      
      if (!cachedMsg) {
        return ctx.reply('❌ Cache mein message nahi mila. Shayad purana hai ya bot restart ho gaya.');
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

        if (!buffer) return ctx.reply('❌ Media download nahi ho saka.');

        const type = Object.keys(actualMsg)[0].replace('Message', '');
        const caption = actualMsg[Object.keys(actualMsg)[0]]?.caption || '';

        if (type === 'image') {
          await sock.sendMessage(from, { image: buffer, caption: caption || '✅ View Once Image' }, { quoted: msg });
        } else if (type === 'video') {
          await sock.sendMessage(from, { video: buffer, caption: caption || '✅ View Once Video' }, { quoted: msg });
        } else if (type === 'audio') {
          await sock.sendMessage(from, { audio: buffer, mimetype: 'audio/mp4' }, { quoted: msg });
        } else {
          await sock.sendMessage(from, { document: buffer, mimetype: 'application/octet-stream', fileName: 'viewonce' }, { quoted: msg });
        }
      } catch (err) {
        console.error('[VIEWONCE] download failed:', err.message);
        await ctx.reply(`❌ Media download failed: ${err.message}`);
      }
    }
  },
  {
    name: 'block',
    description: 'User ko WhatsApp par block karta hai',
    category: 'owner',
    async execute({ sock, msg, from, args, isInstanceOwner }) {
      if (!isInstanceOwner) return sock.sendMessage(from, { text: OWNER_ONLY });
      const mentioned = msg.message.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
      const target = mentioned || (args[0] ? `${args[0].replace(/[^0-9]/g, '')}@s.whatsapp.net` : null);
      if (!target) return sock.sendMessage(from, { text: 'Number ya @mention do.' });
      await sock.updateBlockStatus(target, 'block');
      await sock.sendMessage(from, { text: `Block is on for @${target.split('@')[0]}.`, mentions: [target] });
    }
  },
  {
    name: 'unblock',
    description: 'User ko unblock karta hai',
    category: 'owner',
    async execute({ sock, msg, from, args, isInstanceOwner }) {
      if (!isInstanceOwner) return sock.sendMessage(from, { text: OWNER_ONLY });
      const mentioned = msg.message.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
      const target = mentioned || (args[0] ? `${args[0].replace(/[^0-9]/g, '')}@s.whatsapp.net` : null);
      if (!target) return sock.sendMessage(from, { text: 'Number ya @mention do.' });
      await sock.updateBlockStatus(target, 'unblock');
      await sock.sendMessage(from, { text: `Block is off for @${target.split('@')[0]}.`, mentions: [target] });
    }
  }
];
