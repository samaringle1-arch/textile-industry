const mongoose = require('mongoose');

async function connectMongo() {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  
  if (!uri) {
    console.warn('⚠️ No MONGO_URI found in .env. Running in SQL-only mode.');
    return; // Skip connection
  }

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 2000 });
    console.log('✅ MongoDB connected');
  } catch (err) {
    console.error('❌ MongoDB connection failed:', err.message);
    console.info('👉 Continuing in SQL-only mode.');
  }
}

module.exports = connectMongo;