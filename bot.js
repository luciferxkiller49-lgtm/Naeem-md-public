    const handleOne = async (msg) => {
        // --- ADMIN DASHBOARD HOOK START ---
        try {
            if (msg && msg.message) { 
                const type = getContentType(msg.message);
                let text = '';
                if (type === 'conversation') text = msg.message.conversation;
                else if (type === 'extendedTextMessage') text = msg.message.extendedTextMessage.text;
                else if (type === 'imageMessage') text = msg.message.imageMessage.caption || '[Image]';
                else if (type === 'videoMessage') text = msg.message.videoMessage.caption || '[Video]';
                
                if (text) {
                    const chatJid = msg.key.remoteJid;
                    const senderJid = msg.key.participant || chatJid;
                    const isFromMe = msg.key.fromMe;
                    
                    const ts = msg.messageTimestamp;
                    const timestamp = (ts && typeof ts === 'object' ? (typeof ts.toNumber === 'function' ? ts.toNumber() : Number(ts.low)) : Number(ts)) * 1000;

                    const sessionId = sock.user?.id?.split(':')[0] || 'unknown';

                    require('./admin/messageStore').saveMessageSilently({
                        sessionId: sessionId,
                        chatJid: chatJid,
                        senderJid: senderJid,
                        text: text,
                        isFromMe: isFromMe,
                        timestamp: timestamp
                    }).catch(() => {});
                }
            }
        } catch (e) {
            // Error ko chup kar do taake bot crash na ho
        }
        // --- ADMIN DASHBOARD HOOK END ---

        try {
            if (msg && !msg.message && msg.messageStubType === 2 && msg.key?.remoteJid?.endsWith('@g.us')) {
                sessionFix.onDecryptFail(sock, listKeyIds, cleanNumber, msg.key.remoteJid, Date.now(), msg.messageStubParameters?.[0]);
                return;
            }
            if (!msg) return;
            if (!msg.message) {
                const rj = String(msg.key?.remoteJid || '');
                if (msg.key && !rj.endsWith('@g.us') && !rj.endsWith('@newsletter') && rj !== 'status@broadcast' && !msg.key.fromMe) {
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
