require('dotenv').config();
const express    = require('express');
const cors       = require('cors');
const path       = require('path');
const connectMongo = require('./config/mongodb');

const app = express();

// Middleware
app.use(cors({ origin: 'http://localhost:5500' })); // update with your frontend origin
app.use(express.json());

// Serve uploaded product images
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Serve frontend files (if running together)
app.use(express.static(path.join(__dirname, '../frontend')));

// Routes
app.use('/api/auth',     require('./routes/auth'));
app.use('/api/owner',    require('./routes/owner'));
app.use('/api/manager',  require('./routes/manager'));
app.use('/api/customer', require('./routes/customer'));

// Start
const PORT = process.env.PORT || 3000;
connectMongo().then(() => {
  app.listen(PORT, () => console.log(`TextileOS running on http://localhost:${PORT}`));
});