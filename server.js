// server.js — LUXE Store — Express.js Backend (hardened)
require('dotenv').config();
const express = require('express');
const session = require('express-session');
const path = require('path');
const bcrypt = require('bcryptjs');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || require('crypto').randomBytes(32).toString('hex');
const IS_PROD = process.env.NODE_ENV === 'production';

if (!process.env.SESSION_SECRET) {
  console.warn('⚠  SESSION_SECRET not set in .env — using a random secret (sessions will reset on restart). Set SESSION_SECRET in .env for production.');
}

// ── Database setup ──────────────────────────────────────────────────────────
const db = new Database('./luxe.db');
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    is_admin INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    price REAL NOT NULL,
    image_url TEXT,
    category TEXT DEFAULT 'general',
    stock INTEGER DEFAULT 100,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    total REAL NOT NULL,
    status TEXT DEFAULT 'pending',
    shipping_address TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    price_at_purchase REAL NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  );
`);

// Seed products if empty
const productCount = db.prepare('SELECT COUNT(*) as c FROM products').get().c;
if (productCount === 0) {
  const insert = db.prepare(`INSERT INTO products (name,description,price,image_url,category,stock) VALUES (?,?,?,?,?,?)`);
  const products = [
    ['Obsidian Pro Headphones','Premium noise-cancelling headphones with 40-hour battery and spatial audio.',299,'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=600','audio',50],
    ['Arc Minimal Watch','Swiss-movement timepiece in brushed titanium. Water resistant to 100m.',890,'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=600','accessories',20],
    ['Studio Desk Lamp','Architect-style LED lamp with circadian rhythm modes and wireless charging pad.',189,'https://images.unsplash.com/photo-1507473885765-e6ed057f782c?w=600','home',80],
    ['Carbon Slim Wallet','Eight-card wallet in aerospace-grade carbon fiber. Under 4mm thick.',145,'https://images.unsplash.com/photo-1627123424574-724758594e93?w=600','accessories',120],
    ['Espresso Machine Pro','15-bar pressure extraction. Built-in grinder. Commercial-grade boiler.',699,'https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?w=600','kitchen',35],
    ['Wireless Charger Pad','Qi2 certified 15W fast charger in aircraft aluminium. Silent operation.',79,'https://images.unsplash.com/photo-1591290621157-0e8e5a0e4d80?w=600','tech',200],
    ['Canvas Backpack','Waxed canvas with full-grain leather trim. 26L capacity.',235,'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=600','bags',60],
    ['Air Purifier','HEPA + activated carbon. Covers 600 sq ft. Near-silent night mode.',399,'https://images.unsplash.com/photo-1585771724684-38269d6639fd?w=600','home',45],
  ];
  products.forEach(p => insert.run(...p));
}

// ── Ensure admin account exists (runs on every start) ────────────────────────
// On platforms with ephemeral storage (e.g. Render free tier), the database
// can be reset on every restart/deploy. This guarantees the admin account
// defined in .env is always present and usable after a restart.
{
  const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME } = process.env;
  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(ADMIN_EMAIL);
    const hash = bcrypt.hashSync(ADMIN_PASSWORD, 12);
    if (!existing) {
      db.prepare('INSERT INTO users (name, email, password_hash, is_admin) VALUES (?, ?, ?, 1)')
        .run(ADMIN_NAME || 'Admin', ADMIN_EMAIL, hash);
      console.log(`✔ Admin account created: ${ADMIN_EMAIL}`);
    } else {
      db.prepare('UPDATE users SET password_hash = ?, is_admin = 1, name = ? WHERE email = ?')
        .run(hash, ADMIN_NAME || 'Admin', ADMIN_EMAIL);
      console.log(`✔ Admin account ensured: ${ADMIN_EMAIL}`);
    }
  } else {
    console.warn('⚠  ADMIN_EMAIL / ADMIN_PASSWORD not set — no admin account will be created automatically.');
  }
}

// ── Security & core middleware ──────────────────────────────────────────────
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: false // standalone front-end uses inline styles/scripts & external images
}));
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 7 * 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: IS_PROD
  }
}));

// Attach user to all responses
app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.cartCount = (req.session.cart || []).reduce((s, i) => s + i.qty, 0);
  next();
});

// Rate limiters
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again later.' }
});
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false
});
app.use('/api/', apiLimiter);

// ── Validation helpers ──────────────────────────────────────────────────────
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isNonEmptyString(v, max = 255) {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= max;
}
function sanitizeText(v) {
  return typeof v === 'string' ? v.trim() : v;
}
function isPositiveNumber(v) {
  const n = Number(v);
  return !isNaN(n) && n >= 0;
}
function isPositiveInt(v) {
  return Number.isInteger(Number(v)) && Number(v) > 0;
}

function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Please log in.' });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Please log in.' });
  if (!req.session.user.is_admin) return res.status(403).json({ error: 'Forbidden: admin access required.' });
  next();
}

// ── Products ─────────────────────────────────────────────────────────────────
app.get('/api/products', (req, res) => {
  const { search, category } = req.query;
  let sql = 'SELECT * FROM products WHERE 1=1';
  const params = [];
  if (search && typeof search === 'string') {
    sql += ' AND (name LIKE ? OR description LIKE ?)';
    params.push(`%${search}%`, `%${search}%`);
  }
  if (category && category !== 'all' && typeof category === 'string') {
    sql += ' AND category = ?';
    params.push(category);
  }
  sql += ' ORDER BY id DESC';
  res.json(db.prepare(sql).all(...params));
});

app.get('/api/products/:id', (req, res) => {
  if (!isPositiveInt(req.params.id)) return res.status(400).json({ error: 'Invalid product id.' });
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  res.json(product);
});

// ── Auth ─────────────────────────────────────────────────────────────────────
app.post('/api/auth/register', authLimiter, (req, res) => {
  const { name, email, password } = req.body;
  if (!isNonEmptyString(name, 100)) return res.status(400).json({ error: 'Name is required.' });
  if (!isNonEmptyString(email, 255) || !EMAIL_RE.test(email)) return res.status(400).json({ error: 'A valid email is required.' });
  if (typeof password !== 'string' || password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });

  const cleanEmail = email.trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
  if (existing) return res.status(400).json({ error: 'Email already registered.' });

  const hash = bcrypt.hashSync(password, 12);
  // Admin status is never settable by the client; only via setup/create_admin.js
  const result = db.prepare('INSERT INTO users (name, email, password_hash, is_admin) VALUES (?, ?, ?, 0)')
    .run(sanitizeText(name), cleanEmail, hash);

  const user = { id: result.lastInsertRowid, name: sanitizeText(name), email: cleanEmail, is_admin: 0 };
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: 'Could not create session.' });
    req.session.user = user;
    res.json({ success: true, user });
  });
});

app.post('/api/auth/login', authLimiter, (req, res) => {
  const { email, password } = req.body;
  if (!isNonEmptyString(email, 255) || typeof password !== 'string') {
    return res.status(400).json({ error: 'Email and password required.' });
  }
  const cleanEmail = email.trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);

  // Constant-shape response to avoid leaking which part was wrong / user enumeration timing
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const sessionUser = { id: user.id, name: user.name, email: user.email, is_admin: !!user.is_admin };
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: 'Could not create session.' });
    req.session.user = sessionUser;
    res.json({ success: true, user: sessionUser });
  });
});

app.post('/api/auth/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.json({ success: true });
  });
});

app.get('/api/auth/me', (req, res) => {
  res.json({ user: req.session.user || null });
});

// ── Cart (session-based) ───────────────────────────────────────────────────
app.get('/api/cart', (req, res) => {
  const cart = req.session.cart || [];
  const enriched = cart.map(item => {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(item.productId);
    return product ? { ...item, product } : null;
  }).filter(Boolean);
  res.json(enriched);
});

app.post('/api/cart/add', (req, res) => {
  const { productId, qty = 1 } = req.body;
  if (!isPositiveInt(productId)) return res.status(400).json({ error: 'Invalid product id.' });
  if (!isPositiveInt(qty) || qty > 99) return res.status(400).json({ error: 'Invalid quantity.' });

  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!product) return res.status(404).json({ error: 'Product not found' });

  if (!req.session.cart) req.session.cart = [];
  const existing = req.session.cart.find(i => i.productId === Number(productId));
  if (existing) existing.qty = Math.min(existing.qty + Number(qty), 99);
  else req.session.cart.push({ productId: Number(productId), qty: Number(qty) });

  const count = req.session.cart.reduce((s, i) => s + i.qty, 0);
  res.json({ success: true, cartCount: count });
});

app.post('/api/cart/update', (req, res) => {
  const { productId, qty } = req.body;
  if (!isPositiveInt(productId)) return res.status(400).json({ error: 'Invalid product id.' });
  if (qty === undefined || isNaN(Number(qty))) return res.status(400).json({ error: 'Invalid quantity.' });

  if (!req.session.cart) req.session.cart = [];
  const numQty = Number(qty);
  if (numQty <= 0) {
    req.session.cart = req.session.cart.filter(i => i.productId !== Number(productId));
  } else {
    const item = req.session.cart.find(i => i.productId === Number(productId));
    if (item) item.qty = Math.min(numQty, 99);
  }
  const count = req.session.cart.reduce((s, i) => s + i.qty, 0);
  res.json({ success: true, cartCount: count });
});

app.delete('/api/cart/:productId', (req, res) => {
  if (!isPositiveInt(req.params.productId)) return res.status(400).json({ error: 'Invalid product id.' });
  const productId = parseInt(req.params.productId, 10);
  if (req.session.cart) req.session.cart = req.session.cart.filter(i => i.productId !== productId);
  const count = (req.session.cart || []).reduce((s, i) => s + i.qty, 0);
  res.json({ success: true, cartCount: count });
});

app.delete('/api/cart', (req, res) => {
  req.session.cart = [];
  res.json({ success: true });
});

// ── Orders ───────────────────────────────────────────────────────────────────
app.post('/api/orders', requireAuth, (req, res) => {
  const { shippingAddress } = req.body;
  if (shippingAddress !== undefined && !isNonEmptyString(shippingAddress, 500)) {
    return res.status(400).json({ error: 'Invalid shipping address.' });
  }
  const cart = req.session.cart || [];
  if (cart.length === 0) return res.status(400).json({ error: 'Cart is empty' });

  const items = cart.map(item => {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(item.productId);
    return product ? { ...item, product } : null;
  }).filter(Boolean);

  if (items.length === 0) return res.status(400).json({ error: 'Cart contains no valid products.' });

  const total = items.reduce((s, i) => s + i.product.price * i.qty, 0);

  const placeOrder = db.transaction(() => {
    const orderResult = db.prepare('INSERT INTO orders (user_id, total, shipping_address) VALUES (?, ?, ?)')
      .run(req.session.user.id, total, sanitizeText(shippingAddress) || '');
    const orderId = orderResult.lastInsertRowid;
    const insertItem = db.prepare('INSERT INTO order_items (order_id, product_id, quantity, price_at_purchase) VALUES (?, ?, ?, ?)');
    items.forEach(i => insertItem.run(orderId, i.productId, i.qty, i.product.price));
    return orderId;
  });

  const orderId = placeOrder();
  req.session.cart = [];
  res.json({ success: true, orderId, total });
});

app.get('/api/orders', requireAuth, (req, res) => {
  const orders = db.prepare(`
    SELECT o.*, COUNT(oi.id) as item_count
    FROM orders o
    LEFT JOIN order_items oi ON o.id = oi.order_id
    WHERE o.user_id = ?
    GROUP BY o.id
    ORDER BY o.created_at DESC
  `).all(req.session.user.id);
  res.json(orders);
});

app.get('/api/orders/:id', requireAuth, (req, res) => {
  if (!isPositiveInt(req.params.id)) return res.status(400).json({ error: 'Invalid order id.' });
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(req.params.id, req.session.user.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  const items = db.prepare(`
    SELECT oi.*, p.name, p.image_url FROM order_items oi
    JOIN products p ON oi.product_id = p.id
    WHERE oi.order_id = ?
  `).all(req.params.id);
  res.json({ ...order, items });
});

// ── Admin routes ─────────────────────────────────────────────────────────────
function validateProductBody(body) {
  const { name, description, price, image_url, category, stock } = body;
  if (!isNonEmptyString(name, 200)) return 'Product name is required.';
  if (description !== undefined && typeof description !== 'string') return 'Invalid description.';
  if (!isPositiveNumber(price)) return 'Price must be a positive number.';
  if (image_url !== undefined && image_url !== '' && typeof image_url !== 'string') return 'Invalid image URL.';
  if (category !== undefined && typeof category !== 'string') return 'Invalid category.';
  if (stock !== undefined && (!Number.isInteger(Number(stock)) || Number(stock) < 0)) return 'Stock must be a non-negative integer.';
  return null;
}

app.post('/api/admin/products', requireAdmin, (req, res) => {
  const err = validateProductBody(req.body);
  if (err) return res.status(400).json({ error: err });
  const { name, description, price, image_url, category, stock } = req.body;
  const result = db.prepare('INSERT INTO products (name,description,price,image_url,category,stock) VALUES (?,?,?,?,?,?)')
    .run(sanitizeText(name), sanitizeText(description) || '', Number(price), sanitizeText(image_url) || '', sanitizeText(category) || 'general', stock !== undefined ? Number(stock) : 100);
  res.json({ success: true, id: result.lastInsertRowid });
});

app.put('/api/admin/products/:id', requireAdmin, (req, res) => {
  if (!isPositiveInt(req.params.id)) return res.status(400).json({ error: 'Invalid product id.' });
  const err = validateProductBody(req.body);
  if (err) return res.status(400).json({ error: err });
  const { name, description, price, image_url, category, stock } = req.body;
  const existing = db.prepare('SELECT id FROM products WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Product not found.' });
  db.prepare('UPDATE products SET name=?,description=?,price=?,image_url=?,category=?,stock=? WHERE id=?')
    .run(sanitizeText(name), sanitizeText(description) || '', Number(price), sanitizeText(image_url) || '', sanitizeText(category) || 'general', Number(stock), req.params.id);
  res.json({ success: true });
});

app.delete('/api/admin/products/:id', requireAdmin, (req, res) => {
  if (!isPositiveInt(req.params.id)) return res.status(400).json({ error: 'Invalid product id.' });
  const existing = db.prepare('SELECT id FROM products WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Product not found.' });
  db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// ── Admin: Orders ────────────────────────────────────────────────────────────
const VALID_ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];

app.get('/api/admin/orders', requireAdmin, (req, res) => {
  const orders = db.prepare(`
    SELECT o.*, u.name as customer_name, u.email as customer_email,
           COUNT(oi.id) as item_count
    FROM orders o
    JOIN users u ON o.user_id = u.id
    LEFT JOIN order_items oi ON o.id = oi.order_id
    GROUP BY o.id
    ORDER BY o.created_at DESC
  `).all();
  res.json(orders);
});

app.get('/api/admin/orders/:id', requireAdmin, (req, res) => {
  if (!isPositiveInt(req.params.id)) return res.status(400).json({ error: 'Invalid order id.' });
  const order = db.prepare(`
    SELECT o.*, u.name as customer_name, u.email as customer_email
    FROM orders o
    JOIN users u ON o.user_id = u.id
    WHERE o.id = ?
  `).get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  const items = db.prepare(`
    SELECT oi.*, p.name, p.image_url FROM order_items oi
    JOIN products p ON oi.product_id = p.id
    WHERE oi.order_id = ?
  `).all(req.params.id);
  res.json({ ...order, items });
});

app.put('/api/admin/orders/:id/status', requireAdmin, (req, res) => {
  if (!isPositiveInt(req.params.id)) return res.status(400).json({ error: 'Invalid order id.' });
  const { status } = req.body;
  if (!VALID_ORDER_STATUSES.includes(status)) {
    return res.status(400).json({ error: `Status must be one of: ${VALID_ORDER_STATUSES.join(', ')}` });
  }
  const existing = db.prepare('SELECT id FROM orders WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Order not found.' });
  db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, req.params.id);
  res.json({ success: true });
});

// ── SPA fallback ─────────────────────────────────────────────────────────────
app.get(/^\/(?!api\/).*/, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// ── Error handler ────────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error.' });
});

app.listen(PORT, () => console.log(`LUXE Store running → http://localhost:${PORT}`));
