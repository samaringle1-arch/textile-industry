const mysql = require('mysql2/promise');

/**
 * Automatically creates the database and all required tables 
 * if they don't exist, and seeds demo data.
 */
async function initializeDatabase() {
  const dbName = process.env.MYSQL_DB || 'textileos';
  
  const connectionConfig = {
    host: process.env.MYSQL_HOST || 'localhost',
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    multipleStatements: true
  };

  let pool;
  try {
    console.log('--- Initializing Database ---');

    // 1. Create a temporary connection to verify/create the DB
    const tempConn = await mysql.createConnection(connectionConfig);
    await tempConn.query(`CREATE DATABASE IF NOT EXISTS ${dbName}`);
    console.log(`Database '${dbName}' verified/created.`);
    await tempConn.end();

    // 2. Now create a pool specifically for initialization
    pool = mysql.createPool({ ...connectionConfig, database: dbName });

    // 3. Create Tables
    console.log('Creating tables...');

    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        user_id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(100) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        role ENUM('owner', 'manager', 'customer') NOT NULL,
        status ENUM('active', 'suspended', 'deleted') DEFAULT 'active',
        customer_id INT,
        last_login TIMESTAMP NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS products (
        product_id INT AUTO_INCREMENT PRIMARY KEY,
        product_name VARCHAR(100) NOT NULL,
        category VARCHAR(50),
        colour VARCHAR(30),
        unit_price DECIMAL(10,2),
        cost_price DECIMAL(10,2),
        unit_type VARCHAR(20) DEFAULT 'unit',
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS inventory (
        product_id INT PRIMARY KEY,
        quantity DECIMAL(10,2) DEFAULT 0,
        reorder_level DECIMAL(10,2) DEFAULT 10
      );

      CREATE TABLE IF NOT EXISTS customers (
        customer_id INT PRIMARY KEY,
        company_name VARCHAR(150),
        contact_person VARCHAR(100),
        phone VARCHAR(20),
        address TEXT,
        gstin VARCHAR(20),
        balance DECIMAL(15,2) DEFAULT 0,
        FOREIGN KEY (customer_id) REFERENCES users(user_id)
      );

      CREATE TABLE IF NOT EXISTS orders (
        order_id INT AUTO_INCREMENT PRIMARY KEY,
        customer_id INT,
        total_amount DECIMAL(12,2),
        status ENUM('pending', 'processing', 'shipped', 'delivered', 'cancelled') DEFAULT 'pending',
        expected_date DATE,
        order_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(customer_id)
      );

      CREATE TABLE IF NOT EXISTS order_items (
        order_id INT,
        product_id INT,
        quantity DECIMAL(10,2),
        unit_price DECIMAL(10,2),
        PRIMARY KEY (order_id, product_id)
      );

      CREATE TABLE IF NOT EXISTS product_images (
        image_id INT AUTO_INCREMENT PRIMARY KEY,
        product_id INT,
        image_url VARCHAR(255),
        alt_text VARCHAR(100),
        is_primary BOOLEAN DEFAULT FALSE,
        uploaded_by INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS notifications (
        notification_id INT AUTO_INCREMENT PRIMARY KEY,
        for_user_id INT,
        type VARCHAR(50),
        message TEXT,
        is_read BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS activity_logs (
        log_id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT,
        user_name VARCHAR(100),
        user_role ENUM('owner','manager','customer') DEFAULT 'customer',
        action VARCHAR(100) NOT NULL,
        entity VARCHAR(50),
        entity_id INT,
        detail JSON,
        ip VARCHAR(45),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS product_requests (
        request_id INT AUTO_INCREMENT PRIMARY KEY,
        requested_by INT,
        product_name VARCHAR(100),
        category VARCHAR(50),
        price_min DECIMAL(10,2),
        price_max DECIMAL(10,2),
        unit_type VARCHAR(20),
        demand_reason TEXT,
        status ENUM('pending', 'approved', 'rejected') DEFAULT 'pending',
        reviewed_by INT,
        review_note TEXT,
        reviewed_at TIMESTAMP NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS employees (
        employee_id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(100),
        role VARCHAR(50),
        salary DECIMAL(10,2),
        status ENUM('active', 'inactive') DEFAULT 'active'
      );
    `);

    // 4. Seed Demo Data
    const [userRows] = await pool.query('SELECT COUNT(*) as count FROM users');
    if (userRows[0].count === 0) {
      console.log('Seeding demo accounts...');
      const bcrypt = require('bcryptjs');
      const ownerPass = await bcrypt.hash('owner123', 10);
      const managerPass = await bcrypt.hash('manager123', 10);
      const customerPass = await bcrypt.hash('customer123', 10);

      await pool.query(`
        INSERT INTO users (name, email, password_hash, role) VALUES 
        ('Rajesh Kumar', 'owner@textileos.in', ?, 'owner'),
        ('Amit Sharma', 'amit@textileos.in', ?, 'manager'),
        ('Blue Star Exports', 'orders@bluestar.com', ?, 'customer')
      `, [ownerPass, managerPass, customerPass]);

      await pool.query(`
        INSERT INTO products (product_name, category, colour, unit_price, cost_price, unit_type) VALUES 
        ('Premium Cotton Bolt', 'Cotton', 'White', 450.00, 280.00, 'roll'),
        ('Silk Saree Grade A', 'Silk', 'Crimson', 2500.00, 1400.00, 'unit'),
        ('Linen Weave', 'Linen', 'Beige', 600.00, 420.00, 'meter')
      `);

      await pool.query(`INSERT INTO inventory (product_id, quantity, reorder_level) VALUES (1, 15, 10), (2, 5, 8), (3, 50, 20)`);
      await pool.query(`INSERT INTO employees (name, role, salary) VALUES ('Vikram Singh', 'Weaver', 25000), ('Priya Das', 'Designer', 45000)`);
      
      console.log('Demo data seeded successfully!');
    }

    await pool.end();
    console.log('--- Database Setup Complete ---');
  } catch (err) {
    if (pool) await pool.end().catch(() => {});
    console.error('Database initialization failed:', err);
    throw err; // Propagate to server start
  }
}

module.exports = initializeDatabase;
