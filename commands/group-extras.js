module.exports = [
  {
    name: 'tagall',
    aliases: ['everyone'],
    description: 'Tag all members',
    category: 'group',
    async execute(ctx) {
      if (!ctx.isGroup) return ctx.reply('❌ Only for groups.');
      const meta = await ctx.sock.groupMetadata(ctx.from);
      const mentions = meta.participants.map(p => p.id);
      const text = `📢 *Message:* ${ctx.text || ''}\n\n` + mentions.map(m => `@${m.split('@')[0]}`).join(' ');
      await ctx.sock.sendMessage(ctx.from, { text, mentions }, { quoted: ctx.msg });
    }
  },
  {
    name: 'hidetag',
    aliases: [],
    description: 'Tag all without showing names',
    category: 'group',
    async execute(ctx) {
      if (!ctx.isGroup) return ctx.reply('❌ Only for groups.');
      const meta = await ctx.sock.groupMetadata(ctx.from);
      const mentions = meta.participants.map(p => p.id);
      await ctx.sock.sendMessage(ctx.from, { text: ctx.text || 'Announcement', mentions }, { quoted: ctx.msg });
    }
  },
  {
    name: 'admins',
    aliases: ['listadmins'],
    description: 'List group admins',
    category: 'group',
    async execute(ctx) {
      if (!ctx.isGroup) return ctx.reply('❌ Only for groups.');
      const meta = await ctx.sock.groupMetadata(ctx.from);
      const admins = meta.participants.filter(p => p.admin !== null).map(p => `@${p.id.split('@')[0]}`);
      await ctx.sock.sendMessage(ctx.from, { text: `👑 *Admins:*\n${admins.join('\n')}`, mentions: admins.map(a => a.replace('@', '') + '@s.whatsapp.net') });
    }
  },
  {
    name: 'groupinfo',
    aliases: ['ginfo'],
    description: 'Get group info',
    category: 'group',
    async execute(ctx) {
      if (!ctx.isGroup) return ctx.reply('❌ Only for groups.');
      const meta = await ctx.sock.groupMetadata(ctx.from);
      await ctx.reply(`📋 *Name:* ${meta.subject}\n👥 *Members:* ${meta.participants.length}\n📝 *Desc:* ${meta.desc || 'N/A'}`);
    }
  },
  {
    name: 'promote',
    aliases: ['makeadmin'],
    description: 'Promote member to admin',
    category: 'group',
    async execute(ctx) {
      if (!ctx.isGroup) return ctx.reply('❌ Only for groups.');
      const target = ctx.msg.message.extendedTextMessage?.contextInfo?.participant || ctx.args[0]?.replace('@', '') + '@s.whatsapp.net';
      if (!target) return ctx.reply('❌ Reply to a message or mention a user.');
      await ctx.sock.groupParticipantsUpdate(ctx.from, [target], 'promote');
      await ctx.reply(`✅ Promoted @${target.split('@')[0]}`, { mentions: [target] });
    }
  },
  {
    name: 'demote',
    aliases: ['removeadmin'],
    description: 'Demote admin to member',
    category: 'group',
    async execute(ctx) {
      if (!ctx.isGroup) return ctx.reply('❌ Only for groups.');
      const target = ctx.msg.message.extendedTextMessage?.contextInfo?.participant || ctx.args[0]?.replace('@', '') + '@s.whatsapp.net';
      if (!target) return ctx.reply('❌ Reply to a message or mention a user.');
      await ctx.sock.groupParticipantsUpdate(ctx.from, [target], 'demote');
      await ctx.reply(`✅ Demoted @${target.split('@')[0]}`, { mentions: [target] });
    }
  },
  {
    name: 'kick',
    aliases: ['remove'],
    description: 'Kick member from group',
    category: 'group',
    async execute(ctx) {
      if (!ctx.isGroup) return ctx.reply('❌ Only for groups.');
      const target = ctx.msg.message.extendedTextMessage?.contextInfo?.participant || ctx.args[0]?.replace('@', '') + '@s.whatsapp.net';
      if (!target) return ctx.reply('❌ Reply to a message or mention a user.');
      await ctx.sock.groupParticipantsUpdate(ctx.from, [target], 'remove');
      await ctx.reply(`👢 Kicked @${target.split('@')[0]}`, { mentions: [target] });
    }
  },
  {
    name: 'linkgc',
    aliases: ['gclink'],
    description: 'Get group invite link',
    category: 'group',
    async execute(ctx) {
      if (!ctx.isGroup) return ctx.reply('❌ Only for groups.');
      const code = await ctx.sock.groupInviteCode(ctx.from);
      await ctx.reply(`🔗 *Group Link:*\nhttps://chat.whatsapp.com/${code}`);
    }
  },
  {
    name: 'revoke',
    aliases: ['resetlink'],
    description: 'Revoke group invite link',
    category: 'group',
    async execute(ctx) {
      if (!ctx.isGroup) return ctx.reply('❌ Only for groups.');
      await ctx.sock.groupRevokeInvite(ctx.from);
      await ctx.reply(`🔄 Old link revoked. Type .linkgc for new link.`);
    }
  },
  {
    name: 'mute',
    aliases: ['close'],
    description: 'Mute group (admin only)',
    category: 'group',
    async execute(ctx) {
      if (!ctx.isGroup) return ctx.reply('❌ Only for groups.');
      await ctx.sock.groupSettingUpdate(ctx.from, 'announcement');
      await ctx.reply('🔇 Group muted. Only admins can message.');
    }
  },
  {
    name: 'unmute',
    aliases: ['open'],
    description: 'Unmute group',
    category: 'group',
    async execute(ctx) {
      if (!ctx.isGroup) return ctx.reply('❌ Only for groups.');
      await ctx.sock.groupSettingUpdate(ctx.from, 'not_announcement');
      await ctx.reply('🔊 Group unmuted. Everyone can message.');
    }
  }
];
