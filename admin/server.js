const express = require('express');
const path = require('path');
// Baad mein inko use karenge
// const { connectDB } = require('./db'); 
// const { initDB } = require('./messageStore');

const app = express();
// Heroku apna port khud deta hai, local par 5000 chalega
const PORT = process.env.PORT || 5000; 

// JSON data read karne ke liye
app.use(express.json());

// Dashboard ki HTML/CSS/JS files serve karne ke liye
app.use(express.static(path.join(__dirname, 'public')));

// Jab koi main page khole, to index.html dikhao
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Server start karo
app.listen(PORT, () => {
    console.log(`✅ Admin Dashboard Server chal raha hai port ${PORT} par`);
    // connectDB(); // Baad mein chalu karenge
    // initDB();    // Baad mein chalu karenge
});
