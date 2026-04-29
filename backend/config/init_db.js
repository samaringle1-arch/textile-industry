const mysql = require('mysql2/promise');

/**
 * Creates the database, all tables, and seeds comprehensive demo data.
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

    // 1. Create database if not exists
    const tempConn = await mysql.createConnection(connectionConfig);
    await tempConn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\``);
    console.log(`Database '${dbName}' verified/created.`);
    await tempConn.end();

    // 2. Pool for table creation
    pool = mysql.createPool({ ...connectionConfig, database: dbName });

    console.log('Creating tables...');

    // --- TABLES ---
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
      )
    `);

    await pool.query(`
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
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS inventory (
        product_id INT PRIMARY KEY,
        quantity DECIMAL(10,2) DEFAULT 0,
        reorder_level DECIMAL(10,2) DEFAULT 10
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS customers (
        customer_id INT PRIMARY KEY,
        company_name VARCHAR(150),
        contact_person VARCHAR(100),
        phone VARCHAR(20),
        address TEXT,
        gstin VARCHAR(20),
        balance DECIMAL(15,2) DEFAULT 0
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS suppliers (
        supplier_id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(100),
        category VARCHAR(50),
        city VARCHAR(50),
        lead_time_days INT DEFAULT 7,
        rating DECIMAL(2,1) DEFAULT 4.0,
        status ENUM('active','inactive','delayed') DEFAULT 'active',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS orders (
        order_id INT AUTO_INCREMENT PRIMARY KEY,
        customer_id INT,
        total_amount DECIMAL(12,2),
        status ENUM('pending', 'processing', 'shipped', 'delivered', 'cancelled') DEFAULT 'pending',
        expected_date DATE,
        order_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS order_items (
        order_id INT,
        product_id INT,
        quantity DECIMAL(10,2),
        unit_price DECIMAL(10,2),
        PRIMARY KEY (order_id, product_id)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS product_images (
        image_id INT AUTO_INCREMENT PRIMARY KEY,
        product_id INT,
        image_url VARCHAR(255),
        alt_text VARCHAR(100),
        is_primary BOOLEAN DEFAULT FALSE,
        uploaded_by INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        notification_id INT AUTO_INCREMENT PRIMARY KEY,
        for_user_id INT,
        type VARCHAR(50),
        message TEXT,
        is_read BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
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
      )
    `);

    await pool.query(`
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
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS employees (
        employee_id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(100),
        role VARCHAR(50),
        department VARCHAR(50) DEFAULT 'General',
        salary DECIMAL(10,2),
        status ENUM('active', 'inactive') DEFAULT 'active'
      )
    `);

    // --- SEED DATA (only if users table is empty) ---
    const [userRows] = await pool.query('SELECT COUNT(*) as count FROM users');
    if (userRows[0].count === 0) {
      console.log('Seeding demo data...');
      const bcrypt = require('bcryptjs');
      const ownerHash = await bcrypt.hash('owner123', 10);
      const managerHash = await bcrypt.hash('manager123', 10);
      const manager2Hash = await bcrypt.hash('manager123', 10);
      const c1Hash = await bcrypt.hash('customer123', 10);
      const c2Hash = await bcrypt.hash('customer123', 10);
      const c3Hash = await bcrypt.hash('customer123', 10);

      // Users (owner=1, manager=2, manager2=3, customer1=4, customer2=5, customer3=6)
      await pool.query(`
        INSERT INTO users (name, email, password_hash, role, status) VALUES
        ('Rajesh Kumar',      'owner@textileos.in',    ?, 'owner',    'active'),
        ('Amit Sharma',       'amit@textileos.in',     ?, 'manager',  'active'),
        ('Sunita Rao',        'sunita@textileos.in',   ?, 'manager',  'active'),
        ('Blue Star Exports', 'orders@bluestar.com',   ?, 'customer', 'active'),
        ('Meera Fabrics',     'meera@meerafab.in',     ?, 'customer', 'active'),
        ('Kaveri Stores',     'buy@kaveri.com',        ?, 'customer', 'suspended')
      `, [ownerHash, managerHash, manager2Hash, c1Hash, c2Hash, c3Hash]);

      // Set customer_id = user_id for customer users
      await pool.query(`UPDATE users SET customer_id = user_id WHERE role = 'customer'`);

      // Customers table entries
      await pool.query(`
        INSERT INTO customers (customer_id, company_name, contact_person, phone, address, gstin) VALUES
        (4, 'Blue Star Exports',  'Ravi Patel',   '9876543210', '14 Commerce Road, Mumbai 400001',    '27AABCU9603R1ZM'),
        (5, 'Meera Fabrics',      'Meera Joshi',  '9988776655', '45 Textile Lane, Ahmedabad 380001',  '24AADCM1234P1Z5'),
        (6, 'Kaveri Stores',      'Kaveri Devi',  '8877665544', '12 Silk Bazaar, Surat 395001',       '24AABCK5678Q1Z3')
      `);

      // Products (6 products)
      await pool.query(`
        INSERT INTO products (product_name, category, colour, unit_price, cost_price, unit_type) VALUES
        ('Premium Cotton Fabric', 'Cotton',    'Natural White', 300.00, 195.00, 'metre'),
        ('Silk Dupatta',          'Silk',      'Royal Blue',    500.00, 350.00, 'piece'),
        ('Linen Blend Roll',      'Linen',     'Beige',         310.00, 250.00, 'metre'),
        ('Wool Shawl',            'Wool',      'Charcoal',      750.00, 525.00, 'piece'),
        ('Polyester Saree',       'Synthetic', 'Multi',         250.00, 205.00, 'piece'),
        ('Cotton Kurta Fabric',   'Cotton',    'Ivory',         200.00, 165.00, 'metre')
      `);

      // Inventory
      await pool.query(`
        INSERT INTO inventory (product_id, quantity, reorder_level) VALUES
        (1, 2400, 500), (2, 320, 100), (3, 180, 200),
        (4, 440, 100), (5, 95, 150),  (6, 1100, 300)
      `);

      // Suppliers
      await pool.query(`
        INSERT INTO suppliers (name, category, city, lead_time_days, rating, status) VALUES
        ('Ahmedabad Cotton Mills', 'Cotton',    'Ahmedabad', 7,  4.8, 'active'),
        ('Surat Silk House',       'Silk',      'Surat',     10, 4.6, 'active'),
        ('Bhiwandi Linen Co.',     'Linen',     'Mumbai',    12, 4.2, 'delayed'),
        ('Ludhiana Wool Traders',  'Wool',      'Ludhiana',  14, 4.5, 'active'),
        ('Silvassa Poly Works',    'Synthetic', 'Silvassa',  5,  4.0, 'active')
      `);

      // Employees
      await pool.query(`
        INSERT INTO employees (name, role, department, salary) VALUES
        ('Arjun Mehta',  'Head',            'Production',      85000),
        ('Priya Nair',   'Manager',         'Quality Control', 62000),
        ('Suresh Babu',  'Senior Operator', 'Weaving',         42000),
        ('Deepa Singh',  'Lead Designer',   'Design',          58000),
        ('Ravi Gupta',   'Supervisor',      'Logistics',       38000),
        ('Anita Sharma', 'Accountant',      'Accounts',        46000)
      `);

      // Orders (spread across recent months for chart data)
      await pool.query(`
        INSERT INTO orders (customer_id, total_amount, status, expected_date, order_date, created_at) VALUES
        (4, 124000, 'shipped',    '2025-05-10', '2025-04-24 10:00:00', '2025-04-24 10:00:00'),
        (4, 86500,  'processing', '2025-05-15', '2025-04-23 14:00:00', '2025-04-23 14:00:00'),
        (5, 210000, 'pending',    '2025-05-20', '2025-04-22 09:00:00', '2025-04-22 09:00:00'),
        (5, 65000,  'delivered',  '2025-04-20', '2025-04-18 11:00:00', '2025-04-18 11:00:00'),
        (6, 98000,  'cancelled',  '2025-04-25', '2025-04-20 16:00:00', '2025-04-20 16:00:00'),
        (4, 150000, 'delivered',  '2025-03-15', '2025-03-05 10:00:00', '2025-03-05 10:00:00'),
        (5, 95000,  'delivered',  '2025-03-20', '2025-03-10 12:00:00', '2025-03-10 12:00:00'),
        (4, 180000, 'delivered',  '2025-02-28', '2025-02-15 08:00:00', '2025-02-15 08:00:00'),
        (5, 72000,  'delivered',  '2025-02-20', '2025-02-10 09:00:00', '2025-02-10 09:00:00'),
        (4, 200000, 'delivered',  '2025-01-25', '2025-01-12 14:00:00', '2025-01-12 14:00:00')
      `);

      // Order Items (linking orders to products)
      await pool.query(`
        INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES
        (1, 1, 400, 300.00),  (1, 6, 20,  200.00),
        (2, 2, 173, 500.00),
        (3, 1, 700, 300.00),
        (4, 3, 200, 310.00),  (4, 6, 25,  200.00),
        (5, 5, 392, 250.00),
        (6, 1, 500, 300.00),
        (7, 2, 190, 500.00),
        (8, 4, 240, 750.00),
        (9, 3, 230, 310.00),
        (10, 1, 650, 300.00), (10, 6, 50, 200.00)
      `);

      // Product Requests (pending ones for owner to approve/reject)
      await pool.query(`
        INSERT INTO product_requests (requested_by, product_name, category, price_min, price_max, unit_type, demand_reason) VALUES
        (2, 'Bamboo Linen Blend',       'Linen',     280, 340, 'metre', 'Growing demand from eco-conscious buyers. Competitors already stocking this.'),
        (3, 'Printed Georgette Saree',   'Synthetic', 420, 520, 'piece', 'Festival season demand. 3 wholesale customers have asked specifically.'),
        (2, 'Heavy Wool Blanket',        'Wool',      900, 1200,'piece', 'Winter stock preparation. High margin potential.')
      `);

      console.log('Demo data seeded successfully!');
    }

    await pool.end();
    console.log('--- Database Setup Complete ---');
  } catch (err) {
    if (pool) await pool.end().catch(() => {});
    console.error('Database initialization failed:', err);
    throw err;
  }
}

module.exports = initializeDatabase;
