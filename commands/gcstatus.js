// commands/gcstatus.js
const { prepareGroupStatus, sendPreparedGroupStatus } = require('../lib/groupStatus');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');

module.exports = [
  {
    name: 'gcstatus',
    aliases: ['groupstatus', 'gcstory'],
    description: 'Post status in groups (supports text or quoted media)',
    category: 'group',
    async execute(ctx) {
      const { sock, msg, from, args, isGroup, isInstanceOwner } = ctx;
      
      // Self-chat ya group, dono se allow karein
      let targetGroups = [];
      let isAll = false;

      if (args[0] && args[0].toLowerCase() === 'all') {
        isAll = true;
        targetGroups = Object.values(await sock.groupFetchAllParticipating()).map(g => g.id);
      } else {
        if (!isGroup) {
          return ctx.reply('❌ Yeh command group mein chalao, ya phir `.gcstatus all` use karein.');
        }
        targetGroups = [from];
      }

      if (targetGroups.length === 0) {
        return ctx.reply('❌ Koi group nahi mila.');
      }

      const text = isAll ? args.slice(1).join(' ') : args.join(' ');
      let payload = { text: text || 'Status from Bot' };

      // Check karein ke kya koi message quote kiya gaya hai (Image/Video)
      const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      if (quoted) {
        const quotedType = Object.keys(quoted)[0];
        
        if (quotedType === 'imageMessage' || quotedType === 'videoMessage') {
          try {
            await ctx.reply(`⏳ Downloading media...`);
            
            // Media download karein
            const buffer = await downloadMediaMessage(
              { key: msg.key, message: quoted },
              'buffer',
              {},
              { logger: console, reuploadRequest: sock.updateMediaMessage }
            );

            if (buffer) {
              if (quotedType === 'imageMessage') {
                payload = { image: buffer, caption: text || '' };
              } else if (quotedType === 'videoMessage') {
                payload = { video: buffer, caption: text || '' };
              }
            }
          } catch (err) {
            console.error('[GCSTATUS] Media download error:', err.message);
            return ctx.reply(`❌ Media download fail hua: ${err.message}`);
          }
        }
      }

      await ctx.reply(`⏳ *POSTING STATUS IN ${targetGroups.length} GROUPS...*`);

      try {
        const prepared = await prepareGroupStatus(sock, payload);
        let count = 0;
        for (const groupJid of targetGroups) {
          try {
            await sendPreparedGroupStatus(sock, groupJid, prepared);
            count++;
          } catch (e) {
            console.error(`[GCSTATUS] Failed in ${groupJid}:`, e.message);
          }
        }
        await ctx.reply(`✅ *Status posted in ${count}/${targetGroups.length} groups.*`);
      } catch (err) {
        console.error('[GCSTATUS] Error:', err.message);
        await ctx.reply(`❌ Error: ${err.message}`);
      }
    }
  }
];
