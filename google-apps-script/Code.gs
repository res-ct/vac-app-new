/**
 * Google Apps Script прокси для Telegram-бота (График отпусков)
 * Безопасно хранит токен бота на стороне Google (PropertiesService), не передавая его в браузер.
 *
 * Как подключить (подробно):
 * 1. Откройте https://script.google.com -> "Новый проект".
 * 2. Удалите всё содержимое и вставьте весь этот файл.
 * 3. (Необязательно) Вставьте токен в Script Properties (TELEGRAM_BOT_TOKEN) ИЛИ задайте его позже прямо в Админ-панели сайта.
 * 4. Нажмите "Начать развёртывание" -> "Новое развёртывание" -> Тип: "Веб-приложение".
 *    - Запуск от имени: "От моего имени" (Me)
 *    - У кого есть доступ: "Все" (Anyone)
 * 5. Скопируйте URL веб-приложения (https://script.google.com/macros/s/.../exec)
 *    и вставьте его в переменную VITE_API_BASE_URL на GitHub.
 */

var FIREBASE_PROJECT_ID = 'res-vacation-app';
var FIREBASE_WEB_API_KEY = 'AIzaSyD3aWXzJFhk3rv-QcQPU0k61_I-EFGC4r8';
var APP_ID = 'RES-vacation-app';
var SESSION_TTL_MS = 12 * 60 * 60 * 1000;
var TELEGRAM_API_BASE = 'https://api.telegram.org';
var BOT_TOKEN_REGEX = /^\d{5,15}:[A-Za-z0-9_-]{20,80}$/;
var CHAT_ID_REGEX = /^-?\d{4,20}$/;
var CHANNEL_USERNAME_REGEX = /^@[a-zA-Z0-9_]{5,32}$/;

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : 'status';
  if (action === 'updates') {
    return jsonResponse(handleUpdates());
  }
  return jsonResponse(handleStatus());
}

function doPost(e) {
  var body = {};
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    body = JSON.parse(raw);
  } catch (err) {
    return jsonResponse({ ok: false, error: 'Некорректный формат запроса.' });
  }

  var action = String(body.action || '');
  if (action === 'session') return jsonResponse(handleSession(body));
  if (action === 'setToken') return jsonResponse(handleSetToken(body));
  if (action === 'resetToken') return jsonResponse(handleResetToken(body));
  if (action === 'send') return jsonResponse(handleSend(body));

  return jsonResponse({ ok: false, error: 'Неизвестное действие API.' });
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getBotToken() {
  var props = PropertiesService.getScriptProperties();
  return (props.getProperty('TELEGRAM_BOT_TOKEN') || '').trim();
}

function getSessionSecret() {
  var props = PropertiesService.getScriptProperties();
  var secret = (props.getProperty('SESSION_SECRET') || '').trim();
  if (!secret) {
    secret = Utilities.getUuid() + '-' + Utilities.getUuid();
    props.setProperty('SESSION_SECRET', secret);
  }
  return secret;
}

function maskBotToken(token) {
  if (!token) return '';
  var colonIdx = token.indexOf(':');
  if (colonIdx <= 0) return '••••••';
  var botId = token.slice(0, colonIdx);
  var secret = token.slice(colonIdx + 1);
  if (secret.length <= 6) return botId + ':••••••';
  return botId + ':' + secret.slice(0, 3) + '••••••' + secret.slice(-4);
}

function sanitizeTelegramError(message, token) {
  if (!message) return 'Ошибка Telegram API';
  var out = String(message);
  var active = getBotToken();
  var secrets = [token || '', active || ''];
  for (var i = 0; i < secrets.length; i++) {
    if (secrets[i]) {
      out = out.split(secrets[i]).join('[REDACTED]');
    }
  }
  return out;
}

function safeTimingEqual(a, b) {
  var s1 = String(a || '');
  var s2 = String(b || '');
  var maxLen = Math.max(s1.length, s2.length);
  var diff = s1.length ^ s2.length;
  for (var i = 0; i < maxLen; i++) {
    var c1 = i < s1.length ? s1.charCodeAt(i) : 0;
    var c2 = i < s2.length ? s2.charCodeAt(i) : 0;
    diff |= c1 ^ c2;
  }
  return diff === 0;
}

function toBase64Url(bytesOrStr) {
  var bytes = typeof bytesOrStr === 'string'
    ? Utilities.newBlob(bytesOrStr, 'UTF-8').getBytes()
    : bytesOrStr;
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
}

function fromBase64Url(encoded) {
  var s = String(encoded || '');
  while (s.length % 4 !== 0) s += '=';
  var bytes = Utilities.base64DecodeWebSafe(s);
  return Utilities.newBlob(bytes).getDataAsString('UTF-8');
}

function signSessionToken(authUser) {
  var body = {
    userId: authUser.userId,
    role: authUser.role,
    exp: Date.now() + SESSION_TTL_MS
  };
  var encoded = toBase64Url(JSON.stringify(body));
  var sigBytes = Utilities.computeHmacSha256Signature(encoded, getSessionSecret());
  var sig = toBase64Url(sigBytes);
  return encoded + '.' + sig;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || token.indexOf('.') === -1) return null;
  var parts = token.split('.');
  if (parts.length !== 2) return null;
  var encoded = parts[0];
  var sig = parts[1];
  var expectedSig = toBase64Url(Utilities.computeHmacSha256Signature(encoded, getSessionSecret()));
  if (!safeTimingEqual(sig, expectedSig)) return null;
  try {
    var parsed = JSON.parse(fromBase64Url(encoded));
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    if (typeof parsed.userId !== 'string' || typeof parsed.role !== 'string') return null;
    return { userId: parsed.userId, role: parsed.role };
  } catch (err) {
    return null;
  }
}

function extractFirestoreVal(field) {
  if (!field) return '';
  if (typeof field.stringValue === 'string') return field.stringValue;
  if (typeof field.integerValue === 'string' || typeof field.integerValue === 'number') {
    return String(field.integerValue);
  }
  return '';
}

function fetchFirestoreUsers() {
  var url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(FIREBASE_PROJECT_ID) +
    '/databases/(default)/documents/artifacts/' + encodeURIComponent(APP_ID) + '/public/data/users?pageSize=250';
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return [];
  var data = JSON.parse(res.getContentText() || '{}');
  var docs = Array.isArray(data.documents) ? data.documents : [];
  var users = [];
  for (var i = 0; i < docs.length; i++) {
    var f = (docs[i] && docs[i].fields) ? docs[i].fields : {};
    users.push({
      id: extractFirestoreVal(f.id),
      role: extractFirestoreVal(f.role),
      email: extractFirestoreVal(f.email),
      password: extractFirestoreVal(f.password)
    });
  }
  return users;
}

function verifyFirebaseIdTokenEmail(idToken) {
  if (!idToken || typeof idToken !== 'string') return null;
  var url = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(FIREBASE_WEB_API_KEY);
  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ idToken: idToken }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) return null;
  var data = JSON.parse(res.getContentText() || '{}');
  var email = data && data.users && data.users[0] && data.users[0].email;
  return typeof email === 'string' ? email.trim().toLowerCase() : null;
}

function authenticateAdminOrCeoFromCredentials(input) {
  var users = fetchFirestoreUsers();
  if (!users.length) return null;

  if (typeof input.firebaseIdToken === 'string' && input.firebaseIdToken.trim()) {
    var email = verifyFirebaseIdTokenEmail(input.firebaseIdToken.trim());
    if (!email) return null;
    for (var i = 0; i < users.length; i++) {
      var u = users[i];
      if (u.email.trim().toLowerCase() === email && (u.role === 'admin' || u.role === 'ceo')) {
        return { userId: u.id, role: u.role };
      }
    }
    return null;
  }

  var uid = typeof input.userId === 'number'
    ? String(input.userId)
    : (typeof input.userId === 'string' ? input.userId.trim() : '');
  var pwd = typeof input.password === 'string' ? input.password : '';
  if (!uid || !pwd) return null;

  for (var j = 0; j < users.length; j++) {
    var user = users[j];
    if (user.id === uid && (user.role === 'admin' || user.role === 'ceo')) {
      if (user.password && safeTimingEqual(user.password, pwd)) {
        return { userId: user.id, role: user.role };
      }
    }
  }
  return null;
}

function verifyAdminOrCeoRequest(body) {
  if (body && typeof body.sessionToken === 'string' && body.sessionToken.trim()) {
    var verified = verifySessionToken(body.sessionToken.trim());
    if (verified && (verified.role === 'admin' || verified.role === 'ceo')) {
      return verified;
    }
  }
  return authenticateAdminOrCeoFromCredentials({
    userId: body ? body.authUserId : undefined,
    password: body ? body.authPassword : undefined,
    firebaseIdToken: body ? body.firebaseIdToken : undefined
  });
}

function handleSession(body) {
  var authUser = authenticateAdminOrCeoFromCredentials({
    userId: body.userId,
    password: body.password,
    firebaseIdToken: body.firebaseIdToken
  });
  if (!authUser) {
    return { ok: false, error: 'Не удалось подтвердить права администратора.' };
  }
  return { ok: true, token: signSessionToken(authUser) };
}

function handleStatus() {
  var token = getBotToken();
  if (!token) {
    return { configured: false, source: 'none' };
  }

  var masked = maskBotToken(token);
  var cache = CacheService.getScriptCache();
  var cacheKey = 'tg_bot_info_' + masked;
  var cached = cache.get(cacheKey);
  if (cached) {
    try {
      var parsed = JSON.parse(cached);
      return {
        configured: true,
        source: 'apps_script',
        maskedToken: masked,
        bot: parsed
      };
    } catch (err) {}
  }

  try {
    var res = UrlFetchApp.fetch(TELEGRAM_API_BASE + '/bot' + token + '/getMe', { muteHttpExceptions: true });
    var data = JSON.parse(res.getContentText() || '{}');
    if (res.getResponseCode() !== 200 || !data.ok) {
      return {
        configured: true,
        source: 'apps_script',
        maskedToken: masked,
        botError: sanitizeTelegramError(data.description || 'Не удалось проверить токен бота', token)
      };
    }
    var botInfo = {
      username: data.result && data.result.username,
      firstName: data.result && data.result.first_name
    };
    cache.put(cacheKey, JSON.stringify(botInfo), 60);
    return {
      configured: true,
      source: 'apps_script',
      maskedToken: masked,
      bot: botInfo
    };
  } catch (err) {
    return {
      configured: true,
      source: 'apps_script',
      maskedToken: masked,
      botError: sanitizeTelegramError(err && err.message ? err.message : 'Ошибка соединения с Telegram API', token)
    };
  }
}

function handleSetToken(body) {
  var authUser = verifyAdminOrCeoRequest(body);
  if (!authUser) {
    return {
      ok: false,
      requiresAuth: true,
      error: 'Требуется подтверждение пароля администратора или СЕО.'
    };
  }

  var rawToken = typeof body.token === 'string' ? body.token.trim() : '';
  if (!BOT_TOKEN_REGEX.test(rawToken)) {
    return {
      ok: false,
      error: 'Некорректный формат токена. Укажите токен от @BotFather вида 123456789:ABCdef...'
    };
  }

  try {
    var res = UrlFetchApp.fetch(TELEGRAM_API_BASE + '/bot' + rawToken + '/getMe', { muteHttpExceptions: true });
    var data = JSON.parse(res.getContentText() || '{}');
    if (res.getResponseCode() !== 200 || !data.ok) {
      return {
        ok: false,
        error: sanitizeTelegramError(
          data.description || 'Telegram не принял этот токен. Проверьте правильность токена.',
          rawToken
        )
      };
    }

    PropertiesService.getScriptProperties().setProperty('TELEGRAM_BOT_TOKEN', rawToken);
    var masked = maskBotToken(rawToken);
    var botInfo = {
      username: data.result && data.result.username,
      firstName: data.result && data.result.first_name
    };
    CacheService.getScriptCache().put('tg_bot_info_' + masked, JSON.stringify(botInfo), 60);

    return {
      ok: true,
      configured: true,
      source: 'apps_script',
      maskedToken: masked,
      bot: botInfo,
      sessionToken: signSessionToken(authUser)
    };
  } catch (err) {
    return {
      ok: false,
      error: sanitizeTelegramError(err && err.message ? err.message : 'Ошибка соединения с Telegram API', rawToken)
    };
  }
}

function handleResetToken(body) {
  var authUser = verifyAdminOrCeoRequest(body);
  if (!authUser) {
    return {
      ok: false,
      requiresAuth: true,
      error: 'Требуется подтверждение пароля администратора или СЕО.'
    };
  }

  var prevToken = getBotToken();
  if (prevToken) {
    CacheService.getScriptCache().remove('tg_bot_info_' + maskBotToken(prevToken));
  }
  PropertiesService.getScriptProperties().deleteProperty('TELEGRAM_BOT_TOKEN');

  return {
    ok: true,
    configured: false,
    source: 'none',
    sessionToken: signSessionToken(authUser)
  };
}

function handleUpdates() {
  var token = getBotToken();
  if (!token) {
    return { ok: false, error: 'Токен Telegram-бота не настроен.' };
  }

  try {
    var url = TELEGRAM_API_BASE + '/bot' + token + '/getUpdates?limit=40&allowed_updates=' +
      encodeURIComponent(JSON.stringify(['message']));
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    var data = JSON.parse(res.getContentText() || '{}');
    if (res.getResponseCode() !== 200 || !data.ok) {
      return {
        ok: false,
        error: sanitizeTelegramError(data.description || 'Не удалось получить сообщения бота', token)
      };
    }

    var chatMap = {};
    var updates = Array.isArray(data.result) ? data.result : [];
    for (var i = 0; i < updates.length; i++) {
      var msg = updates[i] && updates[i].message;
      var chat = msg && msg.chat;
      if (!chat || chat.id === undefined || chat.id === null) continue;
      var chatId = String(chat.id);
      chatMap[chatId] = {
        chatId: chatId,
        type: chat.type || 'private',
        title: chat.title || '',
        firstName: chat.first_name || (msg.from && msg.from.first_name) || '',
        lastName: chat.last_name || (msg.from && msg.from.last_name) || '',
        username: chat.username || (msg.from && msg.from.username) || '',
        lastText: typeof msg.text === 'string' ? msg.text.slice(0, 80) : '',
        date: msg.date ? msg.date * 1000 : Date.now()
      };
    }

    var chats = Object.keys(chatMap).map(function (k) { return chatMap[k]; });
    chats.sort(function (a, b) { return b.date - a.date; });
    return { ok: true, chats: chats };
  } catch (err) {
    return {
      ok: false,
      error: sanitizeTelegramError(err && err.message ? err.message : 'Ошибка обращения к Telegram API', token)
    };
  }
}

function isValidChatId(value) {
  var raw = typeof value === 'number' ? String(value) : (typeof value === 'string' ? value.trim() : '');
  if (!raw) return null;
  if (CHAT_ID_REGEX.test(raw) || CHANNEL_USERNAME_REGEX.test(raw)) return raw;
  return null;
}

function handleSend(body) {
  var token = getBotToken();
  if (!token) {
    return { ok: false, error: 'Токен Telegram-бота не настроен.' };
  }

  var chatId = isValidChatId(body.chatId);
  if (!chatId) {
    return { ok: false, error: 'Некорректный Telegram ID получателя.' };
  }

  var rawText = typeof body.text === 'string' ? body.text.trim() : '';
  if (!rawText || rawText.length > 4096) {
    return { ok: false, error: 'Текст сообщения должен быть от 1 до 4096 символов.' };
  }

  var parseMode = body.parseMode === 'MarkdownV2' ? 'MarkdownV2' : 'HTML';

  try {
    var res = UrlFetchApp.fetch(TELEGRAM_API_BASE + '/bot' + token + '/sendMessage', {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({
        chat_id: chatId,
        text: rawText,
        parse_mode: parseMode,
        disable_web_page_preview: true
      }),
      muteHttpExceptions: true
    });
    var data = JSON.parse(res.getContentText() || '{}');
    if (res.getResponseCode() !== 200 || !data.ok) {
      return {
        ok: false,
        error: sanitizeTelegramError(data.description || 'Telegram отклонил отправку сообщения', token)
      };
    }

    return { ok: true, messageId: data.result && data.result.message_id };
  } catch (err) {
    return {
      ok: false,
      error: sanitizeTelegramError(err && err.message ? err.message : 'Ошибка соединения с Telegram API', token)
    };
  }
}
