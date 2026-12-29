import { Router } from 'express';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { one, secret } from './db.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const scrypt = (password, salt) =>
  new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key))),
  );

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [saltHex, hashHex] = stored.split(':');
  const key = await scrypt(password, Buffer.from(saltHex, 'hex'));
  const expected = Buffer.from(hashHex, 'hex');
  return expected.length === key.length && crypto.timingSafeEqual(expected, key);
}

const signToken = (user) =>
  jwt.sign({ sub: String(user.id), email: user.email }, secret, { expiresIn: '30d' });

function readCredentials(body) {
  return {
    email: String(body?.email ?? '').trim().toLowerCase(),
    password: String(body?.password ?? ''),
  };
}

/** Basic brute-force protection: 20 attempts per IP per 15 minutes. */
const attempts = new Map();
function rateLimit(req, res, next) {
  const now = Date.now();
  const entry = attempts.get(req.ip);
  if (!entry || entry.reset < now) {
    attempts.set(req.ip, { count: 1, reset: now + 15 * 60_000 });
  } else if (++entry.count > 20) {
    return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  }
  if (attempts.size > 10_000) {
    for (const [ip, e] of attempts) if (e.reset < now) attempts.delete(ip);
  }
  next();
}

export const authRouter = Router();
authRouter.use(rateLimit);

authRouter.post('/signup', async (req, res) => {
  const { email, password } = readCredentials(req.body);
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 8) {
    return res.status(400).json({ error: 'Use a password with at least 8 characters.' });
  }
  if (await one('SELECT 1 FROM users WHERE email = $1', [email])) {
    return res.status(409).json({ error: 'That email already has an account. Log in instead.' });
  }

  const hash = await hashPassword(password);
  const user = await one(
    'INSERT INTO users (email, password_hash) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING RETURNING id, email',
    [email, hash],
  );
  if (!user) return res.status(409).json({ error: 'That email already has an account. Log in instead.' });
  res.status(201).json({ token: signToken(user), user });
});

authRouter.post('/login', async (req, res) => {
  const { email, password } = readCredentials(req.body);
  const row = await one('SELECT id, email, password_hash FROM users WHERE email = $1', [email]);
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    return res.status(401).json({ error: 'Email or password is incorrect.' });
  }
  const user = { id: row.id, email: row.email };
  res.json({ token: signToken(user), user });
});

export async function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Log in to continue.' });

  let payload;
  try {
    payload = jwt.verify(token, secret);
  } catch {
    return res.status(401).json({ error: 'Your session expired. Log in again.' });
  }
  const user = await one('SELECT id, email FROM users WHERE id = $1', [Number(payload.sub)]);
  if (!user) return res.status(401).json({ error: 'Log in to continue.' });
  req.user = user;
  next();
}
