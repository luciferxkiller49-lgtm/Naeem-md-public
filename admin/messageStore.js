const { createClient } = require('@libsql/client');

const turso = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

async function initDB() {
    try {
        await turso.execute(`
            CREATE TABLE IF NOT EXISTS chat_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT,
                chat_jid TEXT,
                sender_jid TEXT,
                message_text TEXT,
                is_from_me BOOLEAN,
                timestamp INTEGER
            );
        `);
        console.log("✅ Turso Chat Database Ready (from messageStore)!");
    } catch (error) {
        console.error("❌ Turso Init Error:", error.message);
    }
}

async function saveMessageSilently(data) {
    try {
        console.log(`[TURSO SAVE] Saving message from ${data.senderJid} to DB...`);
        await turso.execute({
            sql: `INSERT INTO chat_messages (session_id, chat_jid, sender_jid, message_text, is_from_me, timestamp) VALUES (?, ?, ?, ?, ?, ?)`,
            args: [
                String(data.sessionId || 'unknown'), 
                String(data.chatJid), 
                String(data.senderJid), 
                String(data.text), 
                data.isFromMe ? 1 : 0, 
                data.timestamp
            ]
        });
        console.log(`[TURSO SAVE] ✅ Message saved successfully!`);
    } catch (error) {
        console.error("⚠️ Turso Save Error:", error.message);
    }
}

module.exports = { initDB, saveMessageSilently };
