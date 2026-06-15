// setup/create_admin.js — create or promote an admin user
require('dotenv').config();
const path = require('path');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');

const db = new Database(path.join(__dirname, '..', 'luxe.db'));

const email = (process.env.ADMIN_EMAIL || 'admin@luxe.com').toLowerCase();
const password = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
const name = process.env.ADMIN_NAME || 'Admin';

const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);

if (existing) {
  db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(existing.id);
  console.log(`✔ Existing user "${email}" promoted to admin.`);
} else {
  const hash = bcrypt.hashSync(password, 12);
  db.prepare('INSERT INTO users (name, email, password_hash, is_admin) VALUES (?, ?, ?, 1)').run(name, email, hash);
  console.log(`✔ Admin user created: ${email} / ${password}`);
  console.log('  ⚠ Please log in and change this password (re-register is not possible for existing email; use a future password-change feature or edit the DB).');
}
