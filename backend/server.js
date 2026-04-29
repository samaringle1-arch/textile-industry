require('dotenv').config();
const express    = require('express');
const cors       = require('cors');
const path       = require('path');
const connectMongo = require('./config/mongodb');
const initializeDatabase = require('./config/init_db');

const app = express();
const { requestLogger } = require('./middleware/logger');

// Middleware
app.use(cors({ origin: 'http://localhost:5500' })); // update with your frontend origin
app.use(express.json());
app.use(requestLogger);

// Serve uploaded product images
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Serve frontend files (if running together)
app.use(express.static(path.join(__dirname, '../frontend')));

// Root path — serve login.html explicitly
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/login.html'));
});

// Routes
app.use('/api/auth',     require('./routes/auth'));
app.use('/api/owner',    require('./routes/owner'));
app.use('/api/manager',  require('./routes/manager'));
app.use('/api/customer', require('./routes/customer'));

// Start
const PORT = process.env.PORT || 3000;
connectMongo()
  .then(async () => {
    // Initialize MySQL Tables
    await initializeDatabase();

    const server = app.listen(PORT, () => {
      console.log(`TextileOS running on http://localhost:${PORT}`);
    });
    
    server.on('error', (err) => {
      console.error('Server failed to start:', err);
      process.exit(1);
    });
  })
  .catch(err => {
    console.error('Initial startup failed:', err);
    process.exit(1);
  });