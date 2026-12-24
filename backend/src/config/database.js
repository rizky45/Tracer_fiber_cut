'use strict';

const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || '127.0.0.1',
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER || 'tfc_user',
  password: process.env.MYSQL_PASSWORD || '',
  database: process.env.MYSQL_DATABASE || 'tracer_fiber_cut',
  waitForConnections: true,
  connectionLimit: 6, // Hemat RAM pada Raspberry Pi 3 (1 GB)
  queueLimit: 30,
  decimalNumbers: true,
  timezone: 'Z',
});

module.exports = pool;
