const crypto = require('crypto');
const { generateWAMessageContent, generateWAMessageFromContent } = require('@whiskeysockets/baileys');

async function prepareGroupStatus(sock, payload) {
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

function createAckCollector(sock) {
  const acks = new Map();
  const listener = (updates) => {
    for (const u of updates) {
      if (u.key && u.receipt) acks.set(u.key.id, u.receipt);
    }
  };
  sock.ev.on('message-receipt.update', listener);
  return {
    get: (id) => acks.get(id),
    stop: () => sock.ev.off('message-receipt.update', listener)
  };
}

async function postGroupStatus(sock, groupJid, payload) {
  const prepared = await prepareGroupStatus(sock, payload);
  return sendPreparedGroupStatus(sock, groupJid, prepared);
}

module.exports = {
  prepareGroupStatus,
  sendPreparedGroupStatus,
  createAckCollector,
  postGroupStatus
};
