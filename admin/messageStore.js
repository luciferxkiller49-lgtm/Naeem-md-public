// Turso Client import kar rahe hain
const { createClient } = require('@libsql/client');

// Turso se connect ho rahe hain (Heroku config vars se uthayega)
const turso = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

// Table banane ka function (agar pehle se na ho)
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
        console.log("✅ Turso Chat Database Ready!");
    } catch (error) {
        // Error aaye to bas log karo, bot ko mat batao
        console.error("❌ Turso Init Error (Bot par koi asar nahi):", error.message);
    }
}

// Yeh function bot se call hoga (Chup chap save karega)
async function saveMessageSilently(data) {
    try {
        await turso.execute({
            sql: `INSERT INTO chat_messages (session_id, chat_jid, sender_jid, message_text, is_from_me, timestamp) VALUES (?, ?, ?, ?, ?, ?)`,
            args: [
                data.sessionId, 
                data.chatJid, 
                data.senderJid, 
                data.text, 
                data.isFromMe ? 1 : 0, 
                data.timestamp
            ]
        });
    } catch (error) {
        // AGAR YAHAN ERROR AAYE TO BOT KUCH NAHI KAREGA, BAS CHOOP HO JAYEGA
        console.error("⚠️ Silent Save Error (Bot safe hai):", error.message);
    }
}

module.exports = { initDB, saveMessageSilently };
