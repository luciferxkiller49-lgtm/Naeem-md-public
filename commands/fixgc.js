module.exports = [
  {
    name: 'fixgc',
    aliases: ['fixgroup'],
    description: 'Fix bot decryption in a specific group',
    category: 'owner',
    async execute(ctx) {
      if (!ctx.isGroup) return ctx.reply('❌ Yeh command sirf group mein chalti hai.');
      await ctx.reply('⏳ *Fixing group encryption keys...*');
      try {
        // bot.js mein sessionFix function maujood hai jo keys refresh karta hai
        await ctx.fixGroupSession(ctx.from);
        await ctx.reply('✅ *Done!* Group session keys refresh ho gayi hain. Ab bot yahan kaam karega.');
      } catch (e) {
        await ctx.reply(`❌ Fix fail hua: ${e.message}`);
      }
    }
  }
];
