const express = require('express');
const path = require('path');
const { createClient } = require('@libsql/client');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Turso se connect
const turso = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

// API 1: Saari chats ki list nikalna
app.get('/api/chats', async (req, res) => {
    try {
        const result = await turso.execute(`
            SELECT chat_jid, session_id, MAX(timestamp) as last_time, 
            (SELECT message_text FROM chat_messages m2 WHERE m2.chat_jid = m1.chat_jid ORDER BY timestamp DESC LIMIT 1) as last_message
            FROM chat_messages m1
            GROUP BY chat_jid
            ORDER BY last_time DESC
        `);
        res.json(result.rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// API 2: Kisi specific chat ke messages nikalna
app.get('/api/messages/:jid', async (req, res) => {
    try {
        const jid = req.params.jid;
        const result = await turso.execute({
            sql: `SELECT * FROM chat_messages WHERE chat_jid = ? ORDER BY timestamp ASC LIMIT 100`,
            args: [jid]
        });
        res.json(result.rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// API 3: Dashboard se message bhejna
app.post('/api/send', async (req, res) => {
    try {
        const { jid, text, session_id } = req.body;
        
        // Global botManager se bot ka socket dhoondo
        const instance = global.botManager?.instances.get(session_id);
        
        if (!instance || !instance.sock) {
            return res.status(404).json({ error: 'Bot offline hai ya session nahi mila' });
        }
        
        await instance.sock.sendMessage(jid, { text });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Main page serve karna
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`✅ Admin Dashboard Server chal raha hai port ${PORT} par`);
});
