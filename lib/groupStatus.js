const crypto = require('crypto');
const { generateWAMessageContent, generateWAMessageFromContent } = require('@whiskeysockets/baileys');

async function prepareGroupStatus(sock, payload) {
  // Media (image/video) ke liye upload zaroori hai
  const content = await generateWAMessageContent(payload, {
    upload: sock.waUploadToServer,
    logger: console
  });
  
  const secret = crypto.randomBytes(32);
  return {
    content,
    secret,
    buildMessage: (groupJid) => generateWAMessageFromContent(
      groupJid,
      {
        messageContextInfo: { messageSecret: secret },
        groupStatusMessageV2: {
          message: { ...content, messageContextInfo: { messageSecret: secret } }
        }
      },
      { userJid: sock.user.id }
    )
  };
}

async function sendPreparedGroupStatus(sock, groupJid, prepared) {
  const full = prepared.buildMessage(groupJid);
  await sock.relayMessage(groupJid, full.message, { messageId: full.key.id });
  return full.key.id;
}

module.exports = { prepareGroupStatus, sendPreparedGroupStatus };
