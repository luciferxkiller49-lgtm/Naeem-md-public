module.exports = [
  {
    name: '8ball',
    aliases: ['magicball'],
    description: 'Ask the magic 8-ball',
    category: 'fun',
    async execute(ctx) {
      const answers = ['Bilkul!', 'Haan, zaroor.', 'Shayad.', 'Nahi.', 'Bilkul nahi.', 'Kya bakwas sawal hai?', 'Dobara poocho.', 'Mera dimagh mat khao.'];
      await ctx.reply(`🎱 *Sawal:* ${ctx.text || '...'}\n*Jawab:* ${answers[Math.floor(Math.random() * answers.length)]}`);
    }
  },
  {
    name: 'truth',
    aliases: ['sach'],
    description: 'Get a truth question',
    category: 'fun',
    async execute(ctx) {
      const truths = ['Zindagi ka sabse sharam wala lamha?', 'Kis se sabse zyada nafrat hai?', 'Aakhri baar kab roye the?', 'Mobile mein sabse zyada time kis app par?'];
      await ctx.reply(`🎯 *Truth:* ${truths[Math.floor(Math.random() * truths.length)]}`);
    }
  },
  {
    name: 'dare',
    aliases: ['himmat'],
    description: 'Get a dare challenge',
    category: 'fun',
    async execute(ctx) {
      const dares = ['Apni profile pic 10 min ke liye change karo!', 'Apne crush ko "Hi" bhejo!', 'Ek ajeeb si voice note bhejo group mein!', 'Apna bank balance sabko batao!'];
      await ctx.reply(`🔥 *Dare:* ${dares[Math.floor(Math.random() * dares.length)]}`);
    }
  },
  {
    name: 'ship',
    aliases: ['love'],
    description: 'Ship two names',
    category: 'fun',
    async execute(ctx) {
      if (ctx.args.length < 2) return ctx.reply(`Usage: *${ctx.prefix}ship Ali Fatima*`);
      const percent = Math.floor(Math.random() * 101);
      await ctx.reply(`💕 *${ctx.args[0]}* ❤️ *${ctx.args[1]}*\nCompatibility: *${percent}%*`);
    }
  },
  {
    name: 'rate',
    aliases: ['rating'],
    description: 'Rate something',
    category: 'fun',
    async execute(ctx) {
      if (!ctx.text) return ctx.reply(`Usage: *${ctx.prefix}rate Ali*`);
      await ctx.reply(`⭐ *Rating for ${ctx.text}:* ${Math.floor(Math.random() * 11)}/10`);
    }
  },
  {
    name: 'dice',
    aliases: ['roll'],
    description: 'Roll a dice',
    category: 'fun',
    async execute(ctx) {
      await ctx.reply(`🎲 *Dice:* ${Math.floor(Math.random() * 6) + 1}`);
    }
  },
  {
    name: 'slot',
    aliases: ['casino'],
    description: 'Play slot machine',
    category: 'fun',
    async execute(ctx) {
      const emojis = ['🍒', '🍋', '🍊', '🍇', '⭐', '💎'];
      const res = [0,0,0].map(() => emojis[Math.floor(Math.random() * emojis.length)]);
      await ctx.reply(`🎰 [ ${res.join(' | ')} ]\n${res[0] === res[1] && res[1] === res[2] ? '🎉 *JACKPOT!*' : '❌ Try again!'}`);
    }
  }
];
