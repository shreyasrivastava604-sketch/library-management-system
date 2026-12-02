# LibraNest – Library Management System

Full stack project: **Node.js + Express + SQLite** backend and an HTML/CSS/JavaScript frontend.

## Structure
```
backend/
  app.js             # Express app and REST API
  server.js          # local entry point (npm start)
  db.js              # Turso (hosted) or local SQLite file
  sql/schema.sqlite.sql # tables + sample data (applied on startup)
  data/library.db   # local database, created on first run
  .env              # PORT, optional DB_FILE (local only)
api/index.js         # Vercel serverless entry
vercel.json          # Vercel config (serves frontend/, routes /api)
frontend/
  index.html books.html members.html issued.html profile.html rules.html
  css/style.css
  css/extra.css
  js/config.js       # API_BASE_URL
  js/db.js           # API client
  js/app.js          # UI rendering logic
```

## Database and accounts
Local: no database setup needed. Requires Node 22.13+ (uses the built-in `node:sqlite`); the database file and sample data are created on first start. Set `DB_FILE` in `backend/.env` to change its location.

Copy `backend/.env.example` to `backend/.env`, then set a private `JWT_SECRET`, `ADMIN_USERNAME`, and `ADMIN_PASSWORD`. The local `.env` is ignored by Git. Sign in at `/login.html`; admins are sent to `/admin.html` and members to `/dashboard.html`.

The seeded member IDs (`LM1001`–`LM1003`) have no initial passwords. Sign in with the admin account, open **Members**, and set each member's initial password in the Admin Desk. New member accounts created from **Members** receive an ID and password at creation. Member passwords are stored as bcrypt hashes. Members can change their own password from their dashboard.

Members see the same book collection as the library, can request an available book, and can track request and issue status. Admins review requests in the Admin Desk. Accepting a request creates the issue and reduces availability in one transaction.

Hosted (Vercel): set `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `JWT_SECRET`, `ADMIN_USERNAME`, and `ADMIN_PASSWORD` in the Vercel project's environment variables. The schema and sample data are created automatically on the first request.

## Run
```bash
npm install
npm start
```

Open: `http://localhost:3000`

## API
Public: `GET /api/books`, `GET /api/stats`, `POST /api/auth/login`  
Member: `GET /api/member/dashboard`, `POST /api/requests`, `POST /api/member/password`  
Admin: book/member/issue management, request review (`GET /api/requests`, `POST /api/requests/:id/accept|reject`)
