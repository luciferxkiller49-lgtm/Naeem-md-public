const express = require('express');
const path = require('path');
const { createClient } = require('@libsql/client');

const router = express.Router(); // Express app ki jagah Router use kiya

const turso = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

router.get('/api/chats', async (req, res) => {
    // ... (wahi purana code)
    try {
        const result = await turso.execute(`
            SELECT chat_jid, session_id, MAX(timestamp) as last_time, 
            (SELECT message_text FROM chat_messages m2 WHERE m2.chat_jid = m1.chat_jid ORDER BY timestamp DESC LIMIT 1) as last_message
            FROM chat_messages m1 GROUP BY chat_jid ORDER BY last_time DESC
        `);
        res.json(result.rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/api/messages/:jid', async (req, res) => {
    // ... (wahi purana code)
    try {
        const result = await turso.execute({
            sql: `SELECT * FROM chat_messages WHERE chat_jid = ? ORDER BY timestamp ASC LIMIT 100`,
            args: [req.params.jid]
        });
        res.json(result.rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/api/send', async (req, res) => {
    // ... (wahi purana code)
    try {
        const { jid, text, session_id } = req.body;
        const instance = global.botManager?.instances.get(session_id);
        if (!instance || !instance.sock) return res.status(404).json({ error: 'Bot offline' });
        await instance.sock.sendMessage(jid, { text });
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Static files serve karo
router.use(express.static(path.join(__dirname, 'public')));

// Main page
router.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

module.exports = router; // App export ki jagah Router export kiya
