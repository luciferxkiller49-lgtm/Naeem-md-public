// commands/gcstatus.js
const { prepareGroupStatus, sendPreparedGroupStatus } = require('../lib/groupStatus');
const { getGroupMeta } = require('../lib/groupMeta');

module.exports = [
  {
    name: 'gcstatus',
    aliases: ['groupstatus', 'gcstory'],
    description: 'Post status in groups',
    category: 'group',
    async execute(ctx) {
      const { sock, msg, from, args, isGroup } = ctx;
      
      if (!isGroup) {
        return ctx.reply('❌ Yeh command sirf groups mein chalti hai.');
      }

      let targetGroups = [];
      if (args[0] && args[0].toLowerCase() === 'all') {
        // FIX: Saare groups nikaalne ka sahi tareeqa
        targetGroups = await sock.groupFetchAllParticipating();
        targetGroups = Object.values(targetGroups).map(g => g.id);
      } else {
        targetGroups = [from];
      }

      if (targetGroups.length === 0) {
        return ctx.reply('❌ Koi group nahi mila.');
      }

      const text = args.slice(1).join(' ') || 'Status from Bot';
      const payload = { text };

      await ctx.reply(`⏳ *POSTING GROUP STATUS IN ${targetGroups.length} GROUPS...*`);

      try {
        // Status prepare karein (lib/groupStatus.js se)
        const prepared = await prepareGroupStatus(sock, payload);

        let count = 0;
        for (const groupJid of targetGroups) {
          try {
            // FIX: Group status post karne ka naya tareeqa (relayMessage)
            await sendPreparedGroupStatus(sock, groupJid, prepared);
            count++;
          } catch (e) {
            console.error(`[GCSTATUS] Failed to post in ${groupJid}:`, e.message);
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
