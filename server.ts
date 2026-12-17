import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';

const PORT = Number(process.env.PORT) || 3000;
const TELEGRAM_API_BASE = 'https://api.telegram.org';
const CHAT_ID_REGEX = /^-?\d{4,20}$/;
const CHANNEL_USERNAME_REGEX = /^@[a-zA-Z0-9_]{5,32}$/;

let cachedBotInfo: { username?: string; firstName?: string; fetchedAt: number } | null = null;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function getBotToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function sanitizeTelegramError(message: string, token: string): string {
  if (!message) return 'Ошибка Telegram API';
  return token ? message.split(token).join('[REDACTED]') : message;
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

  app.get('/api/telegram/status', async (_req: Request, res: Response) => {
    const token = getBotToken();
    if (!token) {
      return res.json({ configured: false });
    }

    const now = Date.now();
    if (cachedBotInfo && now - cachedBotInfo.fetchedAt < 60_000) {
      return res.json({
        configured: true,
        bot: { username: cachedBotInfo.username, firstName: cachedBotInfo.firstName }
      });
    }

    try {
      const tgRes = await fetch(`${TELEGRAM_API_BASE}/bot${token}/getMe`);
      const data: any = await tgRes.json();
      if (!tgRes.ok || !data?.ok) {
        return res.json({
          configured: true,
          botError: sanitizeTelegramError(data?.description || 'Не удалось проверить токен бота', token)
        });
      }
      cachedBotInfo = {
        username: data.result?.username,
        firstName: data.result?.first_name,
        fetchedAt: now
      };
      return res.json({
        configured: true,
        bot: { username: cachedBotInfo.username, firstName: cachedBotInfo.firstName }
      });
    } catch (err: any) {
      return res.json({
        configured: true,
        botError: sanitizeTelegramError(err?.message || 'Ошибка соединения с Telegram API', token)
      });
    }
  });

  app.get('/api/telegram/updates', checkRateLimit, async (_req: Request, res: Response) => {
    const token = getBotToken();
    if (!token) {
      return res.status(400).json({ ok: false, error: 'TELEGRAM_BOT_TOKEN не настроен на сервере.' });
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
      return res.status(400).json({ ok: false, error: 'TELEGRAM_BOT_TOKEN не настроен на сервере.' });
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

  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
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
