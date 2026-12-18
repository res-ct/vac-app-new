import { countBillableDays, formatShortName, getApproverForUser, parseDateLocalObj } from './utils';

export interface TelegramSettings {
  enabled: boolean;
  reminderDaysBefore: number[];
  notifyEmployee: boolean;
  notifyManager: boolean;
  notifyReplacement: boolean;
  hrChatId: string;
  notifyOnSubmit: boolean;
  notifyOnDecision: boolean;
  employeeTemplate: string;
  managerTemplate: string;
  replacementTemplate: string;
  appsScriptUrl?: string;
}

export const DEFAULT_TELEGRAM_SETTINGS: TelegramSettings = {
  enabled: false,
  reminderDaysBefore: [7, 1],
  notifyEmployee: true,
  notifyManager: true,
  notifyReplacement: true,
  hrChatId: '',
  notifyOnSubmit: true,
  notifyOnDecision: true,
  appsScriptUrl: '',
  employeeTemplate:
    '🌴 <b>Напоминание о предстоящем отпуске</b>\n\nЗдравствуйте, {{name}}!\nВаш отпуск начинается <b>{{daysLeftText}}</b>: с <b>{{startDate}}</b> по <b>{{endDate}}</b> ({{days}} дн.).\nЗаместитель: {{replacement}}\n\nНе забудьте передать задачи и скачать заявление в системе.',
  managerTemplate:
    '📅 <b>Скоро отпуск в отделе «{{department}}»</b>\n\nСотрудник <b>{{name}}</b> уходит в отпуск <b>{{daysLeftText}}</b>: с <b>{{startDate}}</b> по <b>{{endDate}}</b> ({{days}} дн.).\nЗаместитель: {{replacement}}',
  replacementTemplate:
    '🤝 <b>Напоминание о замещении</b>\n\nКоллега <b>{{name}}</b> ({{department}}) уходит в отпуск <b>{{daysLeftText}}</b>: с <b>{{startDate}}</b> по <b>{{endDate}}</b> ({{days}} дн.).\nВы назначены заместителем на этот период.'
};

export interface TelegramBotStatus {
  configured: boolean;
  source?: 'panel' | 'env' | 'apps_script' | 'none';
  maskedToken?: string;
  bot?: { username?: string; firstName?: string };
  botError?: string;
  backendUnavailable?: boolean;
}

export interface TelegramChatCandidate {
  chatId: string;
  type: string;
  title: string;
  firstName: string;
  lastName: string;
  username: string;
  lastText: string;
  date: number;
}

export const isValidTelegramId = (value?: string | number | null): boolean => {
  if (value === undefined || value === null) return false;
  const s = String(value).trim();
  if (!s) return false;
  return /^-?\d{4,20}$/.test(s) || /^@[a-zA-Z0-9_]{5,32}$/.test(s);
};

export const escapeTelegramHtml = (value: string | number | null | undefined): string => {
  if (value === undefined || value === null) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
};

export const formatDaysLeftText = (diffDays: number): string => {
  if (diffDays <= 0) return 'сегодня';
  if (diffDays === 1) return 'завтра';
  return `через ${diffDays} дн.`;
};

export const renderTelegramTemplate = (
  template: string,
  vars: Record<string, string | number | null | undefined>
): string => {
  let out = template || '';
  Object.entries(vars).forEach(([key, val]) => {
    const safeVal = escapeTelegramHtml(val ?? '');
    out = out.replace(new RegExp(`{{\\s*${key}\\s*}}`, 'g'), safeVal);
  });
  return out;
};

const APPS_SCRIPT_URL_REGEX = /^https:\/\/script\.google\.com\/macros\/(?:u\/\d+\/)?s\/[A-Za-z0-9_-]{10,200}\/exec$/i;

let runtimeAppsScriptUrl = '';

export function isValidAppsScriptUrl(url?: string | null): boolean {
  if (!url) return false;
  return APPS_SCRIPT_URL_REGEX.test(url.trim());
}

export function setRuntimeAppsScriptUrl(url?: string | null) {
  const cleaned = (url || '').trim();
  runtimeAppsScriptUrl = isValidAppsScriptUrl(cleaned) ? cleaned : '';
}

function getConfiguredApiBase(): string {
  const envBase = ((import.meta as any)?.env?.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (envBase) return envBase;
  return runtimeAppsScriptUrl;
}

export function isAppsScriptBackend(): boolean {
  const base = getConfiguredApiBase();
  return /script\.google(usercontent)?\.com/i.test(base);
}

function resolveApiUrl(apiPath: string): string {
  const cleanPath = apiPath.replace(/^\/+/, '');
  const envBase = getConfiguredApiBase();
  if (envBase) {
    return `${envBase}/${cleanPath}`;
  }
  if (typeof document !== 'undefined' && document.baseURI) {
    try {
      return new URL(cleanPath, document.baseURI).toString();
    } catch {
      return `/${cleanPath}`;
    }
  }
  return `/${cleanPath}`;
}

async function postAppsScript<T = any>(payload: Record<string, any>): Promise<T | null> {
  const url = getConfiguredApiBase();
  if (!url) return null;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8'
    },
    body: JSON.stringify(payload)
  });
  return await safeReadJson<T>(res);
}

async function safeReadJson<T = any>(res: Response): Promise<T | null> {
  try {
    const text = await res.text();
    if (!text) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function fetchTelegramStatus(overrideAppsScriptUrl?: string): Promise<TelegramBotStatus> {
  try {
    const explicit = (overrideAppsScriptUrl || '').trim();
    const useGas = explicit ? isValidAppsScriptUrl(explicit) : isAppsScriptBackend();
    const url = useGas
      ? `${explicit || getConfiguredApiBase()}?action=status`
      : resolveApiUrl('api/telegram/status');
    const res = await fetch(url);
    const data = await safeReadJson<TelegramBotStatus>(res);
    if (!res.ok || !data || typeof data.configured !== 'boolean') {
      return { configured: false, source: 'none', backendUnavailable: true };
    }
    return { ...data, backendUnavailable: false };
  } catch {
    return { configured: false, source: 'none', backendUnavailable: true };
  }
}

export async function createServerAuthSession(params: {
  userId?: string | number;
  password?: string;
  firebaseIdToken?: string;
}): Promise<string | null> {
  try {
    if (isAppsScriptBackend()) {
      const data = await postAppsScript({ action: 'session', ...params });
      return data?.ok && typeof data.token === 'string' ? data.token : null;
    }
    const res = await fetch(resolveApiUrl('api/auth/session'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify(params)
    });
    if (!res.ok) return null;
    const data = await safeReadJson(res);
    return data?.ok && typeof data.token === 'string' ? data.token : null;
  } catch {
    return null;
  }
}

export async function updateTelegramBotToken(params: {
  token: string;
  sessionToken?: string | null;
  authUserId?: string | number;
  authPassword?: string;
  firebaseIdToken?: string;
}): Promise<{
  ok: boolean;
  configured?: boolean;
  source?: 'panel' | 'env' | 'apps_script' | 'none';
  maskedToken?: string;
  bot?: { username?: string; firstName?: string };
  sessionToken?: string;
  requiresAuth?: boolean;
  error?: string;
}> {
  try {
    if (isAppsScriptBackend()) {
      const data = await postAppsScript({
        action: 'setToken',
        token: params.token.trim(),
        sessionToken: params.sessionToken,
        authUserId: params.authUserId,
        authPassword: params.authPassword,
        firebaseIdToken: params.firebaseIdToken
      });
      return (
        data || {
          ok: false,
          error:
            'Google Apps Script не вернул JSON. Проверьте, что в настройках развёртывания указан доступ «Все (Anyone)».'
        }
      );
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest'
    };
    if (params.sessionToken) {
      headers['X-Admin-Session'] = params.sessionToken;
    }
    const res = await fetch(resolveApiUrl('api/telegram/token'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        token: params.token.trim(),
        authUserId: params.authUserId,
        authPassword: params.authPassword,
        firebaseIdToken: params.firebaseIdToken
      })
    });
    const data = await safeReadJson(res);
    if (!data) {
      return {
        ok: false,
        error:
          res.status === 404 || res.status === 405
            ? 'На этом домене не запущена серверная часть приложения (статическая выгрузка). Обновите публикацию или подключите сервер.'
            : `Сервер вернул некорректный ответ (HTTP ${res.status}). Обновите публикацию сайта и страницу.`
      };
    }
    return data;
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Ошибка сети при сохранении токена' };
  }
}

export async function resetTelegramBotToken(params: {
  mode?: 'revert_env' | 'clear_all';
  sessionToken?: string | null;
  authUserId?: string | number;
  authPassword?: string;
  firebaseIdToken?: string;
}): Promise<{
  ok: boolean;
  configured?: boolean;
  source?: 'panel' | 'env' | 'apps_script' | 'none';
  sessionToken?: string;
  requiresAuth?: boolean;
  error?: string;
}> {
  try {
    if (isAppsScriptBackend()) {
      const data = await postAppsScript({
        action: 'resetToken',
        mode: params.mode || 'revert_env',
        sessionToken: params.sessionToken,
        authUserId: params.authUserId,
        authPassword: params.authPassword,
        firebaseIdToken: params.firebaseIdToken
      });
      return (
        data || {
          ok: false,
          error: 'Google Apps Script не вернул корректный ответ при сбросе токена.'
        }
      );
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest'
    };
    if (params.sessionToken) {
      headers['X-Admin-Session'] = params.sessionToken;
    }
    const res = await fetch(resolveApiUrl('api/telegram/token'), {
      method: 'DELETE',
      headers,
      body: JSON.stringify({
        mode: params.mode || 'revert_env',
        authUserId: params.authUserId,
        authPassword: params.authPassword,
        firebaseIdToken: params.firebaseIdToken
      })
    });
    const data = await safeReadJson(res);
    if (!data) {
      return {
        ok: false,
        error:
          res.status === 404 || res.status === 405
            ? 'На этом домене не запущена серверная часть приложения (статическая выгрузка).'
            : `Сервер вернул некорректный ответ (HTTP ${res.status}).`
      };
    }
    return data;
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Ошибка сети при сбросе токена' };
  }
}

export async function fetchTelegramUpdates(): Promise<{
  ok: boolean;
  chats?: TelegramChatCandidate[];
  error?: string;
}> {
  try {
    const url = isAppsScriptBackend()
      ? `${getConfiguredApiBase()}?action=updates`
      : resolveApiUrl('api/telegram/updates');
    const res = await fetch(url);
    const data = await safeReadJson(res);
    return data || { ok: false, error: `Сервер вернул некорректный ответ (HTTP ${res.status})` };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Ошибка сети при обращении к серверу' };
  }
}

export async function sendTelegramMessage(
  chatId: string | number,
  text: string
): Promise<{ ok: boolean; error?: string; messageId?: number }> {
  try {
    if (isAppsScriptBackend()) {
      const data = await postAppsScript({
        action: 'send',
        chatId: String(chatId).trim(),
        text,
        parseMode: 'HTML'
      });
      return data || { ok: false, error: 'Google Apps Script не вернул корректный ответ' };
    }

    const res = await fetch(resolveApiUrl('api/telegram/send'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        chatId: String(chatId).trim(),
        text,
        parseMode: 'HTML'
      })
    });
    const data = await safeReadJson(res);
    return data || { ok: false, error: `Сервер вернул некорректный ответ (HTTP ${res.status})` };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Ошибка сети при отправке в Telegram' };
  }
}

export interface UpcomingReminderRecipient {
  role: 'employee' | 'manager' | 'replacement' | 'hr';
  label: string;
  name: string;
  chatId: string;
  message: string;
}

export interface UpcomingReminderCandidate {
  vacation: any;
  employee: any;
  diffDays: number;
  milestone: number;
  milestonesToMark: number[];
  alreadySent: boolean;
  recipients: UpcomingReminderRecipient[];
  missingIdsCount: number;
}

export function evaluateUpcomingVacationsForTelegram({
  vacations,
  users,
  holidays,
  settings
}: {
  vacations: any[];
  users: any[];
  holidays: any;
  settings: TelegramSettings;
}): UpcomingReminderCandidate[] {
  const thresholds = Array.from(
    new Set((settings.reminderDaysBefore || [7, 1]).map(Number).filter((n) => !isNaN(n) && n >= 0))
  ).sort((a, b) => a - b); // ascending: e.g. [0, 1, 3, 7, 14]

  if (thresholds.length === 0) return [];

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayMs = today.getTime();
  const maxThreshold = thresholds[thresholds.length - 1];

  const results: UpcomingReminderCandidate[] = [];

  (vacations || []).forEach((v: any) => {
    if (v.status !== 'approved' || !v.startDate) return;
    const emp = users.find((u: any) => u.id === v.userId);
    if (!emp || emp.role === 'admin') return;

    const startObj = parseDateLocalObj(v.startDate);
    startObj.setHours(0, 0, 0, 0);
    const diffDays = Math.round((startObj.getTime() - todayMs) / (1000 * 60 * 60 * 24));

    if (diffDays < 0 || diffDays > maxThreshold) return;

    // Pick the tightest threshold >= diffDays (e.g., if thresholds=[1,3,7,14] and diffDays=5, milestone=7)
    const eligibleThresholds = thresholds.filter((t) => diffDays <= t);
    if (eligibleThresholds.length === 0) return;

    const milestone = eligibleThresholds[0];
    const sentMap: Record<string, any> = v.telegramNotified || {};
    const alreadySent = Boolean(sentMap[String(milestone)]);

    // Mark all thresholds >= diffDays so earlier missed thresholds don't fire later
    const milestonesToMark = eligibleThresholds;

    const replacement = v.replacementId ? users.find((u: any) => u.id === v.replacementId) : null;
    const manager = getApproverForUser(emp, users);

    const startStr = parseDateLocalObj(v.startDate).toLocaleDateString('ru-RU');
    const endStr = parseDateLocalObj(v.endDate).toLocaleDateString('ru-RU');
    const days = countBillableDays(v.startDate, v.endDate, holidays);
    const daysLeftText = formatDaysLeftText(diffDays);
    const replacementName = replacement ? formatShortName(replacement.name) : 'не назначен';

    const templateVars = {
      name: formatShortName(emp.name),
      department: emp.department || '',
      startDate: startStr,
      endDate: endStr,
      days,
      daysLeft: diffDays,
      daysLeftText,
      replacement: replacementName
    };

    const recipients: UpcomingReminderRecipient[] = [];
    const seenChatIds = new Set<string>();
    let missingIdsCount = 0;

    if (settings.notifyEmployee) {
      if (isValidTelegramId(emp.telegramId)) {
        const cid = String(emp.telegramId).trim();
        seenChatIds.add(cid);
        recipients.push({
          role: 'employee',
          label: 'Сотрудник',
          name: formatShortName(emp.name),
          chatId: cid,
          message: renderTelegramTemplate(
            settings.employeeTemplate || DEFAULT_TELEGRAM_SETTINGS.employeeTemplate,
            templateVars
          )
        });
      } else {
        missingIdsCount += 1;
      }
    }

    if (settings.notifyManager && manager && manager.id !== emp.id) {
      if (isValidTelegramId(manager.telegramId)) {
        const cid = String(manager.telegramId).trim();
        if (!seenChatIds.has(cid)) {
          seenChatIds.add(cid);
          recipients.push({
            role: 'manager',
            label: 'Руководитель',
            name: formatShortName(manager.name),
            chatId: cid,
            message: renderTelegramTemplate(
              settings.managerTemplate || DEFAULT_TELEGRAM_SETTINGS.managerTemplate,
              templateVars
            )
          });
        }
      } else {
        missingIdsCount += 1;
      }
    }

    if (settings.notifyReplacement && replacement && replacement.id !== emp.id) {
      if (isValidTelegramId(replacement.telegramId)) {
        const cid = String(replacement.telegramId).trim();
        if (!seenChatIds.has(cid)) {
          seenChatIds.add(cid);
          recipients.push({
            role: 'replacement',
            label: 'Заместитель',
            name: formatShortName(replacement.name),
            chatId: cid,
            message: renderTelegramTemplate(
              settings.replacementTemplate || DEFAULT_TELEGRAM_SETTINGS.replacementTemplate,
              templateVars
            )
          });
        }
      } else {
        missingIdsCount += 1;
      }
    }

    if (isValidTelegramId(settings.hrChatId)) {
      const hrCid = String(settings.hrChatId).trim();
      if (!seenChatIds.has(hrCid)) {
        seenChatIds.add(hrCid);
        recipients.push({
          role: 'hr',
          label: 'HR / Общий чат',
          name: 'HR-чат',
          chatId: hrCid,
          message:
            `📋 <b>График отпусков (${escapeTelegramHtml(emp.department || 'Компания')})</b>\n\n` +
            `Через <b>${escapeTelegramHtml(daysLeftText)}</b> начинается отпуск сотрудника <b>${escapeTelegramHtml(
              formatShortName(emp.name)
            )}</b>: ${escapeTelegramHtml(startStr)} — ${escapeTelegramHtml(endStr)} (${days} дн.).\n` +
            `Заместитель: ${escapeTelegramHtml(replacementName)}`
        });
      }
    }

    results.push({
      vacation: v,
      employee: emp,
      diffDays,
      milestone,
      milestonesToMark,
      alreadySent,
      recipients,
      missingIdsCount
    });
  });

  return results.sort((a, b) => a.diffDays - b.diffDays);
}

export async function processUpcomingTelegramReminders({
  vacations,
  users,
  holidays,
  settings,
  onMarkSent,
  inFlightKeys
}: {
  vacations: any[];
  users: any[];
  holidays: any;
  settings: TelegramSettings;
  onMarkSent: (vacation: any, milestonesToMark: number[]) => Promise<void>;
  inFlightKeys?: Set<string>;
}): Promise<{ sentMessages: number; processedVacations: number; errors: string[] }> {
  const candidates = evaluateUpcomingVacationsForTelegram({
    vacations,
    users,
    holidays,
    settings
  }).filter((c) => !c.alreadySent && c.recipients.length > 0);

  let sentMessages = 0;
  let processedVacations = 0;
  const errors: string[] = [];

  for (const item of candidates) {
    const docKey = `${item.vacation._docId || item.vacation.id}:${item.milestone}`;
    if (inFlightKeys?.has(docKey)) continue;
    inFlightKeys?.add(docKey);

    let anySuccessForVacation = false;
    for (const r of item.recipients) {
      const resp = await sendTelegramMessage(r.chatId, r.message);
      if (resp.ok) {
        sentMessages += 1;
        anySuccessForVacation = true;
      } else {
        errors.push(`${r.name} (${r.label}): ${resp.error || 'ошибка отправки'}`);
      }
    }

    if (anySuccessForVacation) {
      processedVacations += 1;
      try {
        await onMarkSent(item.vacation, item.milestonesToMark);
      } catch (e: any) {
        errors.push(`Не удалось сохранить отметку отправки: ${e?.message || 'ошибка БД'}`);
      }
    }
  }

  return { sentMessages, processedVacations, errors };
}

export async function sendTelegramSubmitNotification({
  vacation,
  employee,
  users,
  holidays,
  settings
}: {
  vacation: any;
  employee: any;
  users: any[];
  holidays: any;
  settings: TelegramSettings;
}) {
  if (!settings.enabled || !settings.notifyOnSubmit || !employee) return;
  const approver = getApproverForUser(employee, users);
  if (!approver || approver.id === employee.id || !isValidTelegramId(approver.telegramId)) return;

  const startStr = parseDateLocalObj(vacation.startDate).toLocaleDateString('ru-RU');
  const endStr = parseDateLocalObj(vacation.endDate).toLocaleDateString('ru-RU');
  const days = countBillableDays(vacation.startDate, vacation.endDate, holidays);
  const replacement = vacation.replacementId
    ? users.find((u: any) => u.id === vacation.replacementId)
    : null;

  const text =
    `📝 <b>Новая заявка на отпуск</b>\n\n` +
    `Сотрудник: <b>${escapeTelegramHtml(formatShortName(employee.name))}</b> (${escapeTelegramHtml(
      employee.department || ''
    )})\n` +
    `Период: <b>${escapeTelegramHtml(startStr)} — ${escapeTelegramHtml(endStr)}</b> (${days} дн.)\n` +
    `Заместитель: ${escapeTelegramHtml(replacement ? formatShortName(replacement.name) : 'не назначен')}`;

  await sendTelegramMessage(approver.telegramId, text);
}

export async function sendTelegramDecisionNotification({
  status,
  vacation,
  employee,
  users,
  holidays,
  settings,
  reason
}: {
  status: 'approved' | 'rejected' | 'cancelled';
  vacation: any;
  employee: any;
  users: any[];
  holidays: any;
  settings: TelegramSettings;
  reason?: string | null;
}) {
  if (!settings.enabled || !settings.notifyOnDecision || !employee) return;
  if (!isValidTelegramId(employee.telegramId)) return;

  const startStr = parseDateLocalObj(vacation.startDate).toLocaleDateString('ru-RU');
  const endStr = parseDateLocalObj(vacation.endDate).toLocaleDateString('ru-RU');
  const days = countBillableDays(vacation.startDate, vacation.endDate, holidays);

  let text = '';
  if (status === 'approved') {
    const replacement = vacation.replacementId
      ? users.find((u: any) => u.id === vacation.replacementId)
      : null;
    text =
      `✅ <b>Отпуск согласован</b>\n\n` +
      `Здравствуйте, ${escapeTelegramHtml(formatShortName(employee.name))}!\n` +
      `Ваша заявка с <b>${escapeTelegramHtml(startStr)}</b> по <b>${escapeTelegramHtml(
        endStr
      )}</b> (${days} дн.) согласована.` +
      (replacement ? `\nЗаместитель: ${escapeTelegramHtml(formatShortName(replacement.name))}` : '');
  } else if (status === 'rejected') {
    text =
      `❌ <b>Заявка на отпуск отклонена</b>\n\n` +
      `Здравствуйте, ${escapeTelegramHtml(formatShortName(employee.name))}.\n` +
      `Заявка с <b>${escapeTelegramHtml(startStr)}</b> по <b>${escapeTelegramHtml(
        endStr
      )}</b> (${days} дн.) отклонена руководителем.`;
  } else if (status === 'cancelled') {
    text =
      `🚫 <b>Согласованный отпуск отменён</b>\n\n` +
      `Отпуск с <b>${escapeTelegramHtml(startStr)}</b> по <b>${escapeTelegramHtml(
        endStr
      )}</b> (${days} дн.) отменён, дни возвращены на ваш баланс.` +
      (reason ? `\nПричина: ${escapeTelegramHtml(reason)}` : '');
  }

  if (text) {
    await sendTelegramMessage(employee.telegramId, text);
  }
}
