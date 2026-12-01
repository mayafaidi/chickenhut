
const path = require('path');

try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch {}

const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { createClient } = require('@libsql/client');

// ---------- Environment Variables ----------

const {
  ADMIN_PASSWORD,
  JWT_SECRET,
  PORT = 3000,
  NODE_ENV
} = process.env;

if (!ADMIN_PASSWORD || !JWT_SECRET || JWT_SECRET.length < 32) {
  console.error('يجب ضبط ADMIN_PASSWORD و JWT_SECRET (32 حرفا على الأقل)');
  process.exit(1);
}

const ADMIN_HASH = bcrypt.hashSync(ADMIN_PASSWORD, 12);

// ---------- Database: Turso or Local SQLite ----------

let dbUrl = process.env.TURSO_DATABASE_URL;

if (!dbUrl) {
  fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
  dbUrl = 'file:' + path.join(__dirname, 'data', 'zion.db');
}

const db = createClient({
  url: dbUrl,
  authToken: process.env.TURSO_AUTH_TOKEN
});

const all = async (sql, args = []) => {
  const result = await db.execute({ sql, args });
  return result.rows.map(row => ({ ...row }));
};

const run = (sql, args = []) => {
  return db.execute({ sql, args });
};

const ah = fn => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Express App ----------

const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:']
    }
  }
}));

app.use(express.json({ limit: '10kb' }));
app.use(cookieParser());

app.get('/healthz', (req, res) => {
  res.type('text').send('ok');
});

app.use(express.static(path.join(__dirname, 'public'), {
  extensions: ['html']
}));

// ---------- Public API ----------

const submitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'محاولات كثيرة، حاول لاحقا' }
});

app.post('/api/ratings', submitLimiter, ah(async (req, res) => {
  const rating = Number(req.body?.rating);

  const comment =
    typeof req.body?.comment === 'string'
      ? req.body.comment.trim()
      : '';

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({
      error: 'اختر تقييما من 1 إلى 5'
    });
  }

  if (comment.length > 1000) {
    return res.status(400).json({
      error: 'التعليق طويل جدا (الحد 1000 حرف)'
    });
  }

  await run(
    'INSERT INTO feedback (rating, comment) VALUES (?, ?)',
    [rating, comment]
  );

  res.status(201).json({ ok: true });
}));

// Public feedback

app.get('/api/feedback', ah(async (req, res) => {
  const rows = await all(`
    SELECT rating, comment, created_at, pinned
    FROM feedback
    WHERE hidden = 0
      AND comment <> ''
      AND (approved = 1 OR pinned = 1)
    ORDER BY pinned DESC, created_at DESC
    LIMIT 100
  `);

  res.json(rows);
}));

// ---------- Authentication ----------

const COOKIE = 'zion_admin';

const cookieOpts = {
  httpOnly: true,
  sameSite: 'strict',
  secure: NODE_ENV === 'production',
  maxAge: 8 * 60 * 60 * 1000,
  path: '/'
};

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: {
    error: 'محاولات كثيرة، حاول بعد 15 دقيقة'
  }
});

// Admin login

app.post('/api/admin/login', loginLimiter, (req, res) => {
  const pw =
    typeof req.body?.password === 'string'
      ? req.body.password
      : '';

  if (!bcrypt.compareSync(pw, ADMIN_HASH)) {
    return res.status(401).json({
      error: 'كلمة المرور غير صحيحة'
    });
  }

  const token = jwt.sign(
    { role: 'owner' },
    JWT_SECRET,
    { expiresIn: '8h' }
  );

  res.cookie(COOKIE, token, cookieOpts).json({
    ok: true
  });
});

// Admin logout

app.post('/api/admin/logout', (req, res) => {
  res.clearCookie(COOKIE, {
    ...cookieOpts,
    maxAge: undefined
  }).json({ ok: true });
});

// Verify admin

function requireOwner(req, res, next) {
  try {
    const p = jwt.verify(
      req.cookies[COOKIE] || '',
      JWT_SECRET
    );

    if (p.role === 'owner') {
      return next();
    }
  } catch {}

  res.status(401).json({
    error: 'غير مصرّح'
  });
}

// CSRF protection

function requireJson(req, res, next) {
  if (
    ['GET', 'HEAD'].includes(req.method) ||
    req.method === 'DELETE' ||
    req.is('application/json')
  ) {
    return next();
  }

  res.status(415).json({
    error: 'نوع غير مدعوم'
  });
}

// ---------- Admin Router ----------

const admin = express.Router();

admin.use(requireOwner, requireJson);

admin.get('/me', (req, res) => {
  res.json({ ok: true });
});

// Statistics

admin.get('/stats', ah(async (req, res) => {
  const [t] = await all(`
    SELECT
      COUNT(*) total,
      COALESCE(AVG(rating), 0) avg,
      COALESCE(SUM(comment <> ''), 0) comments
    FROM feedback
  `);

  const dist = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0
  };

  (
    await all(
      'SELECT rating, COUNT(*) c FROM feedback GROUP BY rating'
    )
  ).forEach(r => {
    dist[r.rating] = Number(r.c);
  });

  res.json({
    total: Number(t.total),
    average: Math.round(Number(t.avg) * 10) / 10,
    comments: Number(t.comments),
    distribution: dist
  });
}));

// Sorting and filtering

const SORTS = {
  newest: 'created_at DESC',
  oldest: 'created_at ASC',
  highest: 'rating DESC, created_at DESC',
  lowest: 'rating ASC, created_at DESC'
};

const VIEWS = {
  all: '1=1',
  pinned: 'pinned = 1',
  hidden: 'hidden = 1',
  public: 'hidden = 0 AND (approved = 1 OR pinned = 1)',
  pending: 'hidden = 0 AND approved = 0 AND pinned = 0'
};

// Get feedback

admin.get('/feedback', ah(async (req, res) => {
  const where = [
    VIEWS[req.query.view] || VIEWS.all
  ];

  const params = [];

  const r = Number(req.query.rating);

  if (Number.isInteger(r) && r >= 1 && r <= 5) {
    where.push('rating = ?');
    params.push(r);
  }

  if (typeof req.query.q === 'string' && req.query.q.trim()) {
    where.push("comment LIKE ? ESCAPE '\\'");

    params.push(
      '%' +
      req.query.q.trim().replace(/[\\%_]/g, '\\$&') +
      '%'
    );
  }

  const rows = await all(`
    SELECT *
    FROM feedback
    WHERE ${where.join(' AND ')}
    ORDER BY ${SORTS[req.query.sort] || SORTS.newest}
    LIMIT 500
  `, params);

  res.json(rows);
}));

// Update feedback

admin.patch('/feedback/:id', ah(async (req, res) => {
  const id = Number(req.params.id);

  const sets = [];
  const vals = [];

  for (const k of ['pinned', 'hidden', 'approved']) {
    if (k in (req.body || {})) {
      if (typeof req.body[k] !== 'boolean') {
        return res.status(400).json({
          error: `قيمة ${k} غير صالحة`
        });
      }

      sets.push(`${k} = ?`);
      vals.push(req.body[k] ? 1 : 0);
    }
  }

  if (!Number.isInteger(id) || !sets.length) {
    return res.status(400).json({
      error: 'طلب غير صالح'
    });
  }

  // Pinning also means approval
  if (req.body.pinned === true) {
    sets.push('approved = 1');
  }

  const info = await run(`
    UPDATE feedback
    SET ${sets.join(', ')}
    WHERE id = ?
  `, [...vals, id]);

  if (!info.rowsAffected) {
    return res.status(404).json({
      error: 'غير موجود'
    });
  }

  const [updated] = await all(
    'SELECT * FROM feedback WHERE id = ?',
    [id]
  );

  res.json(updated);
}));

// Delete feedback

admin.delete('/feedback/:id', ah(async (req, res) => {
  const id = Number(req.params.id);

  const info = await run(
    'DELETE FROM feedback WHERE id = ?',
    [id]
  );

  if (!info.rowsAffected) {
    return res.status(404).json({
      error: 'غير موجود'
    });
  }

  res.json({ ok: true });
}));

// ---------- Register Admin Routes ----------

app.use('/api/admin', admin);

app.use('/api', (req, res) => {
  res.status(404).json({
    error: 'غير موجود'
  });
});

// ---------- Error Handler ----------

app.use((err, req, res, next) => {
  console.error(err);

  res.status(err.status || 500).json({
    error: err.status === 400
      ? 'طلب غير صالح'
      : 'خطأ في الخادم'
  });
});

// ---------- Initialize Database and Start Server ----------

db.execute(`
  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (
      strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    ),
    approved INTEGER NOT NULL DEFAULT 0,
    pinned INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0
  )
`)
.then(() => {
  app.listen(PORT, () => {
    console.log(
      `http://localhost:${PORT} | لوحة التحكم: /admin`
    );
  });
})
.catch(e => {
  console.error(
    'تعذر الاتصال بقاعدة البيانات:',
    e.message
  );

  process.exit(1);
});
