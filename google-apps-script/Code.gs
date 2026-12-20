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
 *    и вставьте его в Админ-панель -> Telegram (или в переменную VITE_API_BASE_URL на GitHub).
 * 6. После обновления скрипта включите ежедневную фоновую рассылку прямо в Админ-панели
 *    (блок «Ежедневная фоновая рассылка») — скрипт сам создаст Time-driven Trigger в Google.
 */

var FIREBASE_PROJECT_ID = 'res-vacation-app';
var FIREBASE_WEB_API_KEY = 'AIzaSyD3aWXzJFhk3rv-QcQPU0k61_I-EFGC4r8';
var APP_ID = 'RES-vacation-app';
var SESSION_TTL_MS = 12 * 60 * 60 * 1000;
var TELEGRAM_API_BASE = 'https://api.telegram.org';
var BOT_TOKEN_REGEX = /^\d{5,15}:[A-Za-z0-9_-]{20,80}$/;
var CHAT_ID_REGEX = /^-?\d{4,20}$/;
var CHANNEL_USERNAME_REGEX = /^@[a-zA-Z0-9_]{5,32}$/;
var DEFAULT_TIMEZONE = 'Europe/Moscow';
var TRIGGER_HANDLER_NAME = 'runDailyTelegramReminders';

var STANDARD_HOLIDAY_DATES = [
  '01-01', '02-01', '03-01', '04-01', '05-01', '06-01', '07-01', '08-01',
  '23-02', '08-03', '01-05', '09-05', '12-06', '04-11'
];

var DEFAULT_TG_CONFIG = {
  enabled: false,
  reminderDaysBefore: [7, 1],
  notifyEmployee: true,
  notifyManager: true,
  notifyReplacement: true,
  hrChatId: '',
  notifyTeamGroup: false,
  teamGroupChatId: '',
  teamGroupDaysBefore: [7],
  notifyOnSubmit: true,
  notifyOnDecision: true,
  scheduleHour: 9,
  scheduleTimezone: DEFAULT_TIMEZONE,
  employeeTemplate:
    '🌴 <b>Напоминание о предстоящем отпуске</b>\n\nЗдравствуйте, {{name}}!\nВаш отпуск начинается <b>{{daysLeftText}}</b>: с <b>{{startDate}}</b> по <b>{{endDate}}</b> ({{days}} дн.).\nЗаместитель: {{replacement}}\n\nНе забудьте передать задачи и скачать заявление в системе.',
  managerTemplate:
    '📅 <b>Скоро отпуск в отделе «{{department}}»</b>\n\nСотрудник <b>{{name}}</b> уходит в отпуск <b>{{daysLeftText}}</b>: с <b>{{startDate}}</b> по <b>{{endDate}}</b> ({{days}} дн.).\nЗаместитель: {{replacement}}',
  replacementTemplate:
    '🤝 <b>Напоминание о замещении</b>\n\nКоллега <b>{{name}}</b> ({{department}}) уходит в отпуск <b>{{daysLeftText}}</b>: с <b>{{startDate}}</b> по <b>{{endDate}}</b> ({{days}} дн.).\nВы назначены заместителем на этот период.',
  teamGroupTemplate:
    '📢 <b>Предстоящий отпуск в команде</b>\n\nНапоминаем: <b>{{daysLeftText}}</b> у сотрудника <b>{{name}}</b> ({{department}}) запланирован отпуск — с <b>{{startDate}}</b> по <b>{{endDate}}</b> ({{days}} дн.).\nЗаместитель: {{replacement}}.\n\nУчтите это в работе!'
};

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
  if (action === 'setupTrigger') return jsonResponse(handleSetupTrigger(body));
  if (action === 'removeTrigger') return jsonResponse(handleRemoveTrigger(body));
  if (action === 'runDailyNow') return jsonResponse(handleRunDailyNow(body));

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
  var triggerStatus = getTriggerStatus();
  if (!token) {
    return { configured: false, source: 'none', trigger: triggerStatus };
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
        bot: parsed,
        trigger: triggerStatus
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
        botError: sanitizeTelegramError(data.description || 'Не удалось проверить токен бота', token),
        trigger: triggerStatus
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
      bot: botInfo,
      trigger: triggerStatus
    };
  } catch (err) {
    return {
      configured: true,
      source: 'apps_script',
      maskedToken: masked,
      botError: sanitizeTelegramError(err && err.message ? err.message : 'Ошибка соединения с Telegram API', token),
      trigger: triggerStatus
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

function sendTelegramDirect(chatId, text, parseMode, token) {
  var activeToken = token || getBotToken();
  if (!activeToken) {
    return { ok: false, error: 'Токен Telegram-бота не настроен.' };
  }
  try {
    var res = UrlFetchApp.fetch(TELEGRAM_API_BASE + '/bot' + activeToken + '/sendMessage', {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({
        chat_id: chatId,
        text: text,
        parse_mode: parseMode === 'MarkdownV2' ? 'MarkdownV2' : 'HTML',
        disable_web_page_preview: true
      }),
      muteHttpExceptions: true
    });
    var data = JSON.parse(res.getContentText() || '{}');
    if (res.getResponseCode() !== 200 || !data.ok) {
      return {
        ok: false,
        error: sanitizeTelegramError(data.description || 'Telegram отклонил отправку сообщения', activeToken)
      };
    }
    return { ok: true, messageId: data.result && data.result.message_id };
  } catch (err) {
    return {
      ok: false,
      error: sanitizeTelegramError(err && err.message ? err.message : 'Ошибка соединения с Telegram API', activeToken)
    };
  }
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
  return sendTelegramDirect(chatId, rawText, parseMode, token);
}

/* ===========================
 *  Ежедневная фоновая рассылка (Time-driven Trigger)
 * =========================== */

function getFirestoreBaseUrl() {
  return 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(FIREBASE_PROJECT_ID) +
    '/databases/(default)/documents/artifacts/' + encodeURIComponent(APP_ID) + '/public/data';
}

function decodeFirestoreValue(val) {
  if (!val || typeof val !== 'object') return undefined;
  if (val.stringValue !== undefined) return val.stringValue;
  if (val.integerValue !== undefined) return Number(val.integerValue);
  if (val.doubleValue !== undefined) return Number(val.doubleValue);
  if (val.booleanValue !== undefined) return Boolean(val.booleanValue);
  if (val.nullValue !== undefined) return null;
  if (val.timestampValue !== undefined) return val.timestampValue;
  if (val.arrayValue !== undefined) {
    var arr = val.arrayValue.values || [];
    return arr.map(decodeFirestoreValue);
  }
  if (val.mapValue !== undefined) {
    return decodeFirestoreFields(val.mapValue.fields || {});
  }
  return undefined;
}

function decodeFirestoreFields(fields) {
  var out = {};
  if (!fields) return out;
  var keys = Object.keys(fields);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    out[k] = decodeFirestoreValue(fields[k]);
  }
  return out;
}

function encodeFirestoreNumberMap(mapObj) {
  var fields = {};
  var keys = Object.keys(mapObj || {});
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    var num = Math.round(Number(mapObj[k]) || Date.now());
    fields[String(k)] = { integerValue: String(num) };
  }
  return { mapValue: { fields: fields } };
}

function fetchFirestoreDoc(relativePath) {
  var url = getFirestoreBaseUrl() + '/' + relativePath;
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return null;
  var data = JSON.parse(res.getContentText() || '{}');
  if (!data || !data.fields) return null;
  return decodeFirestoreFields(data.fields);
}

function fetchFirestoreCollection(collectionName) {
  var baseUrl = getFirestoreBaseUrl() + '/' + collectionName + '?pageSize=300';
  var result = [];
  var pageToken = '';
  for (var page = 0; page < 20; page++) {
    var url = pageToken ? (baseUrl + '&pageToken=' + encodeURIComponent(pageToken)) : baseUrl;
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) break;
    var data = JSON.parse(res.getContentText() || '{}');
    var docs = Array.isArray(data.documents) ? data.documents : [];
    for (var i = 0; i < docs.length; i++) {
      var docObj = docs[i];
      if (!docObj || !docObj.fields) continue;
      var decoded = decodeFirestoreFields(docObj.fields);
      decoded._docName = docObj.name;
      result.push(decoded);
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return result;
}

function patchFirestoreVacationMaps(docName, personalMap, teamMap) {
  var fields = {};
  var masks = [];
  if (personalMap) {
    fields.telegramNotified = encodeFirestoreNumberMap(personalMap);
    masks.push('updateMask.fieldPaths=telegramNotified');
  }
  if (teamMap) {
    fields.telegramTeamNotified = encodeFirestoreNumberMap(teamMap);
    masks.push('updateMask.fieldPaths=telegramTeamNotified');
  }
  if (masks.length === 0) return true;

  var url = 'https://firestore.googleapis.com/v1/' + docName + '?' + masks.join('&');
  var res = UrlFetchApp.fetch(url, {
    method: 'patch',
    contentType: 'application/json',
    payload: JSON.stringify({ fields: fields }),
    muteHttpExceptions: true
  });
  return res.getResponseCode() >= 200 && res.getResponseCode() < 300;
}

function escapeHtmlGas(val) {
  if (val === undefined || val === null) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatShortNameGas(fullName) {
  if (!fullName) return '';
  var parts = String(fullName).trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  return parts[0] + ' ' + parts[1];
}

function formatDaysLeftTextGas(diffDays) {
  if (diffDays <= 0) return 'сегодня';
  if (diffDays === 1) return 'завтра';
  return 'через ' + diffDays + ' дн.';
}

function formatRuDateGas(dateStr) {
  var parts = String(dateStr || '').split('-');
  if (parts.length < 3) return String(dateStr || '');
  return parts[2].slice(0, 2) + '.' + parts[1] + '.' + parts[0];
}

function renderTemplateGas(template, vars) {
  var out = String(template || '');
  var keys = Object.keys(vars || {});
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    var safeVal = escapeHtmlGas(vars[k]);
    out = out.replace(new RegExp('\\{\\{\\s*' + k + '\\s*\\}\\}', 'g'), safeVal);
  }
  return out;
}

function isHolidayGas(utcDate, holidaysConfig) {
  var year = String(utcDate.getUTCFullYear());
  var dd = ('0' + utcDate.getUTCDate()).slice(-2);
  var mm = ('0' + (utcDate.getUTCMonth() + 1)).slice(-2);
  var key = dd + '-' + mm;
  var list = (holidaysConfig && Array.isArray(holidaysConfig[year])) ? holidaysConfig[year] : STANDARD_HOLIDAY_DATES;
  return list.indexOf(key) !== -1;
}

function countBillableDaysGas(startStr, endStr, holidaysConfig) {
  var sp = String(startStr || '').split('-').map(Number);
  var ep = String(endStr || '').split('-').map(Number);
  if (sp.length < 3 || ep.length < 3) return 0;
  var cur = new Date(Date.UTC(sp[0], sp[1] - 1, sp[2]));
  var endMs = Date.UTC(ep[0], ep[1] - 1, ep[2]);
  var count = 0;
  var guard = 0;
  while (cur.getTime() <= endMs && guard < 400) {
    if (!isHolidayGas(cur, holidaysConfig)) count++;
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard++;
  }
  return count;
}

function getApproverForUserGas(user, users) {
  if (!user || !users) return null;
  if (user.role === 'admin' || user.role === 'ceo') return null;
  var i;
  if (user.role === 'manager') {
    for (i = 0; i < users.length; i++) if (users[i].role === 'ceo') return users[i];
    for (i = 0; i < users.length; i++) if (users[i].role === 'admin') return users[i];
    return null;
  }
  for (i = 0; i < users.length; i++) {
    if (users[i].department === user.department && users[i].role === 'manager') return users[i];
  }
  for (i = 0; i < users.length; i++) if (users[i].role === 'ceo') return users[i];
  for (i = 0; i < users.length; i++) if (users[i].role === 'admin') return users[i];
  return null;
}

function normalizeThresholds(rawList, fallback) {
  var source = Array.isArray(rawList) ? rawList : fallback;
  var seen = {};
  var out = [];
  for (var i = 0; i < source.length; i++) {
    var n = Number(source[i]);
    if (!isNaN(n) && n >= 0 && !seen[n]) {
      seen[n] = true;
      out.push(n);
    }
  }
  out.sort(function (a, b) { return a - b; });
  return out;
}

function validateTimezone(tz) {
  var s = typeof tz === 'string' ? tz.trim() : '';
  if (!s || !/^[A-Za-z0-9_+\-\/]{2,64}$/.test(s)) return DEFAULT_TIMEZONE;
  return s;
}

function getTriggerStatus() {
  var props = PropertiesService.getScriptProperties();
  var savedHourRaw = props.getProperty('SCHEDULE_HOUR');
  var savedHour = savedHourRaw !== null && savedHourRaw !== '' ? Number(savedHourRaw) : null;
  var savedTz = props.getProperty('SCHEDULE_TIMEZONE') || DEFAULT_TIMEZONE;
  var lastRunAt = props.getProperty('LAST_DAILY_RUN_AT') || null;
  var lastRunSummary = props.getProperty('LAST_DAILY_RUN_SUMMARY') || null;

  try {
    var triggers = ScriptApp.getProjectTriggers();
    var installed = false;
    for (var i = 0; i < triggers.length; i++) {
      if (triggers[i].getHandlerFunction() === TRIGGER_HANDLER_NAME) {
        installed = true;
        break;
      }
    }
    return {
      supported: true,
      installed: installed,
      hour: savedHour !== null && !isNaN(savedHour) ? savedHour : 9,
      timezone: savedTz,
      lastRunAt: lastRunAt,
      lastRunSummary: lastRunSummary
    };
  } catch (err) {
    return {
      supported: true,
      installed: false,
      hour: savedHour !== null && !isNaN(savedHour) ? savedHour : 9,
      timezone: savedTz,
      lastRunAt: lastRunAt,
      lastRunSummary: lastRunSummary,
      error: String(err && err.message ? err.message : 'Нет доступа к триггерам')
    };
  }
}

function saveLastRunMeta(summaryText) {
  var props = PropertiesService.getScriptProperties();
  props.setProperty('LAST_DAILY_RUN_AT', new Date().toISOString());
  props.setProperty('LAST_DAILY_RUN_SUMMARY', String(summaryText || ''));
}

function runDailyTelegramReminders() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return { ok: false, error: 'Рассылка уже выполняется, попробуйте через минуту.' };
  }

  try {
    var token = getBotToken();
    if (!token) {
      var noTokMsg = 'Пропущено: токен бота не задан';
      saveLastRunMeta(noTokMsg);
      return { ok: false, sentMessages: 0, processedVacations: 0, errors: [noTokMsg] };
    }

    var savedSettings = fetchFirestoreDoc('settings/telegram') || {};
    var settings = {};
    var defKeys = Object.keys(DEFAULT_TG_CONFIG);
    for (var k = 0; k < defKeys.length; k++) {
      var key = defKeys[k];
      settings[key] = savedSettings[key] !== undefined ? savedSettings[key] : DEFAULT_TG_CONFIG[key];
    }

    if (!settings.enabled) {
      var disabledMsg = 'Пропущено: автоотправка выключена в настройках';
      saveLastRunMeta(disabledMsg);
      return { ok: true, skipped: true, sentMessages: 0, processedVacations: 0, errors: [], summary: disabledMsg };
    }

    var holidaysConfig = fetchFirestoreDoc('settings/holidays') || {};
    var users = fetchFirestoreCollection('users');
    var vacations = fetchFirestoreCollection('vacations');

    var props = PropertiesService.getScriptProperties();
    var tz = validateTimezone(settings.scheduleTimezone || props.getProperty('SCHEDULE_TIMEZONE') || DEFAULT_TIMEZONE);
    var todayParts = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd').split('-').map(Number);
    var todayMs = Date.UTC(todayParts[0], todayParts[1] - 1, todayParts[2]);

    var personalThresholds = normalizeThresholds(settings.reminderDaysBefore, [7, 1]);
    var teamThresholds = settings.notifyTeamGroup
      ? normalizeThresholds(settings.teamGroupDaysBefore, [7])
      : [];
    var personalMax = personalThresholds.length ? personalThresholds[personalThresholds.length - 1] : -1;
    var teamMax = teamThresholds.length ? teamThresholds[teamThresholds.length - 1] : -1;
    var overallMax = Math.max(personalMax, teamMax);

    if (overallMax < 0) {
      var noThrMsg = 'Пропущено: не выбраны пороги дней для уведомлений';
      saveLastRunMeta(noThrMsg);
      return { ok: true, sentMessages: 0, processedVacations: 0, errors: [], summary: noThrMsg };
    }

    var sentMessages = 0;
    var processedVacations = 0;
    var errors = [];
    var nowMs = Date.now();
    var teamGroupCid = isValidChatId(settings.teamGroupChatId);
    var hrCid = isValidChatId(settings.hrChatId);

    for (var i = 0; i < vacations.length; i++) {
      var v = vacations[i];
      if (!v || v.status !== 'approved' || !v.startDate || !v._docName) continue;

      var emp = null;
      for (var u = 0; u < users.length; u++) {
        if (String(users[u].id) === String(v.userId)) {
          emp = users[u];
          break;
        }
      }
      if (!emp || emp.role === 'admin') continue;

      var sp = String(v.startDate).split('-').map(Number);
      if (sp.length < 3 || isNaN(sp[0]) || isNaN(sp[1]) || isNaN(sp[2])) continue;
      var startMs = Date.UTC(sp[0], sp[1] - 1, sp[2]);
      var diffDays = Math.round((startMs - todayMs) / 86400000);
      if (diffDays < 0 || diffDays > overallMax) continue;

      var personalEligible = [];
      for (var p = 0; p < personalThresholds.length; p++) {
        if (diffDays <= personalThresholds[p]) personalEligible.push(personalThresholds[p]);
      }
      var personalSentMap = (v.telegramNotified && typeof v.telegramNotified === 'object') ? v.telegramNotified : {};
      var personalMilestone = personalEligible.length ? personalEligible[0] : null;
      var personalNeedSend = personalMilestone !== null && !personalSentMap[String(personalMilestone)];

      var teamEligible = [];
      for (var t = 0; t < teamThresholds.length; t++) {
        if (diffDays <= teamThresholds[t]) teamEligible.push(teamThresholds[t]);
      }
      var teamSentMap = (v.telegramTeamNotified && typeof v.telegramTeamNotified === 'object') ? v.telegramTeamNotified : {};
      var teamMilestone = teamEligible.length ? teamEligible[0] : null;
      var teamNeedSend = Boolean(settings.notifyTeamGroup && teamGroupCid && teamMilestone !== null && !teamSentMap[String(teamMilestone)]);

      if (!personalNeedSend && !teamNeedSend) continue;

      var replacement = null;
      if (v.replacementId !== undefined && v.replacementId !== null && v.replacementId !== '') {
        for (var rIdx = 0; rIdx < users.length; rIdx++) {
          if (String(users[rIdx].id) === String(v.replacementId)) {
            replacement = users[rIdx];
            break;
          }
        }
      }
      var manager = getApproverForUserGas(emp, users);
      var days = countBillableDaysGas(v.startDate, v.endDate, holidaysConfig);
      var startStr = formatRuDateGas(v.startDate);
      var endStr = formatRuDateGas(v.endDate);
      var daysLeftText = formatDaysLeftTextGas(diffDays);
      var empShort = formatShortNameGas(emp.name);
      var replacementName = replacement ? formatShortNameGas(replacement.name) : 'не назначен';

      var vars = {
        name: empShort,
        department: emp.department || '',
        startDate: startStr,
        endDate: endStr,
        days: days,
        daysLeft: diffDays,
        daysLeftText: daysLeftText,
        replacement: replacementName
      };

      var seenChatIds = {};
      var personalSuccess = false;
      var teamSuccess = false;

      // Team group notification first (if teamGroupChatId === hrChatId, team template takes priority)
      if (teamNeedSend) {
        seenChatIds[teamGroupCid] = true;
        var teamText = renderTemplateGas(settings.teamGroupTemplate || DEFAULT_TG_CONFIG.teamGroupTemplate, vars);
        var teamRes = sendTelegramDirect(teamGroupCid, teamText, 'HTML', token);
        if (teamRes.ok) {
          sentMessages++;
          teamSuccess = true;
        } else {
          errors.push('Группа команды: ' + (teamRes.error || 'ошибка отправки'));
        }
      }

      if (personalNeedSend) {
        if (settings.notifyEmployee) {
          var empCid = isValidChatId(emp.telegramId);
          if (empCid && !seenChatIds[empCid]) {
            seenChatIds[empCid] = true;
            var empRes = sendTelegramDirect(empCid, renderTemplateGas(settings.employeeTemplate || DEFAULT_TG_CONFIG.employeeTemplate, vars), 'HTML', token);
            if (empRes.ok) {
              sentMessages++;
              personalSuccess = true;
            } else {
              errors.push(empShort + ' (Сотрудник): ' + (empRes.error || 'ошибка отправки'));
            }
          }
        }

        if (settings.notifyManager && manager && String(manager.id) !== String(emp.id)) {
          var mgrCid = isValidChatId(manager.telegramId);
          if (mgrCid && !seenChatIds[mgrCid]) {
            seenChatIds[mgrCid] = true;
            var mgrRes = sendTelegramDirect(mgrCid, renderTemplateGas(settings.managerTemplate || DEFAULT_TG_CONFIG.managerTemplate, vars), 'HTML', token);
            if (mgrRes.ok) {
              sentMessages++;
              personalSuccess = true;
            } else {
              errors.push(formatShortNameGas(manager.name) + ' (Руководитель): ' + (mgrRes.error || 'ошибка отправки'));
            }
          }
        }

        if (settings.notifyReplacement && replacement && String(replacement.id) !== String(emp.id)) {
          var repCid = isValidChatId(replacement.telegramId);
          if (repCid && !seenChatIds[repCid]) {
            seenChatIds[repCid] = true;
            var repRes = sendTelegramDirect(repCid, renderTemplateGas(settings.replacementTemplate || DEFAULT_TG_CONFIG.replacementTemplate, vars), 'HTML', token);
            if (repRes.ok) {
              sentMessages++;
              personalSuccess = true;
            } else {
              errors.push(replacementName + ' (Заместитель): ' + (repRes.error || 'ошибка отправки'));
            }
          }
        }

        if (hrCid && !seenChatIds[hrCid]) {
          seenChatIds[hrCid] = true;
          var hrText =
            '📋 <b>График отпусков (' + escapeHtmlGas(emp.department || 'Компания') + ')</b>\n\n' +
            'Начинается <b>' + escapeHtmlGas(daysLeftText) + '</b> — отпуск сотрудника <b>' + escapeHtmlGas(empShort) +
            '</b>: ' + escapeHtmlGas(startStr) + ' — ' + escapeHtmlGas(endStr) + ' (' + days + ' дн.).\n' +
            'Заместитель: ' + escapeHtmlGas(replacementName);
          var hrRes = sendTelegramDirect(hrCid, hrText, 'HTML', token);
          if (hrRes.ok) {
            sentMessages++;
            personalSuccess = true;
          } else {
            errors.push('HR-чат: ' + (hrRes.error || 'ошибка отправки'));
          }
        }
      }

      if (personalSuccess || teamSuccess) {
        processedVacations++;
        var nextPersonal = null;
        var nextTeam = null;
        if (personalSuccess) {
          nextPersonal = {};
          Object.keys(personalSentMap).forEach(function (mKey) { nextPersonal[mKey] = personalSentMap[mKey]; });
          for (var pm = 0; pm < personalEligible.length; pm++) {
            nextPersonal[String(personalEligible[pm])] = nowMs;
          }
        }
        if (teamSuccess) {
          nextTeam = {};
          Object.keys(teamSentMap).forEach(function (tKey) { nextTeam[tKey] = teamSentMap[tKey]; });
          for (var tm = 0; tm < teamEligible.length; tm++) {
            nextTeam[String(teamEligible[tm])] = nowMs;
          }
        }
        var patched = patchFirestoreVacationMaps(v._docName, nextPersonal, nextTeam);
        if (!patched) {
          errors.push('Не удалось сохранить отметку отправки для ' + empShort);
        }
      }
    }

    var summary = 'Отправлено: ' + sentMessages + ' (отпусков: ' + processedVacations + ')' +
      (errors.length ? ', ошибок: ' + errors.length : '');
    saveLastRunMeta(summary);
    return {
      ok: true,
      sentMessages: sentMessages,
      processedVacations: processedVacations,
      errors: errors,
      summary: summary
    };
  } catch (err) {
    var errMsg = sanitizeTelegramError(err && err.message ? err.message : 'Внутренняя ошибка рассылки', getBotToken());
    saveLastRunMeta('Ошибка: ' + errMsg);
    return { ok: false, sentMessages: 0, processedVacations: 0, errors: [errMsg], error: errMsg };
  } finally {
    lock.releaseLock();
  }
}

function handleSetupTrigger(body) {
  var authUser = verifyAdminOrCeoRequest(body);
  if (!authUser) {
    return {
      ok: false,
      requiresAuth: true,
      error: 'Требуется подтверждение пароля администратора или СЕО.'
    };
  }

  var hour = Math.max(0, Math.min(23, Math.floor(Number(body.hour !== undefined ? body.hour : 9))));
  if (isNaN(hour)) hour = 9;
  var timezone = validateTimezone(body.timezone);

  try {
    var existing = ScriptApp.getProjectTriggers();
    for (var i = 0; i < existing.length; i++) {
      if (existing[i].getHandlerFunction() === TRIGGER_HANDLER_NAME) {
        ScriptApp.deleteTrigger(existing[i]);
      }
    }

    ScriptApp.newTrigger(TRIGGER_HANDLER_NAME)
      .timeBased()
      .everyDays(1)
      .atHour(hour)
      .inTimezone(timezone)
      .create();

    var props = PropertiesService.getScriptProperties();
    props.setProperty('SCHEDULE_HOUR', String(hour));
    props.setProperty('SCHEDULE_TIMEZONE', timezone);

    return {
      ok: true,
      trigger: getTriggerStatus(),
      sessionToken: signSessionToken(authUser)
    };
  } catch (err) {
    return {
      ok: false,
      error: 'Не удалось создать триггер Google: ' + String(err && err.message ? err.message : err)
    };
  }
}

function handleRemoveTrigger(body) {
  var authUser = verifyAdminOrCeoRequest(body);
  if (!authUser) {
    return {
      ok: false,
      requiresAuth: true,
      error: 'Требуется подтверждение пароля администратора или СЕО.'
    };
  }

  try {
    var existing = ScriptApp.getProjectTriggers();
    for (var i = 0; i < existing.length; i++) {
      if (existing[i].getHandlerFunction() === TRIGGER_HANDLER_NAME) {
        ScriptApp.deleteTrigger(existing[i]);
      }
    }
    return {
      ok: true,
      trigger: getTriggerStatus(),
      sessionToken: signSessionToken(authUser)
    };
  } catch (err) {
    return {
      ok: false,
      error: 'Не удалось удалить триггер Google: ' + String(err && err.message ? err.message : err)
    };
  }
}

function handleRunDailyNow(body) {
  var authUser = verifyAdminOrCeoRequest(body);
  if (!authUser) {
    return {
      ok: false,
      requiresAuth: true,
      error: 'Требуется подтверждение пароля администратора или СЕО.'
    };
  }

  var result = runDailyTelegramReminders();
  result.trigger = getTriggerStatus();
  result.sessionToken = signSessionToken(authUser);
  return result;
}

