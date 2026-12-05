// commands/antistatus.js
const store = require('../lib/store');

module.exports = [
  {
    name: 'antistatus',
    aliases: ['antistory', 'antigcstatus'],
    description: 'Group status (story) delete karne ke liye on/off',
    category: 'group',
    async execute(ctx) {
      if (!ctx.isGroup) {
        return ctx.reply('❌ Yeh command sirf group mein chalti hai.');
      }

      // Group admin check
      const meta = await ctx.sock.groupMetadata(ctx.from);
      const sender = meta.participants.find(p => p.id === ctx.sender);
      if (!sender || sender.admin === null) {
        return ctx.reply('❌ Sirf group admin yeh setting change kar sakta hai.');
      }

      const action = ctx.args[0]?.toLowerCase();
      if (!['on', 'off'].includes(action)) {
        return ctx.reply(`Usage: *${ctx.prefix}antistatus on* ya *${ctx.prefix}antistatus off*`);
      }

      await store.setGroupSettings(ctx.from, { antistatus: action === 'on' });
      await ctx.reply(`✅ *Antistatus ${action === 'on' ? 'ON' : 'OFF'} ho gaya.*\n${action === 'on' ? 'Ab group mein koi status lagayega to bot usko delete kar dega.' : 'Ab status delete nahi hoga.'}`);
    }
  }
];
