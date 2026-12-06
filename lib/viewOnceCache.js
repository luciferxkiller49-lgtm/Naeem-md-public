const viewOnceCache = new Map();
const MAX_CACHE_SIZE = 100;

function record(msg) {
  try {
    if (!msg || !msg.message) return false;
    let m = msg.message;
    
    // Ephemeral message ko khol lein
    if (m.ephemeralMessage) m = m.ephemeralMessage.message;
    
    if (m.viewOnceMessage || m.viewOnceMessageV2 || m.viewOnceMessageV2Extension) {
      const key = msg.key.id;
      viewOnceCache.set(key, msg);
      if (viewOnceCache.size > MAX_CACHE_SIZE) {
        viewOnceCache.delete(viewOnceCache.keys().next().value);
      }
      return true;
    }
  } catch (e) {
    console.error('[VIEWONCE] Cache error:', e.message);
  }
  return false;
}

function get(id) {
  return viewOnceCache.get(id) || null;
}

module.exports = { record, get };
