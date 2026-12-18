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
  Link2,
  KeyRound,
  Eye,
  EyeOff,
  RotateCcw
} from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { db, auth, appId } from '../firebase';
import { useAppContext } from '../context/AppContext';
import {
  DEFAULT_TELEGRAM_SETTINGS,
  TelegramBotStatus,
  TelegramChatCandidate,
  TelegramSettings as TelegramSettingsType,
  evaluateUpcomingVacationsForTelegram,
  fetchTelegramStatus,
  fetchTelegramUpdates,
  isAppsScriptBackend,
  isValidAppsScriptUrl,
  isValidTelegramId,
  processUpcomingTelegramReminders,
  resetTelegramBotToken,
  sendTelegramMessage,
  setRuntimeAppsScriptUrl,
  updateTelegramBotToken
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
    currentUser,
    telegramSettings,
    updateTelegramSettings,
    users,
    vacations,
    holidays,
    logAction,
    serverSessionToken,
    setServerSessionToken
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

  // Bot token editor state
  const [showTokenEditor, setShowTokenEditor] = useState(false);
  const [newBotToken, setNewBotToken] = useState('');
  const [showTokenChars, setShowTokenChars] = useState(false);
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');
  const [needsPasswordConfirm, setNeedsPasswordConfirm] = useState(false);
  const [isUpdatingToken, setIsUpdatingToken] = useState(false);

  // Google Apps Script proxy URL editor state
  const [showProxyEditor, setShowProxyEditor] = useState(false);
  const [appsScriptUrlInput, setAppsScriptUrlInput] = useState('');
  const [isConnectingProxy, setIsConnectingProxy] = useState(false);

  useEffect(() => {
    if (telegramSettings) {
      setSettings({ ...DEFAULT_TELEGRAM_SETTINGS, ...telegramSettings });
      if (telegramSettings.appsScriptUrl) {
        setAppsScriptUrlInput(telegramSettings.appsScriptUrl);
      }
    }
  }, [telegramSettings]);

  const loadStatus = async () => {
    setLoadingStatus(true);
    const st = await fetchTelegramStatus();
    setBotStatus(st);
    if (st.backendUnavailable) {
      setShowProxyEditor(true);
    } else if (!st.configured || st.botError) {
      setShowTokenEditor(true);
    }
    setLoadingStatus(false);
  };

  useEffect(() => {
    loadStatus();
  }, [telegramSettings?.appsScriptUrl]);

  const handleConnectAppsScript = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = appsScriptUrlInput.trim();
    if (!isValidAppsScriptUrl(trimmed)) {
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Некорректная ссылка',
            message: 'Укажите URL вида https://script.google.com/macros/s/.../exec из окна развёртывания Google Apps Script.',
            type: 'error'
          }
        })
      );
      return;
    }

    setIsConnectingProxy(true);
    try {
      const st = await fetchTelegramStatus(trimmed);
      if (st.backendUnavailable) {
        window.dispatchEvent(
          new CustomEvent('app-toast', {
            detail: {
              title: 'Скрипт не отвечает',
              message: 'Проверьте URL (/exec) и убедитесь, что при развёртывании в пункте «У кого есть доступ» выбрано «Все (Anyone)».',
              type: 'error'
            }
          })
        );
        return;
      }

      setRuntimeAppsScriptUrl(trimmed);
      const nextSettings = { ...settings, appsScriptUrl: trimmed };
      setSettings(nextSettings);
      await updateTelegramSettings(nextSettings);
      setBotStatus(st);
      setShowProxyEditor(false);
      if (!st.configured || st.botError) {
        setShowTokenEditor(true);
      }

      logAction('UPDATE_TELEGRAM_PROXY', 'Подключён прокси Google Apps Script для Telegram-бота');
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Скрипт подключён',
            message: st.configured
              ? `Бот @${st.bot?.username || 'активен'} готов к работе.`
              : 'Теперь введите токен вашего Telegram-бота ниже и нажмите «Проверить и сохранить».',
            type: 'success'
          }
        })
      );
    } finally {
      setIsConnectingProxy(false);
    }
  };

  const handleDisconnectAppsScript = async () => {
    setIsConnectingProxy(true);
    try {
      setRuntimeAppsScriptUrl('');
      setAppsScriptUrlInput('');
      const nextSettings = { ...settings, appsScriptUrl: '' };
      setSettings(nextSettings);
      await updateTelegramSettings(nextSettings);
      setShowProxyEditor(false);
      await loadStatus();
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'URL скрипта удалён',
            message: 'Привязка Google Apps Script отключена.',
            type: 'self'
          }
        })
      );
    } finally {
      setIsConnectingProxy(false);
    }
  };

  const hasAuthProof = Boolean(serverSessionToken || auth.currentUser);

  const handleSaveBotToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newBotToken.trim();
    if (!/^\d{5,15}:[A-Za-z0-9_-]{20,80}$/.test(trimmed)) {
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Некорректный формат токена',
            message: 'Укажите токен от @BotFather вида 123456789:ABCdef...',
            type: 'error'
          }
        })
      );
      return;
    }

    setIsUpdatingToken(true);
    try {
      let firebaseIdToken: string | undefined;
      if (!serverSessionToken && auth.currentUser) {
        try {
          firebaseIdToken = await auth.currentUser.getIdToken();
        } catch {
          // fallback to password confirm if needed
        }
      }

      const resp = await updateTelegramBotToken({
        token: trimmed,
        sessionToken: serverSessionToken,
        firebaseIdToken,
        authUserId: currentUser?.id,
        authPassword: adminConfirmPassword || undefined
      });

      if (!resp.ok) {
        if (resp.requiresAuth) {
          setNeedsPasswordConfirm(true);
        }
        window.dispatchEvent(
          new CustomEvent('app-toast', {
            detail: {
              title: 'Не удалось обновить токен',
              message: resp.error || 'Проверьте токен и права доступа.',
              type: 'error'
            }
          })
        );
        return;
      }

      if (resp.sessionToken) {
        setServerSessionToken?.(resp.sessionToken);
      }

      setNewBotToken('');
      setAdminConfirmPassword('');
      setNeedsPasswordConfirm(false);
      setShowTokenEditor(false);
      setShowTokenChars(false);
      setRecentChats([]);

      setBotStatus({
        configured: Boolean(resp.configured),
        source: resp.source,
        maskedToken: resp.maskedToken,
        bot: resp.bot
      });

      logAction(
        'UPDATE_TELEGRAM_TOKEN',
        `Обновлён токен Telegram-бота (${resp.bot?.username ? `@${resp.bot.username}` : resp.maskedToken || 'новый бот'})`
      );

      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Токен бота обновлён',
            message: resp.bot?.username
              ? `Подключён бот @${resp.bot.username}.`
              : 'Новый токен Telegram-бота сохранён на сервере.',
            type: 'success'
          }
        })
      );
    } finally {
      setIsUpdatingToken(false);
    }
  };

  const handleResetBotToken = async (mode: 'revert_env' | 'clear_all') => {
    setIsUpdatingToken(true);
    try {
      let firebaseIdToken: string | undefined;
      if (!serverSessionToken && auth.currentUser) {
        try {
          firebaseIdToken = await auth.currentUser.getIdToken();
        } catch {}
      }
      const resp = await resetTelegramBotToken({
        mode,
        sessionToken: serverSessionToken,
        firebaseIdToken,
        authUserId: currentUser?.id,
        authPassword: adminConfirmPassword || undefined
      });
      if (!resp.ok) {
        if (resp.requiresAuth) {
          setNeedsPasswordConfirm(true);
          setShowTokenEditor(true);
        }
        window.dispatchEvent(
          new CustomEvent('app-toast', {
            detail: {
              title: 'Не удалось сбросить токен',
              message: resp.error || 'Требуется подтверждение пароля.',
              type: 'error'
            }
          })
        );
        return;
      }
      if (resp.sessionToken) {
        setServerSessionToken?.(resp.sessionToken);
      }
      setAdminConfirmPassword('');
      setNeedsPasswordConfirm(false);
      setRecentChats([]);
      await loadStatus();
      logAction(
        'RESET_TELEGRAM_TOKEN',
        mode === 'clear_all' ? 'Отключён токен Telegram-бота' : 'Сброшен токен из панели к значению переменной окружения'
      );
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: mode === 'clear_all' ? 'Бот отключён' : 'Токен сброшен',
            message:
              mode === 'clear_all'
                ? 'Уведомления в Telegram остановлены.'
                : 'Используется токен из переменной окружения (если задан).',
            type: 'self'
          }
        })
      );
    } finally {
      setIsUpdatingToken(false);
    }
  };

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
          {/* Bot Status Banner & Token Management */}
          <div
            className={`rounded-xl p-4 border space-y-4 ${
              botStatus?.configured && !botStatus?.botError
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                {botStatus?.configured && !botStatus?.botError ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 mt-0.5 shrink-0" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
                )}
                <div className="text-xs space-y-1">
                  {botStatus?.backendUnavailable ? (
                    <>
                      <div className="font-bold text-sm">Серверная часть Telegram не запущена на этом домене</div>
                      {isAppsScriptBackend() ? (
                        <p className="leading-relaxed">
                          Указан адрес Google Apps Script, но он не отвечает корректным JSON. Откройте ваш скрипт в <b>script.google.com</b> → <b>Начать развёртывание</b> → <b>Управление развёртываниями</b> и убедитесь, что в пункте <b>«У кого есть доступ»</b> выбрано <b>«Все» (Anyone)</b>, а в <code>VITE_API_BASE_URL</code> указан URL, заканчивающийся на <code>/exec</code>.
                        </p>
                      ) : (
                        <>
                          <p className="leading-relaxed">
                            Сейчас открыта статическая версия (например, GitHub Pages), где серверный код не выполняется. Чтобы не раскрывать токен бота в браузере, подключите бесплатный прокси через <b>Google Apps Script</b> (или Node-сервер) и укажите его адрес в переменной GitHub <code>VITE_API_BASE_URL</code>.
                          </p>
                        </>
                      )}
                    </>
                  ) : botStatus?.configured && !botStatus?.botError ? (
                    <>
                      <div className="font-bold text-sm">
                        Бот подключен: {botStatus.bot?.username ? `@${botStatus.bot.username}` : 'Активен'}
                        {botStatus.bot?.firstName ? ` (${botStatus.bot.firstName})` : ''}
                      </div>
                      <p className="opacity-90">
                        Активный токен: <code className="font-mono">{botStatus.maskedToken || '••••••'}</code> (
                        {botStatus.source === 'apps_script'
                          ? 'сохранён в Google Apps Script'
                          : botStatus.source === 'panel'
                            ? 'задан в админ-панели'
                            : 'из переменной окружения TELEGRAM_BOT_TOKEN'}
                        ).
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
                        Создайте бота через <b>@BotFather</b> в Telegram, скопируйте токен и вставьте его в форму ниже{isAppsScriptBackend() ? '.' : ' (или задайте TELEGRAM_BOT_TOKEN в Settings → Secrets).'}
                      </p>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {!botStatus?.backendUnavailable && (
                  <button
                    type="button"
                    onClick={() => setShowTokenEditor((p) => !p)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-current/20 text-xs font-semibold hover:bg-gray-50 transition-colors shrink-0"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    {showTokenEditor ? 'Скрыть токен' : botStatus?.configured ? 'Сменить токен' : 'Указать токен'}
                  </button>
                )}
                {(botStatus?.backendUnavailable || isAppsScriptBackend() || Boolean(settings.appsScriptUrl)) && (
                  <button
                    type="button"
                    onClick={() => setShowProxyEditor((p) => !p)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-current/20 text-xs font-semibold hover:bg-gray-50 transition-colors shrink-0"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    {showProxyEditor ? 'Скрыть URL скрипта' : 'URL Google-скрипта'}
                  </button>
                )}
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
            </div>

            {showProxyEditor && (
              <form
                onSubmit={handleConnectAppsScript}
                className="bg-white rounded-lg border border-gray-200 p-4 text-gray-800 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                    <Link2 className="w-4 h-4 text-sky-600" />
                    Подключить прокси через Google Apps Script
                  </div>
                  {Boolean(settings.appsScriptUrl) && (
                    <button
                      type="button"
                      onClick={handleDisconnectAppsScript}
                      disabled={isConnectingProxy}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-gray-600 hover:text-red-600 transition-colors disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Отключить скрипт
                    </button>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
                  <div className="flex-1">
                    <label className="block text-[11px] font-medium text-gray-600 mb-1">
                      URL веб-приложения Google Apps Script (заканчивается на /exec)
                    </label>
                    <input
                      type="url"
                      value={appsScriptUrlInput}
                      onChange={(e) => setAppsScriptUrlInput(e.target.value)}
                      placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs font-mono outline-none focus:border-sky-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isConnectingProxy || !appsScriptUrlInput.trim()}
                    className="py-2 px-4 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors disabled:opacity-50 shrink-0"
                  >
                    {isConnectingProxy ? 'Проверка...' : 'Подключить скрипт'}
                  </button>
                </div>

                <p className="text-[11px] text-gray-500 leading-relaxed">
                  Вставьте URL, полученный в <b>script.google.com</b> при публикации веб-приложения (доступ: <b>«Все» / Anyone</b>). После подключения сразу откроется форма для ввода токена бота.
                </p>
              </form>
            )}

            {showTokenEditor && (
              <form
                onSubmit={handleSaveBotToken}
                className="bg-white rounded-lg border border-gray-200 p-4 text-gray-800 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4 text-sky-600" />
                    {botStatus?.configured ? 'Заменить токен Telegram-бота' : 'Подключить Telegram-бота по токену'}
                  </div>
                  {(botStatus?.source === 'panel' || botStatus?.source === 'apps_script') && (
                    <button
                      type="button"
                      onClick={() => handleResetBotToken(botStatus?.source === 'apps_script' ? 'clear_all' : 'revert_env')}
                      disabled={isUpdatingToken}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-gray-600 hover:text-red-600 transition-colors disabled:opacity-50"
                      title="Сбросить сохранённый токен"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {botStatus?.source === 'apps_script' ? 'Отключить токен' : 'Сбросить токен панели'}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className={needsPasswordConfirm || !hasAuthProof ? 'md:col-span-5' : 'md:col-span-8'}>
                    <label className="block text-[11px] font-medium text-gray-600 mb-1">
                      Новый токен от @BotFather
                    </label>
                    <div className="relative">
                      <input
                        type={showTokenChars ? 'text' : 'password'}
                        value={newBotToken}
                        onChange={(e) => setNewBotToken(e.target.value)}
                        placeholder="123456789:ABCdefGHIjklMNOpqrSTUvwxYZ..."
                        autoComplete="off"
                        className="w-full pl-3 pr-9 py-2 border border-gray-300 rounded-lg text-xs font-mono outline-none focus:border-sky-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowTokenChars((p) => !p)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                        title={showTokenChars ? 'Скрыть' : 'Показать'}
                      >
                        {showTokenChars ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {(needsPasswordConfirm || !hasAuthProof) && (
                    <div className="md:col-span-4">
                      <label className="block text-[11px] font-medium text-gray-600 mb-1">
                        Пароль ({currentUser?.role === 'ceo' ? 'СЕО' : 'администратора'}) для подтверждения
                      </label>
                      <input
                        type="password"
                        value={adminConfirmPassword}
                        onChange={(e) => setAdminConfirmPassword(e.target.value)}
                        placeholder="Введите ваш пароль входа"
                        autoComplete="current-password"
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs outline-none focus:border-sky-500"
                      />
                    </div>
                  )}

                  <div className={needsPasswordConfirm || !hasAuthProof ? 'md:col-span-3' : 'md:col-span-4'}>
                    <button
                      type="submit"
                      disabled={isUpdatingToken || !newBotToken.trim()}
                      className="w-full py-2 px-4 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                    >
                      {isUpdatingToken ? 'Проверка...' : 'Проверить и сохранить'}
                    </button>
                  </div>
                </div>

                <p className="text-[11px] text-gray-500 leading-relaxed">
                  {isAppsScriptBackend()
                    ? 'Токен проверяется через Telegram API и сохраняется в защищённых свойствах вашего Google Apps Script (в браузер не возвращается и не сбрасывается после перезагрузки).'
                    : 'Токен проверяется сервером через Telegram API и хранится только в оперативной памяти сервера (в браузер не возвращается). После перезапуска сервера по умолчанию снова берётся переменная окружения TELEGRAM_BOT_TOKEN из Settings → Secrets.'}
                </p>
              </form>
            )}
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
