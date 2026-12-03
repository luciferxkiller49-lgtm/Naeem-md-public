// lib/viewOnceCache.js

const viewOnceCache = new Map();
const MAX_CACHE_SIZE = 100; // Memory leak se bachne ke liye limit

/**
 * Check karta hai ke message view-once hai ya nahi, 
 * agar haan toh usko cache mein save kar leta hai.
 */
function record(msg) {
  try {
    if (!msg || !msg.message) return false;

    let message = msg.message;
    let isViewOnce = false;

    // View Once messages ke alag alag wrappers hote hain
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
      // Cache mein save karein
      viewOnceCache.set(msg.key.id, msg);
      
      // Agar cache full ho jaye toh sabse purana delete kar dein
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

/**
 * ID ke zariye cached view-once message nikalta hai (e.g. .nice command ke liye)
 */
function get(id) {
  return viewOnceCache.get(id) || null;
}

module.exports = {
  record,
  get
};
