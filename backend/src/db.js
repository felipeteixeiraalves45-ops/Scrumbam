const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'mysql',
  port: process.env.DB_PORT || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASS || '937669',
  database: process.env.DB_NAME || 'banco_scrumban',
  waitForConnections: true,
  connectionLimit: 20,
  timezone: '-03:00'
});

module.exports = pool;
