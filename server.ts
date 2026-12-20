import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

const PORT = Number(process.env.PORT) || 3000;
const TELEGRAM_API_BASE = 'https://api.telegram.org';
const CHAT_ID_REGEX = /^-?\d{4,20}$/;
const CHANNEL_USERNAME_REGEX = /^@[a-zA-Z0-9_]{5,32}$/;
const BOT_TOKEN_REGEX = /^\d{5,15}:[A-Za-z0-9_-]{20,80}$/;

const SESSION_SIGNING_SECRET =
  (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

interface FirebaseClientConfig {
  apiKey?: string;
  projectId?: string;
}

function loadFirebaseConfig(): FirebaseClientConfig {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

const FIREBASE_CONFIG = loadFirebaseConfig();
const APP_ID = 'RES-vacation-app';

let runtimeBotToken: string | null = null;
let runtimeTokenCleared = false;
let cachedBotInfo: { token: string; username?: string; firstName?: string; fetchedAt: number } | null = null;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
const strictRateBuckets = new Map<string, { count: number; resetAt: number }>();

function getTokenSource(): 'panel' | 'env' | 'none' {
  if (runtimeBotToken) return 'panel';
  if (!runtimeTokenCleared && (process.env.TELEGRAM_BOT_TOKEN || '').trim()) return 'env';
  return 'none';
}

function getBotToken(): string {
  if (runtimeBotToken) return runtimeBotToken;
  if (runtimeTokenCleared) return '';
  return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function maskBotToken(token: string): string {
  if (!token) return '';
  const colonIdx = token.indexOf(':');
  if (colonIdx <= 0) return '••••••';
  const botId = token.slice(0, colonIdx);
  const secret = token.slice(colonIdx + 1);
  if (secret.length <= 6) return `${botId}:••••••`;
  return `${botId}:${secret.slice(0, 3)}••••••${secret.slice(-4)}`;
}

function sanitizeTelegramError(message: string, token: string): string {
  if (!message) return 'Ошибка Telegram API';
  let sanitized = message;
  const secrets = [token, runtimeBotToken || '', (process.env.TELEGRAM_BOT_TOKEN || '').trim()].filter(Boolean);
  for (const s of secrets) {
    sanitized = sanitized.split(s).join('[REDACTED]');
  }
  return sanitized;
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signSessionToken(payload: { userId: string; role: string }): string {
  const body = {
    userId: payload.userId,
    role: payload.role,
    exp: Date.now() + SESSION_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SIGNING_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): { userId: string; role: string } | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SIGNING_SECRET).update(encoded).digest('base64url');
  if (!safeTimingEqual(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    if (typeof parsed.userId !== 'string' || typeof parsed.role !== 'string') return null;
    return { userId: parsed.userId, role: parsed.role };
  } catch {
    return null;
  }
}

interface FirestoreUserRecord {
  id: string;
  role: string;
  email: string;
  password: string;
}

function extractFirestoreVal(field: any): string {
  if (!field) return '';
  if (typeof field.stringValue === 'string') return field.stringValue;
  if (typeof field.integerValue === 'string' || typeof field.integerValue === 'number') {
    return String(field.integerValue);
  }
  return '';
}

async function fetchFirestoreUsers(): Promise<FirestoreUserRecord[]> {
  const projectId = FIREBASE_CONFIG.projectId;
  if (!projectId) return [];
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/(default)/documents/artifacts/${encodeURIComponent(APP_ID)}/public/data/users?pageSize=250`;

  const res = await fetch(url);
  if (!res.ok) return [];
  const data: any = await res.json();
  const docs = Array.isArray(data?.documents) ? data.documents : [];
  return docs.map((d: any) => {
    const f = d?.fields || {};
    return {
      id: extractFirestoreVal(f.id),
      role: extractFirestoreVal(f.role),
      email: extractFirestoreVal(f.email),
      password: extractFirestoreVal(f.password)
    };
  });
}

async function verifyFirebaseIdTokenEmail(idToken: string): Promise<string | null> {
  const apiKey = FIREBASE_CONFIG.apiKey;
  if (!apiKey || !idToken || typeof idToken !== 'string') return null;
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken })
    }
  );
  if (!res.ok) return null;
  const data: any = await res.json();
  const email = data?.users?.[0]?.email;
  return typeof email === 'string' ? email.trim().toLowerCase() : null;
}

async function authenticateAdminOrCeoFromCredentials(input: {
  userId?: unknown;
  password?: unknown;
  firebaseIdToken?: unknown;
}): Promise<{ userId: string; role: string } | null> {
  const users = await fetchFirestoreUsers();
  if (users.length === 0) return null;

  if (typeof input.firebaseIdToken === 'string' && input.firebaseIdToken.trim()) {
    const email = await verifyFirebaseIdTokenEmail(input.firebaseIdToken.trim());
    if (!email) return null;
    const matched = users.find(
      (u) => u.email.trim().toLowerCase() === email && (u.role === 'admin' || u.role === 'ceo')
    );
    if (matched) return { userId: matched.id, role: matched.role };
    return null;
  }

  const uid =
    typeof input.userId === 'number'
      ? String(input.userId)
      : typeof input.userId === 'string'
        ? input.userId.trim()
        : '';
  const pwd = typeof input.password === 'string' ? input.password : '';
  if (!uid || !pwd) return null;

  const matched = users.find((u) => u.id === uid && (u.role === 'admin' || u.role === 'ceo'));
  if (!matched || !matched.password) return null;
  if (!safeTimingEqual(matched.password, pwd)) return null;
  return { userId: matched.id, role: matched.role };
}

async function verifyAdminOrCeoRequest(req: Request): Promise<{ userId: string; role: string } | null> {
  const customSessionHeader = req.headers['x-admin-session'];
  if (typeof customSessionHeader === 'string' && customSessionHeader.trim()) {
    const verified = verifySessionToken(customSessionHeader.trim());
    if (verified && (verified.role === 'admin' || verified.role === 'ceo')) {
      return verified;
    }
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const verified = verifySessionToken(authHeader.slice(7).trim());
    if (verified && (verified.role === 'admin' || verified.role === 'ceo')) {
      return verified;
    }
  }

  return authenticateAdminOrCeoFromCredentials({
    userId: req.body?.authUserId,
    password: req.body?.authPassword,
    firebaseIdToken: req.body?.firebaseIdToken
  });
}

function isSameOriginOrAjax(req: Request): boolean {
  const xrw = req.headers['x-requested-with'];
  if (xrw === 'XMLHttpRequest') return true;
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost === host;
    } catch {
      return false;
    }
  }
  return false;
}

function checkRateLimit(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return next();
  }
  if (bucket.count >= 40) {
    return res.status(429).json({ ok: false, error: 'Слишком много запросов к Telegram API. Попробуйте через минуту.' });
  }
  bucket.count += 1;
  return next();
}

function checkStrictRateLimit(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const bucket = strictRateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    strictRateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return next();
  }
  if (bucket.count >= 15) {
    return res.status(429).json({ ok: false, error: 'Слишком много попыток. Попробуйте через минуту.' });
  }
  bucket.count += 1;
  return next();
}

function isValidChatId(value: unknown): string | null {
  const raw = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!raw) return null;
  if (CHAT_ID_REGEX.test(raw) || CHANNEL_USERNAME_REGEX.test(raw)) {
    return raw;
  }
  return null;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (
      typeof origin === 'string' &&
      (origin.startsWith('https://') ||
        origin.startsWith('http://localhost') ||
        origin.startsWith('http://127.0.0.1'))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With, X-Admin-Session');
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  app.post('/api/auth/session', checkStrictRateLimit, async (req: Request, res: Response) => {
    if (!isSameOriginOrAjax(req)) {
      return res.status(403).json({ ok: false, error: 'Запрещенный источник запроса.' });
    }
    const authUser = await authenticateAdminOrCeoFromCredentials({
      userId: req.body?.userId,
      password: req.body?.password,
      firebaseIdToken: req.body?.firebaseIdToken
    });
    if (!authUser) {
      return res.status(401).json({ ok: false, error: 'Не удалось подтвердить права администратора.' });
    }
    const token = signSessionToken(authUser);
    return res.json({ ok: true, token });
  });

  app.get('/api/telegram/status', async (_req: Request, res: Response) => {
    const token = getBotToken();
    const source = getTokenSource();
    if (!token) {
      return res.json({ configured: false, source: 'none' });
    }

    const maskedToken = maskBotToken(token);
    const now = Date.now();
    if (cachedBotInfo && cachedBotInfo.token === token && now - cachedBotInfo.fetchedAt < 60_000) {
      return res.json({
        configured: true,
        source,
        maskedToken,
        bot: { username: cachedBotInfo.username, firstName: cachedBotInfo.firstName }
      });
    }

    try {
      const tgRes = await fetch(`${TELEGRAM_API_BASE}/bot${token}/getMe`);
      const data: any = await tgRes.json();
      if (!tgRes.ok || !data?.ok) {
        return res.json({
          configured: true,
          source,
          maskedToken,
          botError: sanitizeTelegramError(data?.description || 'Не удалось проверить токен бота', token)
        });
      }
      cachedBotInfo = {
        token,
        username: data.result?.username,
        firstName: data.result?.first_name,
        fetchedAt: now
      };
      return res.json({
        configured: true,
        source,
        maskedToken,
        bot: { username: cachedBotInfo.username, firstName: cachedBotInfo.firstName }
      });
    } catch (err: any) {
      return res.json({
        configured: true,
        source,
        maskedToken,
        botError: sanitizeTelegramError(err?.message || 'Ошибка соединения с Telegram API', token)
      });
    }
  });

  app.post('/api/telegram/token', checkStrictRateLimit, async (req: Request, res: Response) => {
    if (!isSameOriginOrAjax(req)) {
      return res.status(403).json({ ok: false, error: 'Запрещенный источник запроса.' });
    }

    const authUser = await verifyAdminOrCeoRequest(req);
    if (!authUser) {
      return res.status(401).json({
        ok: false,
        requiresAuth: true,
        error: 'Требуется подтверждение пароля администратора или СЕО.'
      });
    }

    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!BOT_TOKEN_REGEX.test(rawToken)) {
      return res.status(400).json({
        ok: false,
        error: 'Некорректный формат токена. Укажите токен от @BotFather вида 123456789:ABCdef...'
      });
    }

    try {
      const tgRes = await fetch(`${TELEGRAM_API_BASE}/bot${rawToken}/getMe`);
      const data: any = await tgRes.json();
      if (!tgRes.ok || !data?.ok) {
        return res.status(400).json({
          ok: false,
          error: sanitizeTelegramError(
            data?.description || 'Telegram не принял этот токен. Проверьте правильность токена.',
            rawToken
          )
        });
      }

      runtimeBotToken = rawToken;
      runtimeTokenCleared = false;
      cachedBotInfo = {
        token: rawToken,
        username: data.result?.username,
        firstName: data.result?.first_name,
        fetchedAt: Date.now()
      };

      // Refresh in-memory session token if authenticated via credentials
      const freshSessionToken = signSessionToken(authUser);

      return res.json({
        ok: true,
        configured: true,
        source: 'panel',
        maskedToken: maskBotToken(rawToken),
        bot: { username: cachedBotInfo.username, firstName: cachedBotInfo.firstName },
        sessionToken: freshSessionToken
      });
    } catch (err: any) {
      return res.status(502).json({
        ok: false,
        error: sanitizeTelegramError(err?.message || 'Ошибка соединения с Telegram API', rawToken)
      });
    }
  });

  app.delete('/api/telegram/token', checkStrictRateLimit, async (req: Request, res: Response) => {
    if (!isSameOriginOrAjax(req)) {
      return res.status(403).json({ ok: false, error: 'Запрещенный источник запроса.' });
    }

    const authUser = await verifyAdminOrCeoRequest(req);
    if (!authUser) {
      return res.status(401).json({
        ok: false,
        requiresAuth: true,
        error: 'Требуется подтверждение пароля администратора или СЕО.'
      });
    }

    const mode = req.body?.mode === 'clear_all' ? 'clear_all' : 'revert_env';
    runtimeBotToken = null;
    runtimeTokenCleared = mode === 'clear_all';
    cachedBotInfo = null;

    const freshSessionToken = signSessionToken(authUser);

    return res.json({
      ok: true,
      configured: Boolean(getBotToken()),
      source: getTokenSource(),
      sessionToken: freshSessionToken
    });
  });

  app.get('/api/telegram/updates', checkRateLimit, async (_req: Request, res: Response) => {
    const token = getBotToken();
    if (!token) {
      return res.status(400).json({ ok: false, error: 'Токен Telegram-бота не настроен на сервере.' });
    }

    try {
      const tgRes = await fetch(
        `${TELEGRAM_API_BASE}/bot${token}/getUpdates?limit=40&allowed_updates=${encodeURIComponent(JSON.stringify(['message']))}`
      );
      const data: any = await tgRes.json();
      if (!tgRes.ok || !data?.ok) {
        return res.status(502).json({
          ok: false,
          error: sanitizeTelegramError(data?.description || 'Не удалось получить сообщения бота', token)
        });
      }

      const chatMap = new Map<string, any>();
      const updates = Array.isArray(data.result) ? data.result : [];
      for (const upd of updates) {
        const msg = upd?.message;
        const chat = msg?.chat;
        if (!chat || chat.id === undefined || chat.id === null) continue;
        const chatId = String(chat.id);
        chatMap.set(chatId, {
          chatId,
          type: chat.type || 'private',
          title: chat.title || '',
          firstName: chat.first_name || msg?.from?.first_name || '',
          lastName: chat.last_name || msg?.from?.last_name || '',
          username: chat.username || msg?.from?.username || '',
          lastText: typeof msg?.text === 'string' ? msg.text.slice(0, 80) : '',
          date: msg?.date ? msg.date * 1000 : Date.now()
        });
      }

      const chats = Array.from(chatMap.values()).sort((a, b) => b.date - a.date);
      return res.json({ ok: true, chats });
    } catch (err: any) {
      return res.status(502).json({
        ok: false,
        error: sanitizeTelegramError(err?.message || 'Ошибка обращения к Telegram API', token)
      });
    }
  });

  app.post('/api/telegram/send', checkRateLimit, async (req: Request, res: Response) => {
    if (!isSameOriginOrAjax(req)) {
      return res.status(403).json({ ok: false, error: 'Запрещенный источник запроса.' });
    }

    const token = getBotToken();
    if (!token) {
      return res.status(400).json({ ok: false, error: 'Токен Telegram-бота не настроен на сервере.' });
    }

    const chatId = isValidChatId(req.body?.chatId);
    if (!chatId) {
      return res.status(400).json({ ok: false, error: 'Некорректный Telegram ID получателя.' });
    }

    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!rawText || rawText.length > 4096) {
      return res.status(400).json({ ok: false, error: 'Текст сообщения должен быть от 1 до 4096 символов.' });
    }

    const parseMode = req.body?.parseMode === 'MarkdownV2' ? 'MarkdownV2' : 'HTML';

    try {
      const tgRes = await fetch(`${TELEGRAM_API_BASE}/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: rawText,
          parse_mode: parseMode,
          disable_web_page_preview: true
        })
      });

      const data: any = await tgRes.json();
      if (!tgRes.ok || !data?.ok) {
        return res.status(502).json({
          ok: false,
          error: sanitizeTelegramError(data?.description || 'Telegram отклонил отправку сообщения', token)
        });
      }

      return res.json({ ok: true, messageId: data.result?.message_id });
    } catch (err: any) {
      return res.status(502).json({
        ok: false,
        error: sanitizeTelegramError(err?.message || 'Ошибка соединения с Telegram API', token)
      });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ ok: false, error: 'Маршрут API не найден.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: 'spa'
      });
      app.use(vite.middlewares);
    } catch (err) {
      if (fs.existsSync(distPath)) {
        app.use(express.static(distPath));
        app.use((_req: Request, res: Response) => {
          res.sendFile(path.join(distPath, 'index.html'));
        });
      } else {
        throw err;
      }
    }
  } else {
    app.use(express.static(distPath));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
