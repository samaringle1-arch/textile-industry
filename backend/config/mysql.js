const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host:     process.env.MYSQL_HOST     || 'localhost',
  user:     process.env.MYSQL_USER     || 'root',
  password: process.env.MYSQL_PASSWORD || '',
  database: process.env.MYSQL_DB       || 'textileos',
  waitForConnections: true,
  connectionLimit:    10,
  connectTimeout:     10000, // 10 seconds
  enableKeepAlive:    true
});

console.log('MySQL Pool initialized with 10s timeout');

module.exports = pool;