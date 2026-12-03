// lib/viewOnceCache.js

const viewOnceCache = new Map();
const MAX_CACHE_SIZE = 100;

function record(msg) {
  try {
    if (!msg || !msg.message) return false;
    let message = msg.message;
    let isViewOnce = false;

    if (message.viewOnceMessage) {
      message = message.viewOnceMessage.message;
      isViewOnce = true;
    } else if (message.viewOnceMessageV2) {
      message = message.viewOnceMessageV2.message;
      isViewOnce = true;
    } else if (message.viewOnceMessageV2Extension) {
      message = message.viewOnceMessageV2Extension.message;
      isViewOnce = true;
    }

    if (isViewOnce) {
      // Baileys 7 mein download ke liye poora message object zaroori hai
      const key = msg.key.id;
      viewOnceCache.set(key, msg);
      if (viewOnceCache.size > MAX_CACHE_SIZE) {
        const firstKey = viewOnceCache.keys().next().value;
        viewOnceCache.delete(firstKey);
      }
      return true;
    }
  } catch (e) {
    console.error('[VIEWONCE] Cache save error:', e.message);
  }
  return false;
}

function get(id) {
  return viewOnceCache.get(id) || null;
}

module.exports = { record, get };
