// .gcstatus — Group Status (group story) post karna.
// Official Baileys mein "groupStatusMessage" naam ka shortcut nahi hai (wo sirf kuch third-party forks mein hota hai),
// isi liye purana command fail hota tha. Yahan message khud banakar relay kiya jata hai.
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { tinyBold } = require('../lib/font');
const { prepareGroupStatus, sendPreparedGroupStatus, createAckCollector } = require('../lib/groupStatus');
const gcTrace = require('../lib/gcTrace');
const { getGroupMeta } = require('../lib/groupMeta');

const say = (sock, jid, text) => sock.sendMessage(jid, { text: tinyBold(text) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// .gcstatus all: har group ke beech ka gap (WhatsApp ke rate limit se bachne ke liye) aur aakhir mein server ka jawab sunne ka waqt
const GAP_MS = Math.max(1500, parseInt(process.env.GCSTATUS_GAP_MS || '3000', 10));
const ACK_WAIT_MS = 7000;

module.exports = [
  {
    name: 'gcstatus',
    aliases: ['groupstatus'],
    description: 'Post a group status (story): this group, `all` for every group, or a group number from `list` (owner only)',
    category: 'group',
    async execute(ctx) {
      const { sock, msg, from, args, prefix, isInstanceOwner } = ctx;
      if (!isInstanceOwner) return say(sock, from, '❌ Only the bot owner can use this command.');

      const sub1 = (args[0] || '').toLowerCase();
      const all = sub1 === 'all';
      const idx = /^\d+$/.test(sub1) ? parseInt(sub1, 10) : 0; // .gcstatus 3 <text>: list ke 3 number wale group mein
      const textArgs = all || idx ? args.slice(1) : args;

      // .gcstatus list — groups ki numbered list
      if (sub1 === 'list') {
        try {
          const groups = Object.values(await sock.groupFetchAllParticipating()).sort((a, b) => String(a.subject).localeCompare(String(b.subject)));
          const lines = groups.slice(0, 80).map((g, i) => `${i + 1}. ${g.subject}`);
          return sock.sendMessage(from, { text: `📋 Groups (${groups.length}):\n${lines.join('\n')}${groups.length > 80 ? '\n…' : ''}\n\n${prefix}gcstatus <number> <text> — sirf us group mein post` });
        } catch (e) { return say(sock, from, '❌ Could not fetch your groups list.'); }
      }

      const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      const target = quoted || msg.message || {};
      const isImage = !!target.imageMessage;
      const isVideo = !!target.videoMessage;
      const caption = target.imageMessage?.caption || target.videoMessage?.caption || textArgs.join(' ');

      if (!isImage && !isVideo && !caption) {
        return say(sock, from,
          `Reply to an image or video, or write some text.\n\n• ${prefix}gcstatus <text> — post in this group\n• ${prefix}gcstatus all <text> — post in every group\n• reply to an image/video with ${prefix}gcstatus`);
      }
      if (!all && !idx && !from.endsWith('@g.us')) {
        return say(sock, from, `❌ Use this inside a group, or ${prefix}gcstatus all (every group), or ${prefix}gcstatus list then ${prefix}gcstatus <number> <text>.`);
      }

      let payload;
      try {
        if (isImage || isVideo) {
          const buffer = await downloadMediaMessage(
            { key: msg.key, message: target }, 'buffer', {},
            { logger: console, reuploadRequest: sock.updateMediaMessage }
          );
          payload = isImage ? { image: buffer, caption: caption || undefined } : { video: buffer, caption: caption || undefined };
        } else {
          payload = { text: caption };
        }
      } catch (err) {
        return say(sock, from, `❌ Could not read the media: ${err.message}`);
      }

      // TEXT: content ek hi baar banta hai (sab groups ke liye wahi). PIC/VIDEO: har group ke liye alag upload (purana, jaanchha hua tareeka).
      // (Part 3 mein media bhi ek hi baar upload hoke sab groups mein bheja gaya tha — text sab groups mein laga, lekin pic/video
      //  kisi group mein nahi laga. Media ke liye wapas alag upload; purana tareeka chahiye to GCSTATUS_REUSE_MEDIA=1.)
      const isMediaPayload = !!(payload.image || payload.video);
      const freshPerGroup = isMediaPayload ? process.env.GCSTATUS_REUSE_MEDIA !== '1' : process.env.GCSTATUS_FRESH_UPLOAD === '1';
      let content = null;
      try { content = await prepareGroupStatus(sock, payload); } // pehla/aam content (aur galat media jaldi pakad mein aaye)
      catch (err) { return say(sock, from, `❌ Status taiyar nahi ho saka: ${err.message}`); }

      let groupIds;
      const names = new Map();
      if (all) {
        try {
          const groups = await sock.groupFetchAllParticipating();
          groupIds = Object.keys(groups);
          for (const g of Object.values(groups)) names.set(g.id, g.subject);
        } catch (err) { return say(sock, from, '❌ Could not fetch your groups list.'); }
        await say(sock, from, `⏳ Posting group status in ${groupIds.length} groups...`);
      } else if (idx) {
        try {
          const groups = Object.values(await sock.groupFetchAllParticipating()).sort((a, b) => String(a.subject).localeCompare(String(b.subject)));
          const g = groups[idx - 1];
          if (!g) return say(sock, from, `❌ Group number ${idx} nahi mila. ${prefix}gcstatus list se dekhein.`);
          groupIds = [g.id];
          names.set(g.id, g.subject);
        } catch (err) { return say(sock, from, '❌ Could not fetch your groups list.'); }
      } else {
        groupIds = [from];
      }

      const acks = createAckCollector(sock);
      const sent = []; // { gid, id }
      const failed = []; // { gid, why }
      try {
        let firstGroup = true;
        for (const gid of groupIds) {
          for (let attempt = 1; attempt <= 2; attempt++) {
            try {
              // Jis group mein command chalti hai wahan group ki maloomat pehle se cache mein hoti hain — baqi groups ke liye bhi
              // bhejne se pehle wahi halat bana dete hain (is se in-group aur all/list mein farq nahi rehta)
              try { await getGroupMeta(sock, gid); } catch (e) { /* na mile to Baileys khud le lega */ }
              // Pehle group ke liye upar bana hua content kaam aata hai; baad ke har group ke liye (agar freshPerGroup) naya upload
              if (freshPerGroup && !firstGroup) content = await prepareGroupStatus(sock, payload);
              firstGroup = false;
              const id = await sendPreparedGroupStatus(sock, gid, content);
              sent.push({ gid, id });
              break;
            } catch (err) {
              const m = String(err?.message || err);
              if (/rate-overlimit/i.test(m) && attempt === 1) { await sleep(8000); continue; }
              console.error(`[GCSTATUS] failed for ${gid}:`, m);
              failed.push({ gid, why: m });
              gcTrace.add({ kind: 'post', group: gid, result: `fail: ${m}` });
              break;
            }
          }
          if (all) await sleep(GAP_MS);
        }
        // Server ke "error ack" ka intezar: relay ho jana = server ne qabool kar liya, ye zaroori nahi
        if (sent.length) await sleep(ACK_WAIT_MS);
      } finally {
        acks.stop();
      }

      let okCount = 0;
      for (const s of sent) {
        const e = acks.errorFor(s.id);
        if (e) {
          const meaning = e === '420' ? 'is group mein members ko status post karne ki ijazat nahi (group ki setting)' : e === '479' ? 'WhatsApp ki chetawani — status phir bhi lag sakta hai, group mein dekhein' : 'server ne reject kiya';
          failed.push({ gid: s.gid, why: `${meaning} (code ${e})` });
          gcTrace.add({ kind: 'post', group: s.gid, result: `server reject: ${e}`, id: s.id });
        } else {
          okCount += 1;
          gcTrace.add({ kind: 'post', group: s.gid, result: 'bheja, server se error nahi aaya', id: s.id });
        }
      }

      let text = okCount
        ? `✅ Group status ${okCount}/${groupIds.length} group${groupIds.length > 1 ? 's' : ''} mein bheja gaya (server se koi error nahi aaya).`
        : '❌ Group status kisi group mein nahi ja saka.';
      if (okCount) text += '\n\nℹ️ Agar kisi group mein dikhe nahi to us group mein .gcdiag chala kar dekhein.';
      // Header stylish font mein, lekin fail ki list (group ke naam) asli shakal mein taake parhi ja sake
      let rawTail = '';
      if (failed.length) {
        const label = (gid) => names.get(gid) || gid.split('@')[0];
        const lines = failed.slice(0, 12).map((f) => `• ${label(f.gid)} — ${f.why}`);
        rawTail = `\n\n❌ Fail (${failed.length}):\n${lines.join('\n')}${failed.length > 12 ? `\n… aur ${failed.length - 12}` : ''}`;
      }
      await sock.sendMessage(from, { text: tinyBold(text) + rawTail });
    },
  },
];
