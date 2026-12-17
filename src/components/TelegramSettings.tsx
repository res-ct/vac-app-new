import React, { useEffect, useMemo, useState } from 'react';
import {
  Send,
  Save,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Users,
  Bell,
  Play,
  Info,
  Link2
} from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { db, appId } from '../firebase';
import { useAppContext } from '../context/AppContext';
import {
  DEFAULT_TELEGRAM_SETTINGS,
  TelegramBotStatus,
  TelegramChatCandidate,
  TelegramSettings as TelegramSettingsType,
  evaluateUpcomingVacationsForTelegram,
  fetchTelegramStatus,
  fetchTelegramUpdates,
  isValidTelegramId,
  processUpcomingTelegramReminders,
  sendTelegramMessage
} from '../lib/telegram';
import { formatShortName, parseDateLocalObj } from '../lib/utils';

const REMINDER_DAY_OPTIONS = [
  { value: 14, label: 'За 14 дней' },
  { value: 7, label: 'За 7 дней' },
  { value: 3, label: 'За 3 дня' },
  { value: 1, label: 'За 1 день (завтра)' },
  { value: 0, label: 'В день начала' }
];

export const TelegramSettings = () => {
  const {
    telegramSettings,
    updateTelegramSettings,
    users,
    vacations,
    holidays,
    logAction
  } = useAppContext();

  const [settings, setSettings] = useState<TelegramSettingsType>({
    ...DEFAULT_TELEGRAM_SETTINGS,
    ...(telegramSettings || {})
  });
  const [botStatus, setBotStatus] = useState<TelegramBotStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSendingNow, setIsSendingNow] = useState(false);
  const [testTargetId, setTestTargetId] = useState('');
  const [isTesting, setIsTesting] = useState(false);

  const [updatesLoading, setUpdatesLoading] = useState(false);
  const [recentChats, setRecentChats] = useState<TelegramChatCandidate[]>([]);
  const [bindSelections, setBindSelections] = useState<Record<string, string>>({});

  useEffect(() => {
    if (telegramSettings) {
      setSettings({ ...DEFAULT_TELEGRAM_SETTINGS, ...telegramSettings });
    }
  }, [telegramSettings]);

  const loadStatus = async () => {
    setLoadingStatus(true);
    const st = await fetchTelegramStatus();
    setBotStatus(st);
    setLoadingStatus(false);
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const employeesWithTg = useMemo(
    () =>
      users
        .filter((u: any) => u.role !== 'admin' && isValidTelegramId(u.telegramId))
        .sort((a: any, b: any) => (a.name || '').localeCompare(b.name || '', 'ru')),
    [users]
  );

  const employeesWithoutTg = useMemo(
    () =>
      users
        .filter((u: any) => u.role !== 'admin' && !isValidTelegramId(u.telegramId))
        .sort((a: any, b: any) => (a.name || '').localeCompare(b.name || '', 'ru')),
    [users]
  );

  const upcomingPreview = useMemo(
    () =>
      evaluateUpcomingVacationsForTelegram({
        vacations,
        users,
        holidays,
        settings
      }),
    [vacations, users, holidays, settings]
  );

  const toggleDayOption = (dayVal: number) => {
    setSettings((prev) => {
      const current = Array.isArray(prev.reminderDaysBefore) ? prev.reminderDaysBefore : [];
      const exists = current.includes(dayVal);
      const next = exists ? current.filter((d) => d !== dayVal) : [...current, dayVal];
      return {
        ...prev,
        reminderDaysBefore: next.sort((a, b) => b - a)
      };
    });
  };

  const handleSave = async () => {
    if (settings.hrChatId.trim() && !isValidTelegramId(settings.hrChatId)) {
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Некорректный ID',
            message: 'Укажите числовой Chat ID HR-чата (например, -1001234567890 или 123456789).',
            type: 'error'
          }
        })
      );
      return;
    }

    setIsSaving(true);
    try {
      await updateTelegramSettings({
        ...settings,
        hrChatId: settings.hrChatId.trim()
      });
      logAction('UPDATE_TELEGRAM_SETTINGS', 'Обновлены настройки Telegram-бота и уведомлений');
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Настройки сохранены',
            message: 'Параметры уведомлений Telegram обновлены.',
            type: 'success'
          }
        })
      );
    } catch (e: any) {
      console.error(e);
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Ошибка',
            message: 'Не удалось сохранить настройки Telegram.',
            type: 'error'
          }
        })
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleLoadUpdates = async () => {
    setUpdatesLoading(true);
    const resp = await fetchTelegramUpdates();
    setUpdatesLoading(false);
    if (!resp.ok) {
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Не удалось получить сообщения',
            message: resp.error || 'Проверьте токен бота.',
            type: 'error'
          }
        })
      );
      return;
    }
    setRecentChats(resp.chats || []);
    if (!resp.chats || resp.chats.length === 0) {
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Сообщений пока нет',
            message: 'Попросите сотрудников написать /start вашему боту в Telegram, затем нажмите обновить.',
            type: 'self'
          }
        })
      );
    }
  };

  const handleBindChatToUser = async (chatId: string) => {
    const userIdStr = bindSelections[chatId];
    if (!userIdStr) return;
    const targetUser = users.find((u: any) => u.id.toString() === userIdStr);
    if (!targetUser?._docId) return;

    await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'users', targetUser._docId), {
      telegramId: chatId
    });
    logAction('EDIT_USER', `Привязан Telegram ID (${chatId}) сотруднику ${formatShortName(targetUser.name)}`);
    window.dispatchEvent(
      new CustomEvent('app-toast', {
        detail: {
          title: 'Telegram ID привязан',
          message: `Для ${formatShortName(targetUser.name)} сохранен ID ${chatId}.`,
          type: 'success'
        }
      })
    );
  };

  const handleSendTest = async () => {
    const target = testTargetId.trim();
    if (!isValidTelegramId(target)) {
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Укажите получателя',
            message: 'Выберите сотрудника из списка или введите числовой Telegram ID.',
            type: 'error'
          }
        })
      );
      return;
    }

    setIsTesting(true);
    const resp = await sendTelegramMessage(
      target,
      '✅ <b>Тестовое сообщение от системы «График отпусков»</b>\n\nБот успешно настроен и готов отправлять уведомления о предстоящих отпусках!'
    );
    setIsTesting(false);

    if (resp.ok) {
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Отправлено',
            message: `Тестовое сообщение доставлено в чат ${target}.`,
            type: 'success'
          }
        })
      );
    } else {
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Ошибка Telegram',
            message: resp.error || 'Не удалось доставить сообщение. Убедитесь, что пользователь нажал /start у бота.',
            type: 'error'
          }
        })
      );
    }
  };

  const handleRunRemindersNow = async () => {
    setIsSendingNow(true);
    try {
      const result = await processUpcomingTelegramReminders({
        vacations,
        users,
        holidays,
        settings,
        onMarkSent: async (vac, milestonesToMark) => {
          if (!vac._docId) return;
          const prevMap = vac.telegramNotified || {};
          const nextMap: Record<string, number> = { ...prevMap };
          const now = Date.now();
          milestonesToMark.forEach((m) => {
            nextMap[String(m)] = now;
          });
          await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'vacations', vac._docId), {
            telegramNotified: nextMap
          });
        }
      });

      if (result.sentMessages > 0) {
        window.dispatchEvent(
          new CustomEvent('app-toast', {
            detail: {
              title: 'Рассылка выполнена',
              message: `Отправлено сообщений: ${result.sentMessages} (по ${result.processedVacations} отпускам).`,
              type: 'success'
            }
          })
        );
      } else if (result.errors.length > 0) {
        window.dispatchEvent(
          new CustomEvent('app-toast', {
            detail: {
              title: 'Ошибки при отправке',
              message: result.errors[0],
              type: 'error'
            }
          })
        );
      } else {
        window.dispatchEvent(
          new CustomEvent('app-toast', {
            detail: {
              title: 'Нет новых напоминаний',
              message: 'Все актуальные уведомления уже отправлены или у получателей не указан Telegram ID.',
              type: 'self'
            }
          })
        );
      }
    } finally {
      setIsSendingNow(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Main Settings Card */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 bg-gray-50 flex flex-wrap justify-between items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-sky-100 text-sky-600 flex items-center justify-center">
              <Send className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-gray-800">Уведомления в Telegram</h3>
              <p className="text-xs text-gray-500">
                Автоматические напоминания о предстоящих отпусках и статусах заявок
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleRunRemindersNow}
              disabled={isSendingNow || !botStatus?.configured}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50"
              title="Проверить ближайшие отпуска и отправить неотправленные уведомления"
            >
              <Play className="w-3.5 h-3.5" />
              {isSendingNow ? 'Отправка...' : 'Отправить напоминания сейчас'}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition-colors disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {isSaving ? 'Сохранение...' : 'Сохранить'}
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {/* Bot Status Banner */}
          <div
            className={`rounded-xl p-4 border flex flex-wrap items-start justify-between gap-4 ${
              botStatus?.configured && !botStatus?.botError
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <div className="flex items-start gap-3">
              {botStatus?.configured && !botStatus?.botError ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 mt-0.5 shrink-0" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
              )}
              <div className="text-xs space-y-1">
                {botStatus?.configured && !botStatus?.botError ? (
                  <>
                    <div className="font-bold text-sm">
                      Бот подключен: {botStatus.bot?.username ? `@${botStatus.bot.username}` : 'Активен'}
                      {botStatus.bot?.firstName ? ` (${botStatus.bot.firstName})` : ''}
                    </div>
                    <p className="opacity-90">
                      Токен бота безопасно хранится на сервере. Привяжите сотрудникам их Telegram ID во вкладке «Сотрудники» или через поиск ниже.
                    </p>
                  </>
                ) : botStatus?.botError ? (
                  <>
                    <div className="font-bold text-sm">Ошибка проверки токена бота</div>
                    <p className="opacity-90">{botStatus.botError}</p>
                  </>
                ) : (
                  <>
                    <div className="font-bold text-sm">Telegram-бот пока не подключен</div>
                    <p className="leading-relaxed">
                      Чтобы отправка заработала: создайте бота через <b>@BotFather</b> в Telegram, скопируйте токен и добавьте его в переменную окружения <code>TELEGRAM_BOT_TOKEN</code> в настройках проекта (<b>Settings → Secrets</b>).
                    </p>
                  </>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={loadStatus}
              disabled={loadingStatus}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-current/20 text-xs font-semibold hover:bg-gray-50 transition-colors shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
              Обновить статус
            </button>
          </div>

          {/* Enable Toggle & Timing */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="border border-gray-200 rounded-xl p-4 space-y-4">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="font-bold text-sm text-gray-800 flex items-center gap-2">
                    <Bell className="w-4 h-4 text-sky-600" />
                    Включить автоматическую отправку
                  </div>
                  <div className="text-xs text-gray-500 mt-0.5">
                    Система будет автоматически отправлять уведомления без дубликатов
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.enabled}
                  onChange={(e) => setSettings((s) => ({ ...s, enabled: e.target.checked }))}
                  className="w-5 h-5 text-blue-600 rounded border-gray-300 cursor-pointer"
                />
              </label>

              <div className="pt-3 border-t border-gray-100">
                <div className="text-xs font-bold text-gray-700 uppercase tracking-wider mb-2.5">
                  За сколько дней напоминать о предстоящем отпуске
                </div>
                <div className="flex flex-wrap gap-2">
                  {REMINDER_DAY_OPTIONS.map((opt) => {
                    const active = settings.reminderDaysBefore.includes(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => toggleDayOption(opt.value)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                          active
                            ? 'bg-sky-600 text-white border-sky-600'
                            : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-gray-400 mt-2">
                  Для каждого порога уведомление отправляется только 1 раз (отметка сохраняется в базе).
                </p>
              </div>
            </div>

            {/* Recipients & Events */}
            <div className="border border-gray-200 rounded-xl p-4 space-y-3">
              <div className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
                <Users className="w-4 h-4 text-indigo-600" />
                Кому и о чём отправлять
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-2 p-2 rounded-lg hover:bg-gray-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.notifyEmployee}
                    onChange={(e) => setSettings((s) => ({ ...s, notifyEmployee: e.target.checked }))}
                    className="w-4 h-4 text-blue-600 rounded"
                  />
                  <span className="font-medium text-gray-700">Напоминать сотруднику</span>
                </label>

                <label className="flex items-center gap-2 p-2 rounded-lg hover:bg-gray-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.notifyManager}
                    onChange={(e) => setSettings((s) => ({ ...s, notifyManager: e.target.checked }))}
                    className="w-4 h-4 text-blue-600 rounded"
                  />
                  <span className="font-medium text-gray-700">Напоминать руководителю</span>
                </label>

                <label className="flex items-center gap-2 p-2 rounded-lg hover:bg-gray-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.notifyReplacement}
                    onChange={(e) => setSettings((s) => ({ ...s, notifyReplacement: e.target.checked }))}
                    className="w-4 h-4 text-blue-600 rounded"
                  />
                  <span className="font-medium text-gray-700">Напоминать заместителю</span>
                </label>

                <label className="flex items-center gap-2 p-2 rounded-lg hover:bg-gray-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.notifyOnSubmit}
                    onChange={(e) => setSettings((s) => ({ ...s, notifyOnSubmit: e.target.checked }))}
                    className="w-4 h-4 text-blue-600 rounded"
                  />
                  <span className="font-medium text-gray-700">Новые заявки руководителю</span>
                </label>

                <label className="flex items-center gap-2 p-2 rounded-lg hover:bg-gray-50 cursor-pointer sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={settings.notifyOnDecision}
                    onChange={(e) => setSettings((s) => ({ ...s, notifyOnDecision: e.target.checked }))}
                    className="w-4 h-4 text-blue-600 rounded"
                  />
                  <span className="font-medium text-gray-700">
                    Решение по заявке сотруднику (согласовано / отклонено / отменено)
                  </span>
                </label>
              </div>

              <div className="pt-2 border-t border-gray-100">
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Общий чат HR / бухгалтерии (опционально, Chat ID)
                </label>
                <input
                  type="text"
                  value={settings.hrChatId}
                  onChange={(e) => setSettings((s) => ({ ...s, hrChatId: e.target.value }))}
                  placeholder="Например: -1001234567890 или 123456789"
                  className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-xs outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          {/* Message Templates */}
          <div className="border border-gray-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
                <Info className="w-4 h-4 text-blue-600" />
                Шаблоны напоминаний
              </div>
              <div className="text-[11px] text-gray-500">
                Переменные: <code>{`{{name}}`}</code>, <code>{`{{department}}`}</code>,{' '}
                <code>{`{{startDate}}`}</code>, <code>{`{{endDate}}`}</code>, <code>{`{{days}}`}</code>,{' '}
                <code>{`{{daysLeftText}}`}</code>, <code>{`{{replacement}}`}</code>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Сотруднику</label>
                <textarea
                  rows={5}
                  value={settings.employeeTemplate}
                  onChange={(e) => setSettings((s) => ({ ...s, employeeTemplate: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs outline-none focus:border-blue-500 resize-y"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Руководителю</label>
                <textarea
                  rows={5}
                  value={settings.managerTemplate}
                  onChange={(e) => setSettings((s) => ({ ...s, managerTemplate: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs outline-none focus:border-blue-500 resize-y"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Заместителю</label>
                <textarea
                  rows={5}
                  value={settings.replacementTemplate}
                  onChange={(e) => setSettings((s) => ({ ...s, replacementTemplate: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs outline-none focus:border-blue-500 resize-y"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Split: Test & Chat ID Discovery + Upcoming Reminders Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Test Message & Discover Chat IDs from /start */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 space-y-5">
          <div>
            <h4 className="font-bold text-gray-800 text-sm mb-1">Быстрая проверка доставки</h4>
            <p className="text-xs text-gray-500 mb-3">
              Привязано ID: <b>{employeesWithTg.length}</b> из {employeesWithTg.length + employeesWithoutTg.length} сотрудников
            </p>
            <div className="flex flex-wrap gap-2">
              <select
                value={employeesWithTg.some((u: any) => String(u.telegramId) === testTargetId) ? testTargetId : ''}
                onChange={(e) => setTestTargetId(e.target.value)}
                className="flex-1 min-w-[160px] px-3 py-2 border border-gray-300 rounded-lg text-xs bg-white outline-none focus:border-blue-500"
              >
                <option value="">Выбрать сотрудника...</option>
                {employeesWithTg.map((u: any) => (
                  <option key={u.id} value={u.telegramId}>
                    {formatShortName(u.name)} ({u.telegramId})
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={testTargetId}
                onChange={(e) => setTestTargetId(e.target.value)}
                placeholder="Или введите Chat ID"
                className="w-40 px-3 py-2 border border-gray-300 rounded-lg text-xs outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={handleSendTest}
                disabled={isTesting || !botStatus?.configured}
                className="px-4 py-2 bg-gray-900 hover:bg-gray-800 text-white rounded-lg text-xs font-semibold disabled:opacity-50 transition-colors"
              >
                {isTesting ? 'Отправка...' : 'Тест'}
              </button>
            </div>
          </div>

          <div className="pt-4 border-t border-gray-100 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="font-bold text-gray-800 text-sm flex items-center gap-1.5">
                  <Link2 className="w-4 h-4 text-sky-600" />
                  Найти ID из сообщений боту (/start)
                </h4>
                <p className="text-[11px] text-gray-500">
                  Сотрудник пишет боту <code>/start</code> — его Chat ID появится здесь для привязки в 1 клик
                </p>
              </div>
              <button
                type="button"
                onClick={handleLoadUpdates}
                disabled={updatesLoading || !botStatus?.configured}
                className="px-3 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded-lg text-xs font-semibold disabled:opacity-50 shrink-0"
              >
                {updatesLoading ? 'Поиск...' : 'Найти чаты'}
              </button>
            </div>

            {recentChats.length > 0 && (
              <div className="divide-y divide-gray-100 border border-gray-200 rounded-lg max-h-56 overflow-y-auto">
                {recentChats.map((chat) => {
                  const displayName =
                    chat.title || [chat.firstName, chat.lastName].filter(Boolean).join(' ') || 'Пользователь';
                  const alreadyBoundUser = users.find((u: any) => String(u.telegramId || '').trim() === chat.chatId);
                  return (
                    <div key={chat.chatId} className="p-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-gray-800 truncate">
                          {displayName}{' '}
                          {chat.username && <span className="text-sky-600 font-normal">@{chat.username}</span>}
                        </div>
                        <div className="text-[11px] text-gray-500">
                          ID: <code className="bg-gray-100 px-1 rounded">{chat.chatId}</code>
                          {alreadyBoundUser && (
                            <span className="text-emerald-700 font-medium ml-1.5">
                              · Привязан: {formatShortName(alreadyBoundUser.name)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <select
                          value={bindSelections[chat.chatId] || ''}
                          onChange={(e) =>
                            setBindSelections((prev) => ({ ...prev, [chat.chatId]: e.target.value }))
                          }
                          className="px-2 py-1 border border-gray-200 rounded text-[11px] bg-white max-w-[150px]"
                        >
                          <option value="">Сотрудник...</option>
                          {users
                            .filter((u: any) => u.role !== 'admin')
                            .map((u: any) => (
                              <option key={u.id} value={u.id.toString()}>
                                {formatShortName(u.name)}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={!bindSelections[chat.chatId]}
                          onClick={() => handleBindChatToUser(chat.chatId)}
                          className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-[11px] font-semibold disabled:opacity-40"
                        >
                          Привязать
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Live Upcoming Reminders Queue */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h4 className="font-bold text-gray-800 text-sm">Ближайшие отпуска по расписанию</h4>
              <p className="text-xs text-gray-500">
                Попадающие под выбранные интервалы ({settings.reminderDaysBefore.join(', ') || 'нет'} дн.)
              </p>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-gray-100 text-gray-700 text-xs font-bold tabular-nums">
              {upcomingPreview.length}
            </span>
          </div>

          {upcomingPreview.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-10 text-xs text-gray-400 text-center">
              Нет согласованных отпусков, попадающих под выбранные интервалы напоминаний.
            </div>
          ) : (
            <div className="divide-y divide-gray-100 border border-gray-200 rounded-lg max-h-72 overflow-y-auto">
              {upcomingPreview.map((item) => (
                <div
                  key={`tg-prev-${item.vacation._docId || item.vacation.id}`}
                  className="p-3 text-xs flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-gray-800">
                      {formatShortName(item.employee.name)}{' '}
                      <span className="text-gray-400 font-normal">({item.employee.department})</span>
                    </div>
                    <div className="text-[11px] text-gray-600 mt-0.5 tabular-nums">
                      {parseDateLocalObj(item.vacation.startDate).toLocaleDateString('ru-RU')} —{' '}
                      {parseDateLocalObj(item.vacation.endDate).toLocaleDateString('ru-RU')} ·{' '}
                      <b>{item.diffDays === 0 ? 'сегодня' : item.diffDays === 1 ? 'завтра' : `через ${item.diffDays} дн.`}</b>
                    </div>
                    <div className="text-[11px] text-gray-500 mt-1">
                      Получатели:{' '}
                      {item.recipients.length > 0
                        ? item.recipients.map((r) => `${r.label} (${r.name})`).join(', ')
                        : 'нет привязанных Telegram ID'}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                      item.alreadySent
                        ? 'bg-emerald-100 text-emerald-700'
                        : item.recipients.length > 0
                          ? 'bg-sky-100 text-sky-700'
                          : 'bg-gray-100 text-gray-500'
                    }`}
                  >
                    {item.alreadySent
                      ? 'Отправлено'
                      : item.recipients.length > 0
                        ? `Порог ${item.milestone} дн.`
                        : 'Нет ID'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
