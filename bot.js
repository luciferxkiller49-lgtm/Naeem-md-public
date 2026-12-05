const {
  default: makeWASocket,
  DisconnectReason,
  fetchLatestBaileysVersion,
  getContentType
} = require('@whiskeysockets/baileys');
const { Boom } = require('@hapi/boom');
const { signedSock } = require('./lib/signature');
const { buildConnectMessage } = require('./lib/connectMessage');
const config = require('./config');
const logger = require('./lib/quietLogs');
const { useMongoDBAuthState, getAppSessions, purgeUnlinkedSessions } = require('./lib/mongoAuth');
const sessionFix = require('./lib/sessionFix');
const viewOnceCache = require('./lib/viewOnceCache');
const apiPool = require('./lib/apiPool');
const { WELCOME_TEMPLATE, GOODBYE_TEMPLATE } = require('./lib/groupTemplates');
let apiPoolNotifierSet = false;

const PAIRING_CODE = String(process.env.PAIRING_CODE || 'NAEEMXMD').toUpperCase();
const PAIRING_CODE_OK = /^[A-Z0-9]{8}$/.test(PAIRING_CODE);
const NICE_EMOJI = process.env.NICE_EMOJI || '🥰';
const { createSentCache } = require('./lib/sentCache');
const { shouldGiveUp, nextDelay } = require('./lib/reconnect');
const store = require('./lib/store');
const capacity = require('./lib/capacity');
const safety = require('./lib/safety');
const registry = require('./lib/loadCommands');
const { handleAntilink } = require('./lib/antilink');
const { handleAntiFeatures } = require('./lib/antifeatures');
const antigcstatusFresh = require('./lib/antigcstatusFresh');
const bulkCache = require('./lib/bulkCache');
const { botIsAdmin, senderIsAdmin } = require('./lib/groupUtil');
const { cacheMessage, handleAntidelete } = require('./lib/antidel');
const { handleAntiedit } = require('./lib/antiedit');
const { handleChatbot } = require('./lib/chatbot');
const { attach: attachChannelAuto, attachCustom: attachCustomChannels, isManaged: channelAutoManaged } = require('./lib/channelAuto');
const { senderPN, digitsOf } = require('./lib/jid');
const broadcast = require('./lib/broadcast');
const gcTrace = require('./lib/gcTrace');
const sniff = require('./lib/sniff');

const { groupMetaCache, getGroupMeta } = require('./lib/groupMeta'); // (cache + dedupe + stale fallback ab lib/groupMeta.js mein)

let BAILEYS_VERSION = 'unknown';
try {
  const _p = require('path').join(require('path').dirname(require.resolve('@whiskeysockets/baileys')), '..', 'package.json');
  BAILEYS_VERSION = JSON.parse(require('fs').readFileSync(_p, 'utf8')).version;
} catch (e) {}
const BAILEYS_MAJOR = parseInt(BAILEYS_VERSION, 10) || 6;
console.log(`[BOT-MGR] Baileys version: ${BAILEYS_VERSION}`);

const MAX_MSG_AGE_SEC = parseInt(process.env.MAX_MSG_AGE_SEC || '90', 10);
// View-once ka auto-save ab default band (har message par Mongo/CPU kharch hota tha). Sirf .nice / .vv par kaam hota hai.
// Purana auto-save chahiye to Config Var: VIEWONCE_AUTOSAVE=1
const VIEWONCE_AUTOSAVE = process.env.VIEWONCE_AUTOSAVE === '1';
// Command par reaction: off = koi nahi | done = sirf aakhir mein ✅/❌ (default) | all = pehle ⏳ phir ✅/❌
const CMD_REACT = String(process.env.CMD_REACT || 'done').toLowerCase();
function msgAgeSec(msg) {
  const ts = msg.messageTimestamp;
  const n = ts && typeof ts === 'object' ? (typeof ts.toNumber === 'function' ? ts.toNumber() : Number(ts.low)) : Number(ts);
  return n ? Math.floor(Date.now() / 1000) - n : 0;
}

let waVersionCache = null;
async function getWaVersion() {
  if (waVersionCache && Date.now() - waVersionCache.t < 6 * 60 * 60 * 1000) return waVersionCache.v;
  try {
    const { version } = await fetchLatestBaileysVersion();
    waVersionCache = { t: Date.now(), v: version };
    return version;
  } catch (e) {
    return waVersionCache ? waVersionCache.v : undefined;
  }
}

class BotManager {
  constructor() {
    this.instances = new Map();
    this.db = null;
    this.sessionsCol = null;
    this.ready = false;
    this.retries = new Map();
    this.pairStart = new Map();
    this.reconnectTimers = new Map();
    this.pairingPromises = new Map();
    this.swaps = new Map(); // number -> naya (abhi tak promote na hua) pairing: { token, docId, sock, instanceData, auth, startedAt }
  }

  async init(db) {
    this.db = db;
    this.sessionsCol = db.collection('sessions');
    store.init(db);
    capacity.init(db);
    registry.load();

    console.log(`[BOT-MGR] Starting App Node #${config.APP_ID}...`);
    await purgeUnlinkedSessions(this.sessionsCol, config.APP_ID);
    const savedNumbers = await getAppSessions(this.sessionsCol, config.APP_ID);
    console.log(`[BOT-MGR] Found ${savedNumbers.length} saved sessions for Node #${config.APP_ID}. Resuming...`);

    this.ready = true;
    this.resumeAll(savedNumbers).catch((err) => console.error('[BOT-MGR] resumeAll failed:', err.message));
  }

  async resumeAll(numbers) {
    const gap = parseInt(process.env.RESUME_GAP_MS || '2500', 10);
    for (const num of numbers) {
      try {
        await Promise.race([
          this.startInstance(num, false),
          new Promise((_, reject) => setTimeout(() => reject(new Error('start timed out after 45s')), 45000)),
        ]);
      } catch (err) {
        console.error(`[BOT-MGR] Failed to resume session ${num}:`, err.message);
      }
      await new Promise((r) => setTimeout(r, gap));
    }
    capacity.setCount(this.getActiveCount());
    console.log(`[BOT-MGR] Resume finished for ${numbers.length} session(s).`);
  }

  async addInstance(number) {
    if (config.APP_ID_MISSING) throw new Error('Is server par APP_ID set nahi, koi doosra server select karein.');
    const cleanNumber = String(number).replace(/[^0-9]/g, '');

    // Number pehle se linked hai (kisi bhi server par)? To "replace" mode: naya connection (naya code) banta hai, aur purani
    // connection tab tak waise hi chalti rehti hai jab tak naya sach mein connect na ho jaye. Naya connect hote hi purani band.
    // (PAIR_REPLACE=0 Config Var se purana tareeka wapas aa jata hai.)
    let linkedDoc = null;
    try {
      linkedDoc = await this.sessionsCol.findOne({ _id: cleanNumber }, { projection: { appId: 1, 'creds.registered': 1, 'creds.me.id': 1 } });
    } catch (e) { /* check fail ho to normal pairing */ }
    const alreadyLinked = !!(linkedDoc && (linkedDoc.creds?.registered || linkedDoc.creds?.me?.id));
    const replacing = alreadyLinked && process.env.PAIR_REPLACE !== '0';
    const onThisNode = this.instances.has(cleanNumber) || (!!linkedDoc && String(linkedDoc.appId) === String(config.APP_ID));

    if (capacity.isFull() && !(replacing && onThisNode)) {
      throw new Error(`Node #${config.APP_ID} has reached maximum capacity (${config.MAX_LIMIT}).`);
    }

    const inFlight = this.pairingPromises.get(cleanNumber);
    if (inFlight) return inFlight;

    const p = this.startInstance(cleanNumber, true, replacing ? { swap: true } : {}).finally(() => {
      this.pairingPromises.delete(cleanNumber);
    });
    this.pairingPromises.set(cleanNumber, p);
    return p;
  }

  // ---- Naya pairing (replace mode) ke madadgar ----

  /** Adhoora naya-pairing (agar tha) saaf: sirf pending doc/socket, purani asli connection ko haath nahi lagata */
  async _abortSwap(number, token, sock, auth) {
    const cur = this.swaps.get(number);
    if (cur && (!token || cur.token === token)) this.swaps.delete(number);
    const key = `${number}~new`;
    const t = this.reconnectTimers.get(key);
    if (t) { clearTimeout(t); this.reconnectTimers.delete(key); }
    this.retries.delete(key);
    this.pairStart.delete(key);
    try { sock?.ev?.removeAllListeners?.(); } catch (e) {}
    try { sock?.end?.(new Error('Naya pairing band')); } catch (e) {}
    try { await auth?.deleteSession?.(); } catch (e) {}
  }

  async cancelSwap(number) {
    const cur = this.swaps.get(number);
    if (cur) await this._abortSwap(number, cur.token, cur.sock, cur.auth);
    // koi purana bacha hua pending doc bhi (restart/crash ke baad) — taake naya pairing bilkul fresh shuru ho
    try { await this.sessionsCol.deleteOne({ _id: `${number}~new`, appId: String(config.APP_ID) }); } catch (e) {}
  }

  /** Purani connection band: Mongo likhna band, WhatsApp se logout (linked device list se hat jaye), socket end */
  async _retireInstance(old, number) {
    try { old.auth?.freeze?.(); } catch (e) {}
    try { old.sock?.ev?.removeAllListeners?.(); } catch (e) {}
    const t = this.reconnectTimers.get(number);
    if (t) { clearTimeout(t); this.reconnectTimers.delete(number); }
    this.retries.delete(number);
    this.pairStart.delete(number);
    if (this.instances.get(number) === old) this.instances.delete(number);
    try {
      await Promise.race([
        Promise.resolve(old.sock?.logout?.()),
        new Promise((r) => setTimeout(r, 8000)),
      ]);
    } catch (e) { /* purani connection pehle se kharab thi — logout na ho paya, neeche end() */ }
    try { old.sock?.end?.(new Error('Naye connection se replace')); } catch (e) {}
    old.status = 'disconnected';
  }

  /** Naya connection (pending) sach mein connect ho gaya: asli doc badlo, purani connection band karo */
  async _promoteSwap(number, token, instanceData) {
    const cur = this.swaps.get(number);
    if (!cur || cur.token !== token) throw new Error('Ye naya pairing ab replace ho chuka hai');

    const old = this.instances.get(number);
    const oldHere = old && old.sock !== instanceData.sock ? old : null;
    if (oldHere) { try { oldHere.auth?.freeze?.(); } catch (e) {} } // uski likhai pehle band (naye doc ko dirty na kare)

    let prevApp = null;
    try {
      const prev = await this.sessionsCol.findOne({ _id: number }, { projection: { appId: 1 } });
      prevApp = prev ? String(prev.appId) : null;
    } catch (e) {}

    await instanceData.auth.promoteTo(number); // yahan fail ho to asli doc waise hi rehta hai (caller abort karega)

    this.instances.set(number, instanceData);
    this.swaps.delete(number);
    const key = `${number}~new`;
    const t = this.reconnectTimers.get(key);
    if (t) { clearTimeout(t); this.reconnectTimers.delete(key); }
    this.retries.delete(key);
    this.pairStart.delete(key);

    // naya link: connect message dobara, aur developer wala default menu
    try { await store.setInstanceSettings(number, { connectedMsgSent: false }); } catch (e) {}
    if (process.env.KEEP_MENU_ON_RELINK !== '1') { try { await store.clearMenuMedia(number); } catch (e) {} }

    if (oldHere) await this._retireInstance(oldHere, number);
    if (prevApp && prevApp !== String(config.APP_ID)) {
      try { await this._requestDrop(number, prevApp); } catch (e) { console.error('[PAIR] drop request fail:', e.message); }
    }
    console.log(`[PAIR] +${number}: naya connection active ho gaya${oldHere ? ', purani connection band' : prevApp && prevApp !== String(config.APP_ID) ? `, Node #${prevApp} ko purani band karne ko kaha` : ''}.`);
  }

  /** Doosre server (jahan purani connection thi) ko batana ke us number ki purani connection band kare */
  async _requestDrop(number, toAppId) {
    if (!store.collection) return;
    await store.collection.updateOne(
      { _id: `drop:${number}` },
      { $set: { to: String(toAppId), number, status: 'pending', at: Date.now() } },
      { upsert: true }
    );
  }

  /** pairRouter worker isse chalata hai: agar ye number ab Mongo mein kisi doosre node ka ho chuka hai to yahan ki purani connection band */
  async dropInstance(number) {
    const n = String(number).replace(/[^0-9]/g, '');
    const old = this.instances.get(n);
    if (!old) return false;
    const doc = await this.sessionsCol.findOne({ _id: n }, { projection: { appId: 1 } });
    if (!doc || String(doc.appId) === String(config.APP_ID)) return false; // ab bhi hamara hai — kuch band nahi
    await this._retireInstance(old, n);
    capacity.setCount(this.getActiveCount());
    console.log(`[PAIR] +${n}: Node #${doc.appId} par naya connection ban gaya, yahan ki purani connection band.`);
    return true;
  }

  async startInstance(number, isNewPairing = false, opts = {}) {
    const cleanNumber = String(number).replace(/[^0-9]/g, '');

    // replace mode: naya connection alag "pending" doc/socket par banta hai, purana (this.instances mein) tab tak chalta rehta hai
    const swapMode = !!opts.swap;
    let swapActive = swapMode; // promote hone tak true
    const swapKey = `${cleanNumber}~new`;
    let key = swapMode ? swapKey : cleanNumber; // timers/retries/pairStart ki key
    let swapToken = opts.token || null;

    if (swapMode) {
      if (isNewPairing) {
        await this.cancelSwap(cleanNumber); // pehle ka adhoora naya-pairing (agar tha)
        swapToken = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      } else {
        const cur = this.swaps.get(cleanNumber);
        if (!cur || cur.token !== swapToken) return null; // cancel/replace ho chuka, ye purana reconnect hai
      }
    }

    const existing = swapMode ? null : this.instances.get(cleanNumber);
    if (existing && !isNewPairing && (existing.status === 'connecting' || existing.status === 'online')) {
      return existing;
    }

    if (existing && isNewPairing) {
      const pendingTimer = this.reconnectTimers.get(cleanNumber);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        this.reconnectTimers.delete(cleanNumber);
      }
      try { existing.sock?.ev?.removeAllListeners?.(); } catch (e) {}
      try { existing.sock?.end?.(new Error('Replaced by new pairing request')); } catch (e) {}
      this.instances.delete(cleanNumber);
    }

    if (isNewPairing && !swapMode) {
      try {
        const other = await this.sessionsCol.findOne({ _id: cleanNumber }, { projection: { appId: 1 } });
        if (other && String(other.appId) !== String(config.APP_ID)) {
          // FIX: fleet().servers() { rows, total } object deta hai, array nahi — pehle
          // seedha us object par `.find(...)` chalaya jata tha jo hamesha TypeError deta
          // (is poore try/catch block ke andar chup chaap "stale link check failed" ban
          // jata), is liye offline-node wala purana link KABHI clean nahi hota tha aur
          // number hamesha "pehle se kisi node par linked" wale error mein phansa rehta.
          const { rows } = await require('./lib/fleet').servers().catch(() => ({ rows: [] }));
          const node = rows.find((r) => String(r.id) === String(other.appId));
          if (!node || !node.online) {
            await this.sessionsCol.deleteOne({ _id: cleanNumber });
            console.log(`[PAIR] +${cleanNumber} ka purana link Node #${other.appId} (offline) se hata diya, naya pairing shuru.`);
          } else {
            console.log(`[PAIR] +${cleanNumber} abhi Node #${other.appId} par online hai. Pehle wahan se logout karein.`);
          }
        }
      } catch (e) { console.error('[PAIR] stale link check failed:', e.message); }
    }

    const auth = await useMongoDBAuthState(
      this.sessionsCol,
      cleanNumber,
      config.APP_ID,
      swapMode ? swapKey : undefined
    );
    const { state, saveCreds, deleteSession, listKeyIds } = auth;

    const version = await getWaVersion();

    const sentCache = createSentCache(parseInt(process.env.SENT_CACHE || '40', 10));
    const sock = makeWASocket({
      ...(version ? { version } : {}),
      logger,
      printQRInTerminal: false,
      auth: state,
      browser: ['Ubuntu', 'Chrome', '20.0.04'],
      markOnlineOnConnect: true,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      generateHighQualityLinkPreview: false,
      cachedGroupMetadata: async (jid) => groupMetaCache.get(jid),
      getMessage: sentCache.getMessage
    });
    sentCache.wrap(sock);

    const instanceData = {
      sock,
      number: cleanNumber,
      status: 'connecting',
      pairingCode: null,
      auth
    };
    if (swapMode) {
      // naya connection abhi "pending": this.instances mein purani connection waise hi rehti hai
      const prevSwap = this.swaps.get(cleanNumber);
      this.swaps.set(cleanNumber, { token: swapToken, docId: swapKey, sock, instanceData, auth, startedAt: prevSwap?.startedAt || Date.now() });
    } else {
      this.instances.set(cleanNumber, instanceData);
    }

    if (isNewPairing) {
      this.pairStart.set(key, Date.now());
      if (!swapMode) {
        try { await store.setInstanceSettings(cleanNumber, { connectedMsgSent: false }); } catch (e) {}
        // Naye link par developer ka default menu dp/video apne aap lagta hai (user chahe to .setbotdp se apna laga le).
        // Purana apna menu dp bhi rakhna ho to Config Var: KEEP_MENU_ON_RELINK=1
        if (process.env.KEEP_MENU_ON_RELINK !== '1') { try { await store.clearMenuMedia(cleanNumber); } catch (e) {} }
      }
      // replace mode mein ye sab (connect message, menu default) naya connect hone par _promoteSwap mein hota hai
    }

    let pairingPromise = null;
    if (isNewPairing && !sock.authState.creds.registered) {
      pairingPromise = new Promise(async (resolve, reject) => {
        try {
          await safety.sleep(2000);
          const code = await sock.requestPairingCode(cleanNumber, PAIRING_CODE_OK ? PAIRING_CODE : undefined)
            .catch(async (e) => {
              console.warn('[PAIR] custom pairing code nahi lag saka, random code de rahe hain:', e.message);
              return sock.requestPairingCode(cleanNumber);
            });
          instanceData.pairingCode = code;
          resolve(code);
        } catch (err) {
          reject(err);
        }
      });
    }

    sock.ev.on('creds.update', saveCreds);
    attachChannelAuto(sock, cleanNumber, { isNewPairing });
    attachCustomChannels(sock, cleanNumber); // .channelreact wale channels ki live updates (react ke liye zaroori)
    sniff.attach(sock, cleanNumber); // .gcsniff: asli WhatsApp ke stanza pakadne ke liye (band ho to koi kharch nahi)

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect } = update;

      if (connection === 'connecting') {
        instanceData.status = 'connecting';
      }

      if (connection === 'open' && swapActive) {
        // Naya connection sach mein connect: asli doc isko do, purani connection (is ya doosre server par) band karo
        try {
          await this._promoteSwap(cleanNumber, swapToken, instanceData);
          swapActive = false;
          key = cleanNumber;
        } catch (e) {
          console.error(`[PAIR] +${cleanNumber}: naya connection promote nahi ho saka, purani connection waise hi rahegi:`, e.message);
          await this._abortSwap(cleanNumber, swapToken, sock, auth);
          return;
        }
      }

      if (connection === 'open') {
        instanceData.status = 'online';
        console.log(`[BOT-MGR] WhatsApp connected successfully for +${cleanNumber} on Node #${config.APP_ID}`);
        broadcast.startPolling(sock, cleanNumber);
        if (!apiPoolNotifierSet) {
          apiPoolNotifierSet = true;
          apiPool.setNotifier(async (text) => { await sock.sendMessage(`${config.OWNER_NUMBER}@s.whatsapp.net`, { text }); });
        }
        capacity.setCount(this.getActiveCount());

        this.retries.delete(cleanNumber);
        this.pairStart.delete(cleanNumber);
        const t = this.reconnectTimers.get(cleanNumber);
        if (t) { clearTimeout(t); this.reconnectTimers.delete(cleanNumber); }

        try {
          const s0 = await store.getInstanceSettings(cleanNumber);
          if (s0.connectedMsgSent === false && !s0.linkedAt) {
            await store.setInstanceSettings(cleanNumber, { linkedAt: Date.now() });
          }
          if (s0.connectedMsgSent === false) {
            const userJid = `${cleanNumber}@s.whatsapp.net`;
            const intro = await store.getIntro(cleanNumber);
            const built = buildConnectMessage({
              number: cleanNumber,
              prefix: s0.prefix || config.DEFAULT_PREFIX,
              mode: s0.mode,
              plugins: registry.getAll().length,
            });

                    // --- ANTISTATUS HOOK START ---
        const groupStatusWrapper = msg.message?.groupStatusMessageV2 || msg.message?.groupStatusMessage;
        if (groupStatusWrapper && isGroup) {
          const gs = await store.getGroupSettings(from);
          if (gs.antistatus) {
            try {
              // Status delete karein (bilkul admin ki tarah)
              await sock.sendMessage(from, { delete: msg.key });
              console.log(`[ANTISTATUS] Deleted group status from ${sender} in ${from}`);
            } catch (e) {
              console.error('[ANTISTATUS] Delete failed:', e.message);
              // Agar delete na ho sake (bot admin nahi hai), to warning bhejein
              await sock.sendMessage(from, { text: `⚠️ *Antistatus Warning:* @${sender.split('@')[0]}, group status allowed nahi hai.`, mentions: [sender] });
            }
          }
        }
        // --- ANTISTATUS HOOK END ---
            const caption = intro || built.text;
            if (built.videoPath) {
              await sock.sendMessage(userJid, { video: { url: built.videoPath }, mimetype: 'video/mp4', caption });
            } else {
              await sock.sendMessage(userJid, { text: caption });
            }
            await store.setInstanceSettings(cleanNumber, { connectedMsgSent: true });
          } else if (s0.connectedMsgSent === undefined) {
            await store.setInstanceSettings(cleanNumber, { connectedMsgSent: true });
          }
        } catch (e) {}
      }

      if (connection === 'close') {
        instanceData.status = 'disconnected';
        broadcast.stopPolling(cleanNumber); // band connection par timer nahi chalna chahiye (reconnect par 'open' dobara shuru karega)
        const statusCode = (lastDisconnect?.error instanceof Boom)
          ? lastDisconnect.error.output?.statusCode
          : null;

        const loggedOut = statusCode === DisconnectReason.loggedOut;
        const paired = !!(sock.authState.creds.registered || sock.authState.creds.me?.id);
        const giveUp = !loggedOut && shouldGiveUp({ paired, statusCode, pairStartedAt: this.pairStart.get(key) });
        const forbidden = statusCode === 403;
        const shouldReconnect = !loggedOut && !forbidden && !giveUp;
        console.warn(`[BOT-MGR] Connection closed for +${cleanNumber}${swapActive ? ' (naya pairing)' : ''} (reason: ${statusCode}). Reconnect: ${shouldReconnect}`);

        if (swapActive) {
          // Naya (abhi pending) connection ka maamla: purani asli connection (this.instances mein) ko bilkul nahi chhoona
          const swapRec = this.swaps.get(cleanNumber);
          const tooLong = swapRec && Date.now() - swapRec.startedAt > 10 * 60 * 1000;
          if (shouldReconnect && !tooLong && swapRec && swapRec.token === swapToken) {
            const attempt = (this.retries.get(key) || 0) + 1;
            this.retries.set(key, attempt);
            const tok = swapToken;
            const timer = setTimeout(() => {
              this.reconnectTimers.delete(key);
              this.startInstance(cleanNumber, false, { swap: true, token: tok }).catch((err) => {
                console.error(`[BOT-MGR] Naye pairing ka reconnect fail +${cleanNumber}:`, err.message);
              });
            }, nextDelay(attempt, statusCode));
            this.reconnectTimers.set(key, timer);
          } else {
            console.log(`[PAIR] +${cleanNumber}: naya pairing mukammal nahi hua — purani connection waise hi chal rahi hai.`);
            await this._abortSwap(cleanNumber, swapToken, sock, auth);
          }
          return;
        }

        if (shouldReconnect) {
          const attempt = (this.retries.get(cleanNumber) || 0) + 1;
          this.retries.set(cleanNumber, attempt);
          const delay = nextDelay(attempt, statusCode);
          const timer = setTimeout(() => {
            this.reconnectTimers.delete(cleanNumber);
            this.startInstance(cleanNumber, false).catch(err => {
              console.error(`[BOT-MGR] Reconnect attempt failed for +${cleanNumber}:`, err.message);
            });
          }, delay);
          this.reconnectTimers.set(cleanNumber, timer);
        } else if (forbidden) {
          instanceData.status = 'blocked';
          this.retries.delete(cleanNumber);
          const t3 = this.reconnectTimers.get(cleanNumber);
          if (t3) { clearTimeout(t3); this.reconnectTimers.delete(cleanNumber); }
          this.instances.delete(cleanNumber);
          capacity.setCount(this.getActiveCount());
          console.warn(`[BOT-MGR] +${cleanNumber}: WhatsApp ne 403 diya (restricted/banned). Reconnect band, session mehfooz hai. Number theek ho to .pair ya restart karein.`);
        } else {
          console.log(giveUp
            ? `[BOT-MGR] +${cleanNumber} never finished linking. Removing it (no more reconnects).`
            : `[BOT-MGR] Session logged out for +${cleanNumber}. Purging...`);
          this.instances.delete(cleanNumber);
          this.retries.delete(cleanNumber);
          this.pairStart.delete(cleanNumber);
          const t2 = this.reconnectTimers.get(cleanNumber);
          if (t2) { clearTimeout(t2); this.reconnectTimers.delete(cleanNumber); }
          try { sock.ev.removeAllListeners(); } catch (e) {}
          await deleteSession();
          capacity.setCount(this.getActiveCount());
        }
      }
    });

    const chSeen = new Set(); // channel post react: duplicate events se bachne ke liye
    const handleOne = async (msg) => {
      try {
        if (msg && !msg.message && msg.messageStubType === 2 && msg.key?.remoteJid?.endsWith('@g.us')) {
          sessionFix.onDecryptFail(sock, listKeyIds, cleanNumber, msg.key.remoteJid, Date.now(), msg.messageStubParameters?.[0]);
          return;
        }
        if (!msg) return;
        if (!msg.message) {
          const rj = String(msg.key?.remoteJid || '');
          // FIX: @newsletter (Channel) posts pehle yahan se exclude nahi the. Channel content
          // ek alag broadcast-encryption use karta hai jise requestPlaceholderResend kabhi theek
          // nahi karta — is liye ek undecryptable channel post har ~2s mein hamesha ke liye
          // resend maangta rehta tha (infinite loop), jo connection ko bhi unstable kar sakta hai.
          //
          // FIX 2: self-chat (apne hi number ko msg bhejna) mein WhatsApp HAMESHA
          // `fromMe: true` deta hai — asli bot-ke-khud-bheje message ki echo ho ya
          // user ka khud ko bheja naya .ping/.menu, dono fromMe:true hote hain.
          // Pehle `!msg.key.fromMe` is poori recovery (STUB log + session key
          // refresh + resend request) ko self-chat ke liye bhi bilkul band kar
          // deta tha — matlab agar kabhi self-chat ki Signal session kharab ho
          // jaye (jaisे is number par pehle Node #1/#2 par do jagah ek sath
          // pairing attempt hone se hua tha), bot ko pata hi nahi chalta, koi
          // log nahi, koi resend request nahi, koi theek karne ki koshish nahi —
          // bas hamesha ke liye chup ho jata, bawajood "connected" dikhne ke.
          // Ab self-chat (remoteJid === apna hi number) ko is exclude se nikal
          // diya hai taake wahan bhi decrypt-fail recovery chale.
          const isSelfChat = rj === `${cleanNumber}@s.whatsapp.net`;
          if (msg.key && !rj.endsWith('@g.us') && !rj.endsWith('@newsletter') && rj !== 'status@broadcast' && (!msg.key.fromMe || isSelfChat)) {
            console.log(`[STUB] ${msg.key.id} from=${rj} type=${msg.messageStubType} params=${JSON.stringify(msg.messageStubParameters || []).slice(0, 120)}`);
            const noSession = JSON.stringify(msg.messageStubParameters || []).includes('No matching sessions');
            if (noSession && typeof sock.assertSessions === 'function') {
              global.__stubRebuild = global.__stubRebuild || new Map();
              if (Date.now() - (global.__stubRebuild.get(rj) || 0) > 10 * 60 * 1000) {
                global.__stubRebuild.set(rj, Date.now());
                try { await sock.assertSessions([rj], true); console.log(`[STUB] session keys refresh: ${rj}`); }
                catch (e) { console.error('[STUB] session refresh failed:', e.message); }
              }
            }
            if (typeof sock.requestPlaceholderResend !== 'function') {
              console.warn('[STUB] requestPlaceholderResend is installed Baileys mein nahi hai: Baileys update karein');
            } else {
              try { await sock.requestPlaceholderResend(msg.key); console.log(`[STUB] resend maanga gaya: ${msg.key.id}`); }
              catch (e) { console.error('[STUB] resend request failed:', e.message); }
            }
          }
          return;
        }
        // .gcsniff on ho to: group status post aur revoke (delete) ka asli structure + stanza note karo
        if (sniff.active()) {
          try {
            const m0 = msg.message;
            const own = !!msg.key.fromMe;
            if (gcTrace.gcStatusKeys(m0).length > 0) {
              sniff.add({ bot: cleanNumber, kind: 'status-post', own, remote: sniff.shortJid(msg.key.remoteJid), id: msg.key.id, stanza: sniff.stanzaFor(cleanNumber, msg.key.id), shape: gcTrace.shape(m0, 0, 6) });
            }
            const proto = sniff.findProto(m0);
            if (proto && (proto.type === 0 || proto.type === 'REVOKE')) {
              sniff.add({
                bot: cleanNumber, kind: 'revoke', own, remote: sniff.shortJid(msg.key.remoteJid), id: msg.key.id,
                revokedKey: proto.key ? { ...proto.key, remoteJid: sniff.shortJid(proto.key.remoteJid), participant: sniff.shortJid(proto.key.participant) } : null,
                stanza: sniff.stanzaFor(cleanNumber, msg.key.id), shape: gcTrace.shape(m0, 0, 6),
              });
            }
          } catch (e) { /* sniff kabhi bot ko na roke */ }
        }
        const reaction = msg.message?.reactionMessage;
        if (reaction) {
          if (msg.key?.fromMe && reaction.text === NICE_EMOJI && reaction.key?.id) {
            require('./commands/nice').saveById(sock, reaction.key.id)
              .catch((e) => console.error('[NICE-REACT] failed:', e.message));
          }
          return;
        }
        const wasViewOnce = viewOnceCache.record(msg);
        if (wasViewOnce && !msg.key?.fromMe && VIEWONCE_AUTOSAVE) {
          setTimeout(() => {
            require('./commands/nice').saveById(sock, msg.key.id)
              .then((ok) => { if (ok) console.log(`[AUTOSAVE] ${msg.key.id} self chat mein save`); })
              .catch(() => {});
          }, 800);
        }
        if (msg.key?.remoteJid?.endsWith('@newsletter')) {
          try {
            const cs = await store.getInstanceSettings(cleanNumber);
            const chJid = msg.key.remoteJid;
            // FIX: channel post ki asli id `key.server_id` mein hoti hai (pehle `msg.newsletterServerId` tha jo kabhi aata hi nahi tha)
            if (Array.isArray(cs.channelReact) && cs.channelReact.includes(chJid) && !channelAutoManaged(chJid) && msgAgeSec(msg) <= 120) {
              const serverId = msg.key.server_id || msg.newsletter_server_id || msg.newsletterServerId || msg.key.id;
              const dupKey = `${chJid}:${serverId}`;
              if (!chSeen.has(dupKey)) {
                chSeen.add(dupKey);
                if (chSeen.size > 200) chSeen.delete(chSeen.values().next().value);
                console.log(`[CHREACT] post ${serverId} in ${chJid}`);
                await sock.newsletterReactMessage(chJid, String(serverId), require('./lib/channelTools').CHANNEL_REACT_EMOJI).catch((e) => console.error('[CHREACT] failed:', e.message));
              }
            }
          } catch (e) { /* reaction fail ho to bhi bot chalta rahe */ }
          return;
        }
        if (MAX_MSG_AGE_SEC > 0 && msgAgeSec(msg) > MAX_MSG_AGE_SEC) return;

        if (await handleAntiedit(sock, msg)) return;

        let from = msg.key.remoteJid;
        if (BAILEYS_MAJOR < 7 && from.endsWith('@lid')) {
          let pn = msg.key.remoteJidAlt;
          if (!pn) { try { pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(from); } catch (e) {} }
          if (!pn && msg.key.fromMe && sock.user?.id) pn = sock.user.id;
          if (pn) from = `${pn.split('@')[0].split(':')[0]}@s.whatsapp.net`;
        }
        // Group status (story) kabhi group ke naam se aata hai, kabhi status@broadcast par. Pehle status@broadcast wale
        // seedha return ho jate the (sirf statusView), is liye antistatus unhe kabhi dekhta hi nahi tha.
        // Ab agar us message mein group ka JID mil jaye to usi group ke guard se guzarta hai.
        if (gcTrace.gcStatusKeys(msg.message).length > 0) {
          // own = ye status is hi account ne (maslan phone se) lagaya — guard to nahi chalta, lekin uska structure .gcdiag raw mein
          // dikhta hai (phone ke bheje media status ka structure hamare bheje se milane ke liye)
          const own = !!msg.key.fromMe;
          const who = msg.key.participant || msg.key.participantAlt || null;
          if (from === 'status@broadcast') {
            const gj = gcTrace.groupJidFromStatus(msg);
            gcTrace.add({
              kind: 'route', route: 'status@broadcast', own, group: gj || null, sender: who,
              result: own ? 'apna status (phone se)' : gj ? 'group JID mil gaya — us group ke guard se guzara' : 'group JID message mein nahi mila — guard nahi chal sakta',
              shape: gcTrace.shape(msg.message),
            });
            if (gj && !own) from = gj;
          } else if (from.endsWith('@g.us')) {
            gcTrace.add({ kind: 'route', route: 'group', own, group: from, sender: who, result: own ? 'apna status (phone se)' : 'group chat mein aaya', shape: gcTrace.shape(msg.message) });
          }
        }
        const isGroup = from.endsWith('@g.us');
        const sender = isGroup ? (msg.key.participant || from) : from;
        const isMe = msg.key.fromMe;
        const botNumber = cleanNumber;

        const instanceSettings = await store.getInstanceSettings(botNumber);

        if (from === 'status@broadcast') {
          const gm = msg.message?.groupStatusMessageV2 || msg.message?.groupStatusMessage;
          // FIX: ye unconditionally (har group status par, har group mein) log karta tha.
          // lib/antifeatures.js mein isi tarah ki diagnostic line pehle se GCSTATUS_DEBUG
          // flag ke peeche hai — isay bhi usi flag ke sath consistent kar diya, taake
          // default mein chup rahe, zaroorat par GCSTATUS_DEBUG=1 se wapas chalu ho jaye.
          if (gm && process.env.GCSTATUS_DEBUG === '1') {
            console.log(`[GCSTATUS-DIAG] group status via status@broadcast — participant=${msg.key.participant} participantAlt=${msg.key.participantAlt} fromMe=${msg.key.fromMe} remoteJidAlt=${msg.key.remoteJidAlt}`);
          }
        }

        if (from === 'status@broadcast') {
          if (instanceSettings.statusView) { try { await sock.readMessages([msg.key]); } catch (e) {} }
          return;
        }

        if (instanceSettings.antideleteOn) cacheMessage(msg, botNumber);

        // FIX: sender ka asli phone number (LID chats mein bhi). Pehle `participantPn` dekha jata tha jo Baileys 7 mein nahi aata,
        // is liye LID groups/DMs mein owner/developer/sudo/ban ke faisle galat hote the.
        const senderDigits0 = await senderPN(sock, msg);
        // ban/sudo list mein purani entries LID digits ki bhi ho sakti hain — dono tarah match karte hain
        const senderIds = new Set([senderDigits0, digitsOf(msg.key.participant), isGroup ? '' : digitsOf(msg.key.remoteJid)].filter(Boolean));
        const inList = (list) => Array.isArray(list) && list.some((j) => senderIds.has(digitsOf(j)));

        if (!isMe && inList(instanceSettings.banList)) return;

        const sideEffects = [];
        if (instanceSettings.autoReact && !isMe) {
          const emojis = instanceSettings.reactEmojis?.length ? instanceSettings.reactEmojis : ['👍', '❤️', '😂', '🔥', '👏', '😮'];
          sideEffects.push(sock.sendMessage(from, { react: { text: emojis[Math.floor(Math.random() * emojis.length)], key: msg.key } }).catch(() => {}));
        }
        if (instanceSettings.awayEnabled && !isGroup && !isMe) {
          sideEffects.push(sock.sendMessage(from, { text: `🌙 ${instanceSettings.awayMessage || "I'm away right now."}` }).catch(() => {}));
        }
        if (instanceSettings.afk && isGroup && !isMe) {
          const mentions = msg.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
          const myIds = [botNumber, digitsOf(sock.user?.lid)].filter(Boolean); // LID groups mein mention bot ki LID par aati hai
          if (mentions.some((m) => myIds.includes(digitsOf(m)))) {
            sideEffects.push(sock.sendMessage(from, { text: `💤 AFK: ${instanceSettings.afkReason || 'Away right now'}` }).catch(() => {}));
          }
        }
        if (instanceSettings.autoRead && !isMe) {
          sideEffects.push(sock.readMessages([msg.key]).catch(() => {}));
        }
        if (instanceSettings.autoTyping && !isMe) {
          sideEffects.push(sock.sendPresenceUpdate('composing', from).catch(() => {}));
        }
        if (sideEffects.length) Promise.all(sideEffects).catch(() => {});

        let isSenderAdmin = false;
        let isBotAdmin = false;

        const type = getContentType(msg.message);
        let body = '';
        if (type === 'conversation') {
          body = msg.message.conversation;
        } else if (type === 'extendedTextMessage') {
          body = msg.message.extendedTextMessage.text;
        } else if (type === 'imageMessage') {
          body = msg.message.imageMessage.caption;
        } else if (type === 'videoMessage') {
          body = msg.message.videoMessage.caption;
        }
        const prefix = instanceSettings.prefix || config.DEFAULT_PREFIX;
        const wantsCmd = !!body && body.startsWith(prefix) && !!registry.find(body.slice(prefix.length).trim().split(/[ ,]+/)[0]?.toLowerCase());

        if (isGroup) {
          const gs = await store.getGroupSettings(from);
          const guardOn = !!(gs.antilink || gs.antivoice || gs.antisticker || gs.antivideo || gs.antipic || gs.antigcstatus || gs.antimention || antigcstatusFresh.isOn(from));

          if (guardOn || wantsCmd) {
            try {
              const groupMetadata = await getGroupMeta(sock, from);
              const participants = groupMetadata.participants || [];
              isBotAdmin = botIsAdmin(participants, sock);
              isSenderAdmin = senderIsAdmin(participants, msg);
            } catch (e) {}
          }

          bulkCache.record(from, msg);

          if (guardOn) {
            if (await handleAntiFeatures(sock, msg, from, sender, isBotAdmin, isSenderAdmin, isMe)) return;

            if (await antigcstatusFresh.handle(sock, msg, from, sender, isBotAdmin, isMe)) return;

            if (await handleAntilink(sock, msg, from, sender, isGroup, isBotAdmin, isSenderAdmin)) {
              return;
            }
          }
        } else if (isMe) {
          bulkCache.record(from, msg);
        }

        if (!body) return;

        if (!body.startsWith(prefix)) {
          const low = body.trim().toLowerCase();
          const quotedHere = !!msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
          if (registry.find(low)?.category === 'sad sang') body = prefix + low;
          else if (quotedHere && (low === 'nice' || low === ',nice' || body.trim() === NICE_EMOJI)) body = prefix + 'nice';
        }
        if (!body.startsWith(prefix)) {
          await handleChatbot(sock, msg, from, sender, body, botNumber);
          return;
        }

        const args = body.slice(prefix.length).trim().split(/ +/);
        const firstRaw = args.shift() || '';
        const trigger = firstRaw.split(',')[0].toLowerCase();
        if (firstRaw.includes(',')) args.unshift(firstRaw.slice(trigger.length));
        const text = args.join(' ');

        const cmd = registry.find(trigger);
        if (!cmd) return;

        const senderDigits = senderDigits0; // asli phone number (upar senderPN se)
        const isOwner = isMe || senderDigits === config.OWNER_NUMBER.replace(/[^0-9]/g, '');
        // isInstanceOwner yahan upar le aaye (pehle neeche tha) taake private-mode
        // check mein bhi use ho sake — dekhein neeche wala FIX.
        const isInstanceOwner = isMe || senderDigits === botNumber || inList(instanceSettings.sudoList);

        // FIX: pehle sirf `isOwner` dekha jata tha, jo sirf do cheezein allow karta:
        // (a) khud apne number se self-chat (fromMe), ya (b) GLOBAL config.OWNER_NUMBER
        // (poore fleet ka ek hi master number). Har naye paired number ka DEFAULT mode
        // 'private' hai ("self-only" — jo number pair hua USI ke liye), lekin agar us
        // number ka asal malik self-chat ke bajaye apne kisi AUR phone/number se bot ko
        // msg kare, wo global owner nahi hota to `isOwner` false, aur bot bilkul chup
        // chaap (koi reaction/reply nahi) har command ignore kar deta — .ping/.menu
        // literally koi jawab nahi dete the, bawajood connection online hone ke.
        // Ab is instance ke asal malik (isInstanceOwner: botNumber se match ya
        // sudoList) ko bhi private mode mein allow karte hain.
        if (instanceSettings.mode === 'private' && !isOwner && !isInstanceOwner && trigger !== 'pair' && registry.find(trigger)?.category !== 'sad sang') {
          return;
        }

        if (safety.isRateLimited(`${botNumber}:${sender}`)) {
          // FIX: pehle ye poori tarah chup reh jata tha — koi reaction, koi
          // reply nahi. Agar user ne 1.5s cooldown ke andar dobara bhej dia,
          // ye bilkul silently drop ho jata, aur user ko lagta "bot slow hai
          // / 3-4 baar likhna padta hai" jabke asal mein pehli koshish ja
          // chuki thi, baaki drop ho rahi thin. Ab ek halki reaction dete
          // hain taake pata chale message mil gaya, bas cooldown chal raha hai.
          sock.sendMessage(from, { react: { text: '⌛', key: msg.key } }).catch(() => {});
          return;
        }

        if (instanceSettings.recording) { try { await sock.sendPresenceUpdate('recording', from); } catch (e) {} }

        const cfgForCmd = Object.assign(Object.create(config), { ownerNumber: botNumber });

        const cmdSock = signedSock(sock);

        const ctx = {
          config: cfgForCmd,
          instanceId: botNumber,
          isInstanceOwner,
          rawText: text,
          totalCommands: registry.getAll().length,
          addInstance: (num) => this.addInstance(num),
          sock: cmdSock,
          msg,
          from,
          sender,
          botNumber,
          args,
          text,
          trigger,
          prefix,
          isGroup,
          isOwner,
          fixGroupSession: (groupJid, opts) => sessionFix.fixGroup(sock, listKeyIds, groupJid, opts),
          isDeveloper: !!senderDigits0 && senderDigits0 === String(config.OWNER_NUMBER || '').replace(/[^0-9]/g, ''),
          isAdmin: isSenderAdmin,
          isBotAdmin,
          reply: async (replyText) => {
            try {
              return await cmdSock.sendMessage(from, { text: replyText }, { quoted: msg });
            } catch (e) {
              return await cmdSock.sendMessage(from, { text: replyText });
            }
          },
          react: async (emoji) => {
            try { return await sock.sendMessage(from, { react: { text: emoji, key: msg.key } }); }
            catch (e) { return null; }
          }
        };

        const react = (emoji) => sock.sendMessage(from, { react: { text: emoji, key: msg.key } }).catch(() => {});
        let failed = false;
        const origReply = ctx.reply;
        ctx.reply = (...a) => { if (typeof a[0] === 'string' && a[0].startsWith('❌')) failed = true; return origReply(...a); };
        const silent = cmd.name === 'nice' || cmd.category === 'sad sang';
        if (!silent && CMD_REACT === 'all') react('⏳');
        try {
          await cmd.execute(ctx);
          if (!silent && CMD_REACT !== 'off') react(failed ? '❌' : '✅');
        } catch (e) {
          if (!silent && CMD_REACT !== 'off') react('❌');
          const short = String(e?.message || e).split('\n')[0].slice(0, 160);
          await sock.sendMessage(from, { text: `❌ ${short}` }, { quoted: msg }).catch(() => {});
        }

      } catch (err) {
        console.error('[BOT-MGR] Error processing message:', err?.message, '| chat:', msg?.key?.remoteJid, '| alt:', msg?.key?.remoteJidAlt);
      }
    };
    sock.ev.on('messages.upsert', (chatUpdate) => {
      for (const m of chatUpdate.messages || []) handleOne(m);
    });

    sock.ev.on('messages.update', async (updates) => {
      for (const update of updates) {
        if (update.update?.messageStubType === 68 || update.update?.message === null) {
          await handleAntidelete(sock, update);
        }
      }
    });

    sock.ev.on('groups.update', (updates) => { for (const u of updates || []) if (u.id) groupMetaCache.del(u.id); });
    sock.ev.on('group-participants.update', async (update) => {
      try {
        if (update?.id) groupMetaCache.del(update.id);
        const s = await store.getInstanceSettings(cleanNumber);
        const { id, participants, action } = update;
        if (!['add', 'remove', 'promote', 'demote'].includes(action)) return;
        if (action === 'add' || action === 'remove') {
          const gs = await store.getGroupSettings(id);
          if (action === 'add' && !gs.welcomeOn) return;
          if (action === 'remove' && !gs.goodbyeOn) return;
        }
        if ((action === 'promote' || action === 'demote') && !s.adminAction) return;
        groupMetaCache.del(id);
        const metadata = await getGroupMeta(sock, id);
        for (const part of participants) {
          const jid = typeof part === 'string' ? part : part.id || part.phoneNumber;
          if (!jid) continue;
          // Ek group mein kai bots hon (chahe alag servers par) to welcome/goodbye sirf ek bot bhejta hai
          if ((action === 'add' || action === 'remove') && !(await store.claim(`${action}:${id}:${digitsOf(jid)}`))) continue;
          const tag = `@${jid.split('@')[0]}`;
          if (action === 'add') {
            const tpl = s.welcomeMessage || WELCOME_TEMPLATE;
            const text = tpl.split('{user}').join(tag).split('{group}').join(metadata.subject).split('{count}').join(String(metadata.participants.length));
            let pp = null; try { pp = await sock.profilePictureUrl(jid, 'image'); } catch (e) {}
            await sock.sendMessage(id, pp ? { image: { url: pp }, caption: text, mentions: [jid] } : { text, mentions: [jid] });
          } else if (action === 'remove') {
            const tpl = s.goodbyeMessage || GOODBYE_TEMPLATE;
            await sock.sendMessage(id, { text: tpl.split('{user}').join(tag).split('{group}').join(metadata.subject), mentions: [jid] });
          } else {
            await sock.sendMessage(id, { text: `${tag} was ${action === 'promote' ? 'promoted' : 'demoted'}.`, mentions: [jid] });
          }
        }
      } catch (err) {
        if (!(err?.data === 403 || /forbidden/i.test(err?.message || ''))) console.error('[BOT-MGR] group-participants error:', err.message);
      }
    });

    sock.ev.on('call', async (calls) => {
      const s = await store.getInstanceSettings(cleanNumber);
      if (!s.antiCall) return;
      for (const call of calls) {
        try {
          await sock.rejectCall(call.id, call.from);
          if (s.anticallMessage) await sock.sendMessage(call.from, { text: s.anticallMessage });
        } catch (err) { console.error('[BOT-MGR] anticall error:', err.message); }
      }
    });

    if (pairingPromise) {
      try {
        const code = await Promise.race([
          pairingPromise,
          new Promise((_, reject) => setTimeout(() => reject(new Error('WhatsApp se pairing code lene mein 20s se zyada lag gaye. Dobara koshish karein.')), 20000)),
        ]);
        return { code, number: cleanNumber, status: instanceData.status, replacing: swapMode };
      } catch (err) {
        if (swapMode) {
          // naya pairing fail: sirf pending saaf, purani asli connection waise hi
          await this._abortSwap(cleanNumber, swapToken, sock, auth);
        } else {
          try { sock.ev.removeAllListeners(); } catch (e) {}
          try { sock.end(err); } catch (e) {}
          this.instances.delete(cleanNumber);
        }
        throw err;
      }
    }

    return instanceData;
  }

  getActiveCount() {
    let count = 0;
    this.instances.forEach(i => {
      if (i.status === 'online') count++;
    });
    return count;
  }
}

const botManager = new BotManager();
module.exports = botManager;
