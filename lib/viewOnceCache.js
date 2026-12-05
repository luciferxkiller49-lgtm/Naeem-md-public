// lib/viewOnceCache.js
const viewOnceCache = new Map();
const MAX_CACHE_SIZE = 100;

function record(msg) {
  try {
    if (!msg || !msg.message) return false;
    
    let isViewOnce = false;
    let m = msg.message;
    
    // Ephemeral wrapper khol lein agar hai
    if (m.ephemeralMessage) m = m.ephemeralMessage.message;
    
    // Baileys v6/v7 ke saare formats check karein
    if (m.imageMessage?.viewOnce || m.videoMessage?.viewOnce) {
      isViewOnce = true;
    } else if (m.viewOnceMessage) {
      isViewOnce = true;
    } else if (m.viewOnceMessageV2) {
      isViewOnce = true;
    } else if (m.viewOnceMessageV2Extension) {
      isViewOnce = true;
    } else if (m.documentWithCaptionMessage?.message?.imageMessage?.viewOnce || m.documentWithCaptionMessage?.message?.videoMessage?.viewOnce) {
       isViewOnce = true;
    }

    if (isViewOnce) {
      const key = msg.key.id;
      viewOnceCache.set(key, msg); // Poora message save karein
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
