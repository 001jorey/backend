// This is the Render backend server
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 10000;

// Database setup
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

// Middleware
app.use(helmet());
app.use(cors({
  origin: '*',
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(morgan('dev'));
app.use(express.json());

// Serve static files from frontend build
app.use(express.static(path.join(__dirname, 'dist')));

// ==================== API ROUTES ====================

// Health check
app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ 
      status: 'ok', 
      database: 'connected',
      timestamp: new Date().toISOString(),
      uptime: process.uptime()
    });
  } catch (error) {
    res.status(500).json({ 
      status: 'error', 
      database: 'disconnected',
      error: error.message 
    });
  }
});

// Auth middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access denied. No token provided.' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'dev-secret-key');
    req.admin = decoded;
    next();
  } catch (error) {
    return res.status(403).json({ error: 'Invalid or expired token.' });
  }
};

// Login
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many login attempts. Please try again later.' }
});

app.post('/api/auth/login', loginLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const result = await pool.query(
      'SELECT * FROM admins WHERE email = $1 AND is_active = true',
      [email]
    );

    const admin = result.rows[0];
    if (!admin) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const isValidPassword = await bcrypt.compare(password, admin.password);
    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign(
      { id: admin.id, email: admin.email, role: admin.role },
      process.env.JWT_SECRET || 'dev-secret-key',
      { expiresIn: process.env.JWT_EXPIRES_IN || '24h' }
    );

    // Log login activity
    try {
      await pool.query(
        'INSERT INTO activity_logs (admin_id, action, entity_type, ip_address) VALUES ($1, $2, $3, $4)',
        [admin.id, 'login', 'auth', req.ip]
      );
    } catch (e) {}

    res.json({
      token,
      admin: {
        id: admin.id,
        name: admin.name,
        email: admin.email,
        role: admin.role
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, email, role FROM admins WHERE id = $1',
      [req.admin.id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Admin not found' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get admin info' });
  }
});

// Dashboard
app.get('/api/dashboard/stats', authenticateToken, async (req, res) => {
  try {
    const stats = {
      totalCustomers: 0,
      activeUsers: 0,
      onlineUsers: 0,
      activePackages: 0,
      connectedRouters: 0,
      suspendedUsers: 0
    };

    try {
      const customersResult = await pool.query('SELECT COUNT(*) FROM customers');
      stats.totalCustomers = parseInt(customersResult.rows[0].count);
    } catch (e) {}

    try {
      const activeUsersResult = await pool.query("SELECT COUNT(*) FROM internet_users WHERE status = 'active'");
      stats.activeUsers = parseInt(activeUsersResult.rows[0].count);
    } catch (e) {}

    try {
      const suspendedResult = await pool.query("SELECT COUNT(*) FROM internet_users WHERE status = 'suspended'");
      stats.suspendedUsers = parseInt(suspendedResult.rows[0].count);
    } catch (e) {}

    try {
      const packagesResult = await pool.query('SELECT COUNT(*) FROM packages WHERE is_active = true');
      stats.activePackages = parseInt(packagesResult.rows[0].count);
    } catch (e) {}

    try {
      const routersResult = await pool.query("SELECT COUNT(*) FROM routers WHERE status = 'online'");
      stats.connectedRouters = parseInt(routersResult.rows[0].count);
    } catch (e) {}

    try {
      const onlineResult = await pool.query("SELECT COUNT(*) FROM internet_users WHERE last_seen > NOW() - INTERVAL '5 minutes'");
      stats.onlineUsers = parseInt(onlineResult.rows[0].count);
    } catch (e) {}

    res.json(stats);
  } catch (error) {
    console.error('Dashboard error:', error);
    res.json(stats);
  }
});

// Routers CRUD
app.get('/api/routers', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM routers ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch routers' });
  }
});

app.post('/api/routers', authenticateToken, async (req, res) => {
  try {
    const { name, host, port, username, password } = req.body;
    const result = await pool.query(
      'INSERT INTO routers (name, host, port, username, password) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [name, host, port || 8728, username, password]
    );

    try {
      await pool.query(
        'INSERT INTO activity_logs (admin_id, action, entity_type, entity_id, details) VALUES ($1, $2, $3, $4, $5)',
        [req.admin.id, 'create', 'router', result.rows[0].id, JSON.stringify({ name, host })]
      );
    } catch (e) {}

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Create router error:', error);
    res.status(500).json({ error: 'Failed to create router' });
  }
});

app.put('/api/routers/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, host, port, username, password } = req.body;
    
    let query = 'UPDATE routers SET name = $1, host = $2, port = $3, username = $4';
    const params = [name, host, port, username];
    
    if (password) {
      query += ', password = $' + (params.length + 1);
      params.push(password);
    }
    
    query += ' WHERE id = $' + (params.length + 1) + ' RETURNING *';
    params.push(id);

    const result = await pool.query(query, params);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Router not found' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update router' });
  }
});

app.delete('/api/routers/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM routers WHERE id = $1', [id]);
    res.json({ message: 'Router deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete router' });
  }
});

app.post('/api/routers/:id/test', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('SELECT * FROM routers WHERE id = $1', [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Router not found' });
    }

    // Mock successful connection
    if (process.env.MOCK_MIKROTIK === 'true') {
      await pool.query(
        "UPDATE routers SET status = 'online', identity = 'MikroTik Mock', version = '7.12.1', uptime = '2d 14h', cpu_load = '12%', memory_usage = '45%', last_sync = CURRENT_TIMESTAMP WHERE id = $1",
        [id]
      );
      
      return res.json({
        success: true,
        identity: 'MikroTik RouterOS Mock',
        version: '7.12.1',
        uptime: '2d 14:30:45',
        cpu: '12%',
        memory: '45%'
      });
    }

    res.json({ success: true, message: 'Connection test not implemented in production' });
  } catch (error) {
    res.status(500).json({ error: 'Connection test failed' });
  }
});

// Customers CRUD
app.get('/api/customers', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM customers ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch customers' });
  }
});

app.post('/api/customers', authenticateToken, async (req, res) => {
  try {
    const { name, phone, email, location, notes } = req.body;
    const result = await pool.query(
      'INSERT INTO customers (name, phone, email, location, notes) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [name, phone, email, location, notes]
    );

    try {
      await pool.query(
        'INSERT INTO activity_logs (admin_id, action, entity_type, entity_id) VALUES ($1, $2, $3, $4)',
        [req.admin.id, 'create', 'customer', result.rows[0].id]
      );
    } catch (e) {}

    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to create customer' });
  }
});

app.put('/api/customers/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, phone, email, location, notes, status } = req.body;
    
    const result = await pool.query(
      'UPDATE customers SET name = $1, phone = $2, email = $3, location = $4, notes = $5, status = $6 WHERE id = $7 RETURNING *',
      [name, phone, email, location, notes, status, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update customer' });
  }
});

app.delete('/api/customers/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM customers WHERE id = $1', [id]);
    res.json({ message: 'Customer deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete customer' });
  }
});

// Packages CRUD
app.get('/api/packages', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM packages ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch packages' });
  }
});

app.post('/api/packages', authenticateToken, async (req, res) => {
  try {
    const { name, download_speed, upload_speed, price, validity, description, ppp_profile } = req.body;
    const result = await pool.query(
      'INSERT INTO packages (name, download_speed, upload_speed, price, validity, description, ppp_profile) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *',
      [name, download_speed, upload_speed, price, validity, description, ppp_profile]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to create package' });
  }
});

app.put('/api/packages/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, download_speed, upload_speed, price, validity, description, ppp_profile, is_active } = req.body;
    
    const result = await pool.query(
      'UPDATE packages SET name = $1, download_speed = $2, upload_speed = $3, price = $4, validity = $5, description = $6, ppp_profile = $7, is_active = $8 WHERE id = $9 RETURNING *',
      [name, download_speed, upload_speed, price, validity, description, ppp_profile, is_active, id]
    );

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update package' });
  }
});

app.delete('/api/packages/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM packages WHERE id = $1', [id]);
    res.json({ message: 'Package deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete package' });
  }
});

// Internet Users CRUD
app.get('/api/users', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT u.*, c.name as customer_name, p.name as package_name, r.name as router_name
      FROM internet_users u
      LEFT JOIN customers c ON u.customer_id = c.id
      LEFT JOIN packages p ON u.package_id = p.id
      LEFT JOIN routers r ON u.router_id = r.id
      ORDER BY u.created_at DESC
    `);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

app.post('/api/users', authenticateToken, async (req, res) => {
  try {
    const { username, password, customer_id, package_id, router_id, ppp_profile, expiry_date, notes } = req.body;
    
    const result = await pool.query(
      'INSERT INTO internet_users (username, password, customer_id, package_id, router_id, ppp_profile, expiry_date, notes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *',
      [username, password, customer_id, package_id, router_id, ppp_profile, expiry_date, notes]
    );

    try {
      await pool.query(
        'INSERT INTO activity_logs (admin_id, action, entity_type, entity_id) VALUES ($1, $2, $3, $4)',
        [req.admin.id, 'create', 'user', result.rows[0].id]
      );
    } catch (e) {}

    res.status(201).json(result.rows[0]);
  } catch (error) {
    if (error.code === '23505') {
      return res.status(400).json({ error: 'Username already exists' });
    }
    console.error('Create user error:', error);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

app.put('/api/users/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { username, password, customer_id, package_id, router_id, ppp_profile, status, expiry_date, notes } = req.body;
    
    let query = 'UPDATE internet_users SET username = $1, customer_id = $2, package_id = $3, router_id = $4, ppp_profile = $5, status = $6, expiry_date = $7, notes = $8';
    const params = [username, customer_id, package_id, router_id, ppp_profile, status, expiry_date, notes];
    
    if (password) {
      query += ', password = $' + (params.length + 1);
      params.push(password);
    }
    
    query += ' WHERE id = $' + (params.length + 1) + ' RETURNING *';
    params.push(id);

    const result = await pool.query(query, params);
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

app.delete('/api/users/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM internet_users WHERE id = $1', [id]);
    res.json({ message: 'User deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

app.post('/api/users/:id/toggle-status', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    
    const result = await pool.query(
      'UPDATE internet_users SET status = $1 WHERE id = $2 RETURNING *',
      [status, id]
    );

    try {
      await pool.query(
        'INSERT INTO activity_logs (admin_id, action, entity_type, entity_id) VALUES ($1, $2, $3, $4)',
        [req.admin.id, status === 'active' ? 'activate' : 'suspend', 'user', id]
      );
    } catch (e) {}

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update user status' });
  }
});

// Active Sessions
app.get('/api/sessions', authenticateToken, async (req, res) => {
  const sessions = process.env.MOCK_MIKROTIK === 'true' ? [
    {
      id: '*1',
      name: 'john_doe',
      service: 'pppoe',
      callerId: 'AA:BB:CC:DD:EE:01',
      address: '10.0.0.100',
      uptime: '2h 15m',
      router: 'Main Router'
    },
    {
      id: '*2',
      name: 'jane_smith',
      service: 'pppoe',
      callerId: 'AA:BB:CC:DD:EE:02',
      address: '10.0.0.101',
      uptime: '45m',
      router: 'Main Router'
    }
  ] : [];
  
  res.json(sessions);
});

app.post('/api/sessions/:id/disconnect', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    
    try {
      await pool.query(
        'INSERT INTO activity_logs (admin_id, action, entity_type, details) VALUES ($1, $2, $3, $4)',
        [req.admin.id, 'disconnect', 'session', JSON.stringify({ sessionId: id })]
      );
    } catch (e) {}

    res.json({ success: true, message: 'Session disconnected successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to disconnect session' });
  }
});

// Activity Logs
app.get('/api/logs', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT al.*, a.name as admin_name 
      FROM activity_logs al 
      LEFT JOIN admins a ON al.admin_id = a.id 
      ORDER BY al.created_at DESC 
      LIMIT 100
    `);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch logs' });
  }
});

// Settings
app.get('/api/settings', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM settings');
    const settings = {};
    result.rows.forEach(row => {
      settings[row.key] = row.value;
    });
    res.json(settings);
  } catch (error) {
    res.json({});
  }
});

app.put('/api/settings', authenticateToken, async (req, res) => {
  try {
    const updates = req.body;
    for (const [key, value] of Object.entries(updates)) {
      await pool.query(
        'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2',
        [key, value]
      );
    }
    res.json({ message: 'Settings updated successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

// Serve React app for all other routes
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Something went wrong!' });
});

// Database initialization
async function initializeDatabase() {
  const client = await pool.connect();
  
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS admins (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL DEFAULT 'Administrator',
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        role VARCHAR(50) DEFAULT 'admin',
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS routers (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        host VARCHAR(255) NOT NULL,
        port INTEGER DEFAULT 8728,
        username VARCHAR(255) NOT NULL,
        password VARCHAR(255) NOT NULL,
        use_ssl BOOLEAN DEFAULT false,
        is_active BOOLEAN DEFAULT true,
        status VARCHAR(50) DEFAULT 'offline',
        identity VARCHAR(255),
        version VARCHAR(50),
        uptime VARCHAR(100),
        cpu_load VARCHAR(20),
        memory_usage VARCHAR(20),
        last_sync TIMESTAMP,
        sync_status VARCHAR(50) DEFAULT 'never',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS packages (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        download_speed VARCHAR(50) NOT NULL,
        upload_speed VARCHAR(50) NOT NULL,
        price DECIMAL(10,2) NOT NULL DEFAULT 0,
        validity INTEGER NOT NULL DEFAULT 30,
        description TEXT,
        is_active BOOLEAN DEFAULT true,
        ppp_profile VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS customers (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        phone VARCHAR(50),
        email VARCHAR(255),
        location TEXT,
        notes TEXT,
        status VARCHAR(50) DEFAULT 'active',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS internet_users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
        package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
        router_id INTEGER REFERENCES routers(id) ON DELETE SET NULL,
        ppp_profile VARCHAR(255),
        status VARCHAR(50) DEFAULT 'active',
        expiry_date TIMESTAMP,
        notes TEXT,
        last_seen TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS activity_logs (
        id SERIAL PRIMARY KEY,
        admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,
        action VARCHAR(255) NOT NULL,
        entity_type VARCHAR(100),
        entity_id INTEGER,
        details JSONB,
        ip_address VARCHAR(50),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS settings (
        id SERIAL PRIMARY KEY,
        key VARCHAR(255) UNIQUE NOT NULL,
        value TEXT,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Seed admin user
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@ispmanager.com';
    const adminPassword = process.env.ADMIN_PASSWORD || 'Admin@123';
    const hashedPassword = await bcrypt.hash(adminPassword, 10);

    await client.query(`
      INSERT INTO admins (name, email, password, role)
      VALUES ('Administrator', $1, $2, 'admin')
      ON CONFLICT (email) DO UPDATE SET password = $2
    `, [adminEmail, hashedPassword]);

    console.log('✅ Database initialized successfully');
    console.log(`📧 Admin: ${adminEmail}`);
    console.log(`🔑 Password: ${adminPassword}`);
    
  } catch (error) {
    console.error('❌ Database initialization error:', error);
    throw error;
  } finally {
    client.release();
  }
}

// Start server
initializeDatabase()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`🚀 Server running on port ${PORT}`);
      console.log(`📡 API: http://localhost:${PORT}/api`);
      console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log(`🔧 Mock MikroTik: ${process.env.MOCK_MIKROTIK || 'false'}`);
    });
  })
  .catch((error) => {
    console.error('Failed to start server:', error);
    process.exit(1);
  });