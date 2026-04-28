require('dotenv').config();
const express      = require('express');
const cors         = require('cors');
const path         = require('path');
const connectMongo = require('./config/mongodb');

const app = express();

app.use(cors({ origin: 'http://localhost:5500' }));
app.use(express.json());

// Serve uploaded product images
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Serve frontend files
app.use(express.static(path.join(__dirname, '../frontend')));

// Routes
app.use('/api/auth',     require('./routes/auth'));
app.use('/api/owner',    require('./routes/owner'));
app.use('/api/manager',  require('./routes/manager'));
app.use('/api/customer', require('./routes/customer'));

// Global error handler — catches unhandled errors, returns JSON not HTML
app.use((err, req, res, next) => {
  console.error('[Server Error]', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

const PORT = process.env.PORT || 3000;
connectMongo().then(() => {
  app.listen(PORT, () => {
    console.log(`TextileOS running on http://localhost:${PORT}`);
    console.log('Features: Logs ✓  Analytics ✓  RAG ✓  PDF Export ✓');
  });
});