const express = require('express');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

dotenv.config({ path: path.join(__dirname, '.env') });

const { createDb } = require('./db');

const app = express();
const frontendDir = path.join(__dirname, '..', 'frontend');

// Turso in production; a local SQLite file when TURSO_DATABASE_URL is unset.
const db = createDb();

const schema = fs.readFileSync(path.join(__dirname, 'sql', 'schema.sqlite.sql'), 'utf8');
let ready;
const init = () => (ready ||= (async () => {
  await db.executeMultiple(schema);
  const cols = await query('PRAGMA table_info(members)');
  if (!cols.some((c) => c.name === 'password_hash')) {
    await db.execute({ sql: 'ALTER TABLE members ADD COLUMN password_hash TEXT' });
  }
  if (!cols.some((c) => c.name === 'email')) await db.execute({ sql: 'ALTER TABLE members ADD COLUMN email TEXT' });
  if (!cols.some((c) => c.name === 'phone')) await db.execute({ sql: 'ALTER TABLE members ADD COLUMN phone TEXT' });
})().catch((err) => { ready = undefined; throw err; }));

const toObjects = (rs) => rs.rows.map((row) => Object.fromEntries(rs.columns.map((c, i) => [c, row[i]])));
const query = async (sql, args = []) => toObjects(await db.execute({ sql, args }));

const withTx = async (fn) => {
  const t = await db.transaction('write');
  try {
    const result = await fn(t);
    await t.commit();
    return result;
  } catch (err) {
    await t.rollback();
    throw err;
  } finally {
    t.close();
  }
};
const txQuery = async (t, sql, args = []) => toObjects(await t.execute({ sql, args }));

app.use(express.json());
app.use(async (_req, _res, next) => {
  try { await init(); next(); } catch (err) { next(err); }
});
app.use(express.static(frontendDir));

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const badRequest = (message) => {
  const err = new Error(message);
  err.status = 400;
  return err;
};

const tokenSecret = () => {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not configured');
  return process.env.JWT_SECRET;
};
const requireAuth = (req, res, next) => {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) throw new Error('Missing token');
    req.user = jwt.verify(token, tokenSecret());
    return next();
  } catch (_err) {
    return res.status(401).json({ message: 'Please log in to continue' });
  }
};
const adminOnly = (req, res, next) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });
  return next();
};
const memberOnly = (req, res, next) => {
  if (req.user?.role !== 'member') return res.status(403).json({ message: 'Member access required' });
  return next();
};

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const { id, password } = req.body || {};
  if (typeof id !== 'string' || typeof password !== 'string' || !id.trim() || !password) throw badRequest('ID and password are required');

  let user;
  const adminName = process.env.ADMIN_USERNAME;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (adminName && adminPassword && id.trim() === adminName && password === adminPassword) {
    user = { id: adminName, name: 'Library Admin', role: 'admin' };
  } else {
    const [member] = await query('SELECT id, name, department, status, password_hash FROM members WHERE id = ? OR lower(email) = lower(?)', [id.trim().toUpperCase(), id.trim()]);
    if (!member || member.status !== 'Active' || !member.password_hash || !(await bcrypt.compare(password, member.password_hash))) {
      return res.status(401).json({ message: 'Incorrect ID or password' });
    }
    user = { id: member.id, name: member.name, department: member.department, role: 'member' };
  }

  const token = jwt.sign(user, tokenSecret(), { expiresIn: '12h' });
  res.json({ token, user });
}));

app.get('/api/auth/me', requireAuth, asyncRoute(async (req, res) => {
  if (req.user.role === 'admin') return res.json(req.user);
  const [member] = await query('SELECT id, name, department, status FROM members WHERE id = ?', [req.user.id]);
  if (!member || member.status !== 'Active') return res.status(401).json({ message: 'Member account is unavailable' });
  res.json({ ...member, role: 'member' });
}));

const nextId = async (t, table, prefix, width) => {
  const [row] = await txQuery(
    t,
    `SELECT COALESCE(MAX(CAST(SUBSTR(id, ?) AS INTEGER)), 0) + 1 AS seq FROM ${table} WHERE id GLOB ?`,
    [prefix.length + 1, `${prefix}[0-9]*`]
  );
  return `${prefix}${String(row.seq).padStart(width, '0')}`;
};

app.get('/api/books', asyncRoute(async (_req, res) => {
  res.json(await query(
    'SELECT id, title, author, category, description, copies, available, created_at FROM books ORDER BY id'
  ));
}));

app.get('/api/stats', asyncRoute(async (_req, res) => {
  const [stats] = await query(
    `SELECT (SELECT COALESCE(SUM(copies), 0) FROM books) AS totalBooks,
            (SELECT COALESCE(SUM(available), 0) FROM books) AS availableBooks,
            (SELECT COUNT(*) FROM issues WHERE returned = 0) AS openIssues,
            (SELECT COUNT(*) FROM issues WHERE returned = 0 AND due < date('now')) AS overdueIssues`
  );
  res.json(stats);
}));

app.post('/api/books', requireAuth, adminOnly, asyncRoute(async (req, res) => {
  const { title, author, category, copies } = req.body;
  if (!title || !author) throw badRequest('Title and author are required');

  const totalCopies = Math.max(1, parseInt(copies, 10) || 1);
  const id = await withTx(async (t) => {
    const newId = await nextId(t, 'books', 'BK', 3);
    await t.execute({
      sql: `INSERT INTO books (id, title, author, category, description, copies, available)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [newId, title.trim(), author.trim(), (category || 'General').trim(), 'Added to the library collection.', totalCopies, totalCopies]
    });
    return newId;
  });

  res.status(201).json({ id, message: 'Book added' });
}));

app.delete('/api/books/:id', requireAuth, adminOnly, asyncRoute(async (req, res) => {
  const [used] = await query('SELECT 1 AS x FROM issues WHERE book_id = ? UNION ALL SELECT 1 AS x FROM book_requests WHERE book_id = ? LIMIT 1', [req.params.id, req.params.id]);
  if (used) throw badRequest('Cannot delete: this book has issue or request history');

  const result = await db.execute({ sql: 'DELETE FROM books WHERE id = ?', args: [req.params.id] });
  if (result.rowsAffected === 0) throw badRequest('Book not found');
  res.json({ message: 'Book deleted' });
}));

app.get('/api/members', requireAuth, adminOnly, asyncRoute(async (_req, res) => {
  res.json(await query('SELECT id, name, department, status, created_at FROM members ORDER BY id'));
}));

app.post('/api/members', requireAuth, adminOnly, asyncRoute(async (req, res) => {
  const { name, department, password } = req.body;
  if (!name) throw badRequest('Name is required');
  if (!password || password.length < 8) throw badRequest('Member password must be at least 8 characters');

  const id = await withTx(async (t) => {
    const newId = await nextId(t, 'members', 'LM', 4);
    await t.execute({
      sql: 'INSERT INTO members (id, name, department, status, password_hash) VALUES (?, ?, ?, ?, ?)',
      args: [newId, name.trim(), (department || 'General').trim(), 'Active', await bcrypt.hash(password, 12)]
    });
    return newId;
  });

  res.status(201).json({ id, message: 'Member added' });
}));

app.patch('/api/members/:id/password', requireAuth, adminOnly, asyncRoute(async (req, res) => {
  const { password } = req.body || {};
  if (!password || password.length < 8) throw badRequest('Password must be at least 8 characters');
  const result = await db.execute({ sql: 'UPDATE members SET password_hash = ? WHERE id = ?', args: [await bcrypt.hash(password, 12), req.params.id] });
  if (result.rowsAffected === 0) throw badRequest('Member not found');
  res.json({ message: 'Member password updated' });
}));

app.delete('/api/members/:id', requireAuth, adminOnly, asyncRoute(async (req, res) => {
  const [used] = await query('SELECT 1 AS x FROM issues WHERE member_id = ? UNION ALL SELECT 1 AS x FROM book_requests WHERE member_id = ? LIMIT 1', [req.params.id, req.params.id]);
  if (used) throw badRequest('Cannot delete: this member has issue or request history');

  const result = await db.execute({ sql: 'DELETE FROM members WHERE id = ?', args: [req.params.id] });
  if (result.rowsAffected === 0) throw badRequest('Member not found');
  res.json({ message: 'Member deleted' });
}));

app.get('/api/issues', requireAuth, adminOnly, asyncRoute(async (_req, res) => {
  res.json(await query(
    `SELECT i.id,
            i.book_id AS bookId,
            b.title AS bookTitle,
            i.member_id AS memberId,
            m.name AS memberName,
            i.issued AS issued,
            i.due AS due,
            i.returned AS returned
     FROM issues i
     JOIN books b ON b.id = i.book_id
     JOIN members m ON m.id = i.member_id
     ORDER BY i.id`
  ));
}));

const requestRows = `SELECT r.id, r.book_id AS bookId, b.title AS bookTitle, b.author AS bookAuthor,
                            b.available, r.member_id AS memberId, m.name AS memberName,
                            r.status, r.created_at AS createdAt, r.issue_id AS issueId
                     FROM book_requests r JOIN books b ON b.id = r.book_id
                     JOIN members m ON m.id = r.member_id`;

app.get('/api/requests', requireAuth, adminOnly, asyncRoute(async (_req, res) => {
  res.json(await query(`${requestRows} ORDER BY r.created_at DESC, r.id DESC`));
}));

app.get('/api/member/dashboard', requireAuth, memberOnly, asyncRoute(async (req, res) => {
  const [member] = await query('SELECT id, name, email, phone, department, status, created_at AS joinedAt FROM members WHERE id = ?', [req.user.id]);
  if (!member || member.status !== 'Active') return res.status(401).json({ message: 'Member account is unavailable' });
  const issues = await query(
    `SELECT i.id, i.book_id AS bookId, b.title AS bookTitle, b.author AS bookAuthor,
            i.issued, i.due, i.returned FROM issues i JOIN books b ON b.id = i.book_id
     WHERE i.member_id = ? ORDER BY i.id DESC`, [member.id]
  );
  const requests = await query(`${requestRows} WHERE r.member_id = ? ORDER BY r.created_at DESC, r.id DESC`, [member.id]);
  const books = await query('SELECT id, title, author, category, description, copies, available FROM books ORDER BY title');
  res.json({ member, books, issues, requests });
}));

app.patch('/api/member/profile', requireAuth, memberOnly, asyncRoute(async (req, res) => {
  const { name, email, phone } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) throw badRequest('Full name is required');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('Enter a valid email address');
  const result = await db.execute({
    sql: 'UPDATE members SET name = ?, email = ?, phone = ? WHERE id = ?',
    args: [name.trim(), (email || '').trim() || null, (phone || '').trim() || null, req.user.id]
  });
  if (result.rowsAffected === 0) throw badRequest('Member not found');
  res.json({ message: 'Profile updated successfully' });
}));

app.post('/api/member/password', requireAuth, memberOnly, asyncRoute(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 8) {
    throw badRequest('Enter your current password and a new password of at least 8 characters');
  }
  const [member] = await query('SELECT password_hash FROM members WHERE id = ?', [req.user.id]);
  if (!member?.password_hash || !(await bcrypt.compare(currentPassword, member.password_hash))) {
    return res.status(401).json({ message: 'Your current password is incorrect' });
  }
  await db.execute({ sql: 'UPDATE members SET password_hash = ? WHERE id = ?', args: [await bcrypt.hash(newPassword, 12), req.user.id] });
  res.json({ message: 'Password changed successfully' });
}));

app.post('/api/requests', requireAuth, memberOnly, asyncRoute(async (req, res) => {
  const { bookId } = req.body || {};
  if (!bookId) throw badRequest('Select a book to request');
  const id = await withTx(async (t) => {
    const [member] = await txQuery(t, 'SELECT status FROM members WHERE id = ?', [req.user.id]);
    if (!member || member.status !== 'Active') throw badRequest('Member is inactive');
    const [book] = await txQuery(t, 'SELECT id, available FROM books WHERE id = ?', [bookId]);
    if (!book) throw badRequest('Book not found');
    if (book.available <= 0) throw badRequest('This book is currently unavailable');
    const [pending] = await txQuery(t, "SELECT id FROM book_requests WHERE book_id = ? AND member_id = ? AND status = 'Pending' LIMIT 1", [bookId, req.user.id]);
    if (pending) throw badRequest('You already have a pending request for this book');
    await t.execute({ sql: 'INSERT INTO book_requests (book_id, member_id) VALUES (?, ?)', args: [bookId, req.user.id] });
    const [row] = await txQuery(t, 'SELECT last_insert_rowid() AS id');
    return row.id;
  });
  res.status(201).json({ id, message: 'Request sent to the library' });
}));

app.post('/api/requests/:id/accept', requireAuth, adminOnly, asyncRoute(async (req, res) => {
  const requestId = Number(req.params.id);
  if (!Number.isInteger(requestId) || requestId <= 0) throw badRequest('Invalid request id');
  await withTx(async (t) => {
    const [request] = await txQuery(t, "SELECT id, book_id, member_id, status FROM book_requests WHERE id = ?", [requestId]);
    if (!request) throw badRequest('Request not found');
    if (request.status !== 'Pending') throw badRequest('This request has already been reviewed');
    const [book] = await txQuery(t, 'SELECT available FROM books WHERE id = ?', [request.book_id]);
    const [member] = await txQuery(t, 'SELECT status FROM members WHERE id = ?', [request.member_id]);
    if (!book || book.available <= 0) throw badRequest('No available copies for this book');
    if (!member || member.status !== 'Active') throw badRequest('Member is inactive');
    await t.execute({
      sql: "INSERT INTO issues (book_id, member_id, due, returned) VALUES (?, ?, date('now', '+14 days'), 0)",
      args: [request.book_id, request.member_id]
    });
    const [issue] = await txQuery(t, 'SELECT last_insert_rowid() AS id');
    await t.execute({ sql: 'UPDATE books SET available = available - 1 WHERE id = ?', args: [request.book_id] });
    await t.execute({ sql: "UPDATE book_requests SET status = 'Accepted', issue_id = ? WHERE id = ?", args: [issue.id, requestId] });
  });
  res.json({ message: 'Request accepted and book issued' });
}));

app.post('/api/requests/:id/reject', requireAuth, adminOnly, asyncRoute(async (req, res) => {
  const result = await db.execute({
    sql: "UPDATE book_requests SET status = 'Rejected' WHERE id = ? AND status = 'Pending'",
    args: [req.params.id]
  });
  if (result.rowsAffected === 0) throw badRequest('Pending request not found');
  res.json({ message: 'Request rejected' });
}));

app.post('/api/issue', requireAuth, adminOnly, asyncRoute(async (req, res) => {
  const { bookId, memberId } = req.body;
  if (!bookId || !memberId) throw badRequest('Book and member are required');

  await withTx(async (t) => {
    const [book] = await txQuery(t, 'SELECT id, available FROM books WHERE id = ?', [bookId]);
    if (!book) throw badRequest('Book not found');
    if (book.available <= 0) throw badRequest('No available copies for this book');

    const [member] = await txQuery(t, 'SELECT id, status FROM members WHERE id = ?', [memberId]);
    if (!member) throw badRequest('Member not found');
    if (member.status !== 'Active') throw badRequest('Member is inactive');

    await t.execute({
      sql: "INSERT INTO issues (book_id, member_id, due, returned) VALUES (?, ?, date('now', '+14 days'), 0)",
      args: [bookId, memberId]
    });
    await t.execute({ sql: 'UPDATE books SET available = available - 1 WHERE id = ?', args: [bookId] });
  });

  res.status(201).json({ message: 'Book issued' });
}));

app.post('/api/return/:id', requireAuth, adminOnly, asyncRoute(async (req, res) => {
  const issueId = Number(req.params.id);
  if (!Number.isInteger(issueId) || issueId <= 0) throw badRequest('Invalid issue id');

  await withTx(async (t) => {
    const [issue] = await txQuery(t, 'SELECT id, book_id, returned FROM issues WHERE id = ?', [issueId]);
    if (!issue) throw badRequest('Issue record not found');
    if (issue.returned === 1) throw badRequest('Book is already returned');

    await t.execute({ sql: 'UPDATE issues SET returned = 1 WHERE id = ?', args: [issueId] });
    await t.execute({ sql: 'UPDATE books SET available = available + 1 WHERE id = ?', args: [issue.book_id] });
  });

  res.json({ message: 'Book returned' });
}));

app.get('/', (_req, res) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  const message = status >= 500 ? 'Internal server error' : err.message;
  return res.status(status).json({ message });
});

module.exports = app;
