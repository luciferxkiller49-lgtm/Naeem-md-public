const store = require('../lib/store');
const { groupTargets } = require('../lib/scope');

const commands = [
  {
    name: 'antilink',
    aliases: ['linkprotect'],
    description: 'Configure group antilink protection (on/off/delete/warn/kick)',
    category: 'moderation',
    async execute(ctx) {
      const selfScope = !ctx.isGroup && (ctx.isInstanceOwner || ctx.isOwner);
      if (!ctx.isGroup && !selfScope) return ctx.reply('❌ Group only command.');
      if (ctx.isGroup && !ctx.isAdmin && !ctx.isOwner) return ctx.reply('❌ Admin permission required.');

      const opt = ctx.args[0]?.toLowerCase();
      if (!opt || !['on', 'off', 'delete', 'kick', 'warn', 'all', 'wa'].includes(opt)) {
        let now = '';
        if (ctx.isGroup) {
          const cur = await store.getGroupSettings(ctx.from);
          const m = cur.antilink === 'all' ? 'delete' : cur.antilink;
          const scope = cur.antilink === 'all' || cur.antilinkAll ? 'har URL' : 'sirf WhatsApp links';
          now = `📌 Abhi: *${m ? String(m).toUpperCase() : 'OFF'}*${m ? ` • ${scope}` : ''}\n\n`;
        }
        return ctx.reply(
          `⚙️ *Antilink Configuration*\n\n${now}` +
          `• *${ctx.prefix}antilink on* — link bhejte hi delete + remove\n` +
          `• *${ctx.prefix}antilink delete* — sirf link delete\n` +
          `• *${ctx.prefix}antilink warn* — 3 warning par remove\n` +
          `• *${ctx.prefix}antilink kick* — link bhejte hi remove\n` +
          `• *${ctx.prefix}antilink all* — har tarah ka URL detect (mode wahi rehta hai, kick ho to kick)\n` +
          `• *${ctx.prefix}antilink wa* — sirf WhatsApp links detect (default)\n` +
          `• *${ctx.prefix}antilink off* — band`
        );
      }

      // Mode (kick/warn/delete) aur scope (sirf WhatsApp links / har URL) ab alag hain:
      // .antilink all pehle mode ko 'all' bana kar kick/warn hata deta tha — ab mode waisa hi rehta hai.
      const apply = async (jid) => {
        const cur = await store.getGroupSettings(jid);
        const curMode = cur.antilink === 'all' ? 'delete' : cur.antilink;
        const patch = {};
        if (opt === 'off') { patch.antilink = false; patch.antilinkAll = false; }
        else if (opt === 'on' || opt === 'kick') { patch.antilink = 'kick'; if (cur.antilink === 'all') patch.antilinkAll = true; }
        else if (opt === 'delete') { patch.antilink = 'delete'; if (cur.antilink === 'all') patch.antilinkAll = true; }
        else if (opt === 'warn') { patch.antilink = 'warn'; if (cur.antilink === 'all') patch.antilinkAll = true; }
        else if (opt === 'all') { patch.antilink = curMode || 'delete'; patch.antilinkAll = true; }
        else if (opt === 'wa') { patch.antilink = curMode || 'delete'; patch.antilinkAll = false; }
        await store.setGroupSettings(jid, patch);
        return patch;
      };

      if (selfScope) {
        const { jids } = await groupTargets(ctx, { adminOnly: true });
        for (const jid of jids) await apply(jid);
        return ctx.reply(`✅ Antilink *${opt.toUpperCase()}* ${jids.length} groups mein set hua — jahan bot admin hai.`);
      }
      const patch = await apply(ctx.from);
      const shownMode = patch.antilink === false ? 'OFF' : String(patch.antilink).toUpperCase();
      await ctx.reply(`✅ Antilink mode updated to: *${opt.toUpperCase()}*` + (patch.antilink === 'kick' ? '\n⚠️ Link bhejte hi user remove ho jayega.' : '') + (opt === 'all' || opt === 'wa' ? `\n📌 Mode: *${shownMode}*` : ''));
    }
  },
];

module.exports = commands;
