const crypto = require('crypto');

module.exports = [
  {
    name: 'password',
    aliases: ['passgen', 'genpass'],
    description: 'Generate a strong random password',
    category: 'utility',
    async execute(ctx) {
      let len = parseInt(ctx.args[0], 10) || 16;
      if (len < 4) len = 4; if (len > 64) len = 64;
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()-_=+';
      let pass = ''; const bytes = crypto.randomBytes(len);
      for (let i = 0; i < len; i++) pass += chars[bytes[i] % chars.length];
      await ctx.reply(`🔐 *Password (${len} chars):*\n\`${pass}\``);
    }
  },
  {
    name: 'base64',
    aliases: ['b64'],
    description: 'Encode or decode base64 (-d to decode)',
    category: 'utility',
    async execute(ctx) {
      const args = ctx.args.slice(); const isDecode = args[0] === '-d'; if (isDecode) args.shift();
      const text = args.join(' '); if (!text) return ctx.reply(`Usage: *${ctx.prefix}base64 hello* or *${ctx.prefix}base64 -d aGVsbG8=*`);
      if (isDecode) return ctx.reply(`🔓 *Decoded:*\n${Buffer.from(text, 'base64').toString('utf8')}`);
      await ctx.reply(`🔒 *Encoded:*\n\`${Buffer.from(text, 'utf8').toString('base64')}\``);
    }
  },
  {
    name: 'hash',
    aliases: ['md5', 'sha256'],
    description: 'Generate hash (md5/sha256)',
    category: 'utility',
    async execute(ctx) {
      const algo = (ctx.args[0] || 'md5').toLowerCase(); const text = ctx.args.slice(1).join(' ');
      if (!['md5', 'sha1', 'sha256', 'sha512'].includes(algo)) return ctx.reply('❌ Allowed: md5, sha1, sha256, sha512');
      if (!text) return ctx.reply(`Usage: *${ctx.prefix}hash md5 hello*`);
      await ctx.reply(`#️⃣ *${algo.toUpperCase()}:*\n\`${crypto.createHash(algo).update(text).digest('hex')}\``);
    }
  },
  {
    name: 'binary',
    aliases: ['bin'],
    description: 'Text to binary or -d to decode',
    category: 'utility',
    async execute(ctx) {
      const args = ctx.args.slice(); const isDecode = args[0] === '-d'; if (isDecode) args.shift();
      const text = args.join(' '); if (!text) return ctx.reply(`Usage: *${ctx.prefix}binary hello*`);
      if (isDecode) return ctx.reply(`🔓 *Decoded:*\n${text.split(/\s+/).map(b => String.fromCharCode(parseInt(b, 2))).join('')}`);
      await ctx.reply(`💻 *Binary:*\n\`${text.split('').map(c => c.charCodeAt(0).toString(2).padStart(8, '0')).join(' ')}\``);
    }
  },
  {
    name: 'morse',
    aliases: ['morsecode'],
    description: 'Text to morse or -d to decode',
    category: 'utility',
    async execute(ctx) {
      const MORSE = { a:'.-', b:'-...', c:'-.-.', d:'-..', e:'.', f:'..-.', g:'--.', h:'....', i:'..', j:'.---', k:'-.-', l:'.-..', m:'--', n:'-.', o:'---', p:'.--.', q:'--.-', r:'.-.', s:'...', t:'-', u:'..-', v:'...-', w:'.--', x:'-..-', y:'-.--', z:'--..', '0':'-----', '1':'.----', '2':'..---', '3':'...--', '4':'....-', '5':'.....', '6':'-....', '7':'--...', '8':'---..', '9':'----.', ' ':'/' };
      const REVERSE = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));
      const args = ctx.args.slice(); const isDecode = args[0] === '-d'; if (isDecode) args.shift();
      const text = args.join(' '); if (!text) return ctx.reply(`Usage: *${ctx.prefix}morse SOS*`);
      if (isDecode) return ctx.reply(`🔓 *Decoded:*\n${text.split(/\s+/).map(c => REVERSE[c] || '?').join('')}`);
      await ctx.reply(`📡 *Morse:*\n\`${text.toLowerCase().split('').map(c => MORSE[c] || '?').join(' ')}\``);
    }
  },
  {
    name: 'reverse',
    aliases: ['revtext'],
    description: 'Reverse any text',
    category: 'utility',
    async execute(ctx) {
      const text = ctx.args.join(' '); if (!text) return ctx.reply(`Usage: *${ctx.prefix}reverse hello*`);
      await ctx.reply(`🔄 *Reversed:*\n${text.split('').reverse().join('')}`);
    }
  },
  {
    name: 'charcount',
    aliases: ['wc'],
    description: 'Count characters and words',
    category: 'utility',
    async execute(ctx) {
      const text = ctx.args.join(' '); if (!text) return ctx.reply(`Usage: *${ctx.prefix}charcount hello*`);
      await ctx.reply(`📊 *Stats:*\n• Chars: ${text.length}\n• Words: ${text.trim().split(/\s+/).length}`);
    }
  },
  {
    name: 'palindrome',
    aliases: ['palin'],
    description: 'Check if text is palindrome',
    category: 'utility',
    async execute(ctx) {
      const text = ctx.args.join(' '); if (!text) return ctx.reply(`Usage: *${ctx.prefix}palindrome madam*`);
      const clean = text.toLowerCase().replace(/[^a-z0-9]/g, '');
      await ctx.reply(clean === clean.split('').reverse().join('') ? `✅ *Yes!* Palindrome.` : `❌ *No!* Not a palindrome.`);
    }
  },
  {
    name: 'pick',
    aliases: ['choose'],
    description: 'Pick a random option',
    category: 'utility',
    async execute(ctx) {
      if (ctx.args.length < 2) return ctx.reply(`Usage: *${ctx.prefix}pick biryani karahi pizza*`);
      await ctx.reply(`🎯 *Picked:* ${ctx.args[Math.floor(Math.random() * ctx.args.length)]}`);
    }
  },
  {
    name: 'random',
    aliases: ['rand'],
    description: 'Random number between min and max',
    category: 'utility',
    async execute(ctx) {
      const min = parseInt(ctx.args[0]), max = parseInt(ctx.args[1]);
      if (isNaN(min) || isNaN(max) || min >= max) return ctx.reply(`Usage: *${ctx.prefix}random 1 100*`);
      await ctx.reply(`🎲 *Random:* ${Math.floor(Math.random() * (max - min + 1)) + min}`);
    }
  },
  {
    name: 'echo',
    aliases: ['say'],
    description: 'Repeat your text',
    category: 'utility',
    async execute(ctx) {
      if (!ctx.text) return ctx.reply(`Usage: *${ctx.prefix}echo hello*`);
      await ctx.reply(ctx.text);
    }
  },
  {
    name: 'remind',
    aliases: ['reminder'],
    description: 'Set reminder after N minutes',
    category: 'utility',
    async execute(ctx) {
      const minutes = parseInt(ctx.args[0]), text = ctx.args.slice(1).join(' ');
      if (!minutes || !text) return ctx.reply(`Usage: *${ctx.prefix}remind 5 Drink water*`);
      await ctx.reply(`⏰ Reminder set for *${minutes} min*.`);
      setTimeout(async () => { await ctx.sock.sendMessage(ctx.from, { text: `⏰ *Reminder:* ${text}` }); }, minutes * 60000);
    }
  },
  {
    name: 'poll',
    aliases: ['vote'],
    description: 'Create a WhatsApp poll',
    category: 'utility',
    async execute(ctx) {
      const parts = ctx.args.join(' ').split('|').map(s => s.trim()).filter(Boolean);
      if (parts.length < 3) return ctx.reply(`Usage: *${ctx.prefix}poll Question | Option1 | Option2*`);
      await ctx.sock.sendMessage(ctx.from, { poll: { name: parts[0], values: parts.slice(1), selectableCount: 1 } }, { quoted: ctx.msg });
    }
  }
];
