const { MongoClient } = require('mongodb');

let client;
let db;

async function connectDB() {
    if (db) return db;

    // Heroku se tumhara purana MONGODB_URI uthayega
    const uri = process.env.MONGODB_URI; 

    if (!uri) {
        console.error("❌ MONGODB_URI nahi mila! Heroku config check karo.");
        return null;
    }

    try {
        client = new MongoClient(uri);
        await client.connect();
        
        // Database automatically select ho jayega URI se
        db = client.db(); 
        
        console.log("✅ Admin Panel Database Connected!");
        return db;
    } catch (error) {
        console.error("❌ Database connection error:", error);
    }
}

module.exports = { connectDB };
