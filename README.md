# LUXE Store — Premium E-Commerce Platform (Hardened v2.1)

A complete e-commerce site: Express.js + SQLite backend, fully wired to a polished frontend (HTML/CSS/JS). All data — products, users, cart, orders — lives in the real database via the API. There is no fake/localStorage mode anymore.

## 🗂 Project Structure
```
luxe-store/
├── server.js              # Express.js backend (Node.js)
├── package.json
├── .env.example           # copy to .env and configure
├── public/
│   └── index.html         # Frontend SPA — talks to /api/* endpoints
├── setup/
│   └── create_admin.js    # Script to create/promote an admin user
└── README.md
```

## 🔐 What changed in this version
- **Fixed crash on startup**: Express 5's router no longer accepts the bare `'*'` wildcard route; the SPA fallback now uses a regex (`app.get(/^\/(?!api\/).*/, ...)`).
- **Frontend rewritten to use the real backend**: products, login/register/logout, session check, cart, checkout/orders, and the admin panel all call `/api/*` — nothing is faked with `localStorage` anymore.
- **Admin panel is now real**: only logged-in users with `is_admin = 1` (set via `setup/create_admin.js`) see the Admin tab. Admins can add, edit, and delete products, and stock is shown per product. The fake `@admin.luxe` trick is removed.
- **Admin can view and manage all customer orders**: a "Customer Orders" section on the Admin page lists every order placed by any user (with customer name/email and items), and lets the admin update each order's status (pending, processing, shipped, delivered, cancelled).
- **Admin account is auto-seeded on every server start** from `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` in `.env`. If the account doesn't exist it's created; if it exists, its password and admin status are refreshed to match `.env`. This means admin login always works after a restart — important on hosts with ephemeral storage (e.g. Render free tier), where the database can reset on redeploy.
- **bcrypt** password hashing via `bcryptjs`, cost factor 12
- **helmet** for secure HTTP headers
- **express-rate-limit** on `/api/` (120 req/min) and stricter limits on auth endpoints (20 req/15min)
- Session cookies are `httpOnly`, `sameSite=lax`, and `secure` in production; session secret loaded from `.env`
- Session **regenerated** on login/register to prevent session fixation
- Full **input validation** on every endpoint
- `is_admin` can **never** be set by a client — only via `setup/create_admin.js`
- Orders are written inside a **DB transaction**
- Centralized error handler — no stack traces leaked to clients
- Request body size limited to 100kb

## 🚀 Setup (Express.js + SQLite)

### Prerequisites
- Node.js 18+
- npm 9+

### Installation
```bash
cd luxe-store
npm install
cp .env.example .env
# edit .env and set a strong SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm start
```
Open `http://localhost:3000`.

### Admin Account
The admin account is created automatically every time the server starts, using `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` from `.env`. No extra command needed.

Log in on the site with that email/password — the "Admin" tab will appear in the nav, where you can add, edit, delete products, and manage all customer orders.

(You can also run `npm run create-admin` manually — it does the same thing — but it's no longer required.)

## 🔌 API Reference

### Products
```
GET  /api/products              List all products
GET  /api/products?search=X     Search products
GET  /api/products?category=X   Filter by category
GET  /api/products/:id          Get single product
```

### Auth
```
POST /api/auth/register    { name, email, password }   password >= 8 chars
POST /api/auth/login       { email, password }
POST /api/auth/logout
GET  /api/auth/me
```

### Cart (session-based)
```
GET    /api/cart
POST   /api/cart/add        { productId, qty }
POST   /api/cart/update     { productId, qty }
DELETE /api/cart/:productId
DELETE /api/cart
```

### Orders (requires auth)
```
POST /api/orders           { shippingAddress }
GET  /api/orders           List user's orders
GET  /api/orders/:id       Get order details
```

### Admin (requires admin user)
```
POST   /api/admin/products             Add product
PUT    /api/admin/products/:id         Update product
DELETE /api/admin/products/:id         Delete product
GET    /api/admin/orders               List all orders (all users)
GET    /api/admin/orders/:id           Get order details with items
PUT    /api/admin/orders/:id/status    { status }  Update order status
                                        status: pending | processing | shipped | delivered | cancelled
```

## ☁️ Deploying on Render (Free Plan)

1. **Push your project to GitHub**
   - Create a new repository (e.g. `luxe-store`) on GitHub.
   - Make sure these files/folders are included: `server.js`, `package.json`, `public/`, `setup/`, `.gitignore`.
   - Do **not** commit your `.env` file (it's already in `.gitignore`).

2. **Create the Web Service on Render**
   - Go to [render.com](https://render.com) and sign in (GitHub login is easiest).
   - Click **New +** → **Web Service**.
   - Connect your GitHub account and select your `luxe-store` repository.

3. **Configure the service**
   - **Name**: anything, e.g. `luxe-store`
   - **Region**: closest to you
   - **Branch**: `main` (or whatever your default branch is)
   - **Root Directory**: leave blank (unless your project is in a subfolder — then put that folder name)
   - **Runtime**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: `Free`

4. **Add Environment Variables**
   In the **Environment** section, click **Add Environment Variable** and add each of these one by one (use the **Generate** button for `SESSION_SECRET` to get a secure random value):

   | Key | Value |
   |---|---|
   | `SESSION_SECRET` | *(click Generate — do not leave as placeholder)* |
   | `NODE_ENV` | `production` |
   | `ADMIN_EMAIL` | `admin@luxe.com` (or your own) |
   | `ADMIN_PASSWORD` | a password of your choice, 8+ characters |
   | `ADMIN_NAME` | `Super Admin` (or your own) |

   Do **not** add `PORT` manually — Render sets this automatically and the app reads `process.env.PORT`.

5. **Deploy**
   - Click **Create Web Service**. Render will install dependencies and start the app.
   - Watch the **Logs** tab. A successful deploy shows:
     ```
     ✔ Admin account created: admin@luxe.com
     LUXE Store running → http://localhost:3000
     ```
   - Your live URL will look like `https://luxe-store-xxxx.onrender.com`.

6. **Log in as admin**
   - Open your live URL, click **Login**, and use the `ADMIN_EMAIL` / `ADMIN_PASSWORD` you set in step 4.
   - The "Admin" tab will appear in the nav.

### Notes about the free plan
- **Cold starts**: free services sleep after ~15 minutes of inactivity and take ~30–60 seconds to wake up on the next visit. This is normal.
- **Ephemeral storage**: the SQLite database (`luxe.db`) resets whenever the service redeploys or restarts after sleeping for a long time. Products will reset to the seed list and orders/users created during testing may disappear. The admin account is unaffected — it's recreated automatically on every start (see "What changed" above).
- **To redeploy after making code changes**: just `git push` to your connected branch — Render redeploys automatically.

## 🔐 Further production hardening checklist
1. Set a strong, random `SESSION_SECRET` in `.env` (never commit it)
2. Run behind HTTPS (set `NODE_ENV=production` so cookies get `secure: true`)
3. Move sessions to a persistent store (e.g. `connect-sqlite3` / Redis) instead of in-memory
4. Use PostgreSQL for multi-instance deployments
5. Add CSRF protection if you add cookie-authenticated state-changing forms outside `fetch`/JSON APIs
6. Rotate/limit admin credentials; never expose `create_admin.js` output in logs you keep

## 🎨 Design System
**Colors:** Deep graphite (#0f0f0f), warm off-white (#f0ede8), gold accent (#c9a84c)
**Fonts:** Cormorant Garamond (display) + Inter (body)
**Theme:** Minimal luxury — premium dark mode with gold accents
