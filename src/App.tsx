/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { db, auth, appId } from './firebase';
import { collection, onSnapshot, doc, setDoc, addDoc, updateDoc, deleteDoc, query, orderBy, limit } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { AppContext } from './context/AppContext';
import { GLOBAL_HOLIDAYS, CURRENT_YEAR, setGlobalHolidays } from './lib/constants';
import { parseDateLocalObj, formatShortName } from './lib/utils';
import {
  DEFAULT_TELEGRAM_SETTINGS,
  TelegramSettings,
  fetchTelegramStatus,
  processUpcomingTelegramReminders,
  sendTelegramDecisionNotification,
  sendTelegramSubmitNotification,
  setRuntimeAppsScriptUrl
} from './lib/telegram';
import { BrandingSettings, DEFAULT_BRANDING_SETTINGS, mergeBrandingSettings } from './lib/branding';
import { Header } from './components/Header';
import { LoginScreen } from './components/LoginScreen';
import { UserView } from './components/UserView';
import { AdminDashboard } from './components/AdminDashboard';
import { VacationRequestsTab } from './components/VacationRequestsTab';
import { ManagerAnalyticsPage } from './components/ManagerAnalyticsPage';
import { TeamStatusBoard } from './components/TeamStatusBoard';
import { OfflineIndicator } from './components/OfflineIndicator';
import { Calendar, ClipboardCheck, PieChart, Settings } from 'lucide-react';
import emailjs from '@emailjs/browser';

const SESSION_KEY = 'res_vacation_session_v1';
const WINDOW_NAME_PREFIX = 'RES_VAC_SESSION:';

type ManagerTab = 'calendar' | 'requests' | 'analytics';

interface PersistedSession {
  userId: string;
  user?: any;
  isCeoAdminView?: boolean;
  managerTab?: ManagerTab;
  showManagerAnalytics?: boolean;
  viewMode?: string;
}

const sanitizeUserForSession = (u: any) => {
  if (!u) return null;
  const { password, ...safeUser } = u;
  return safeUser;
};

const readSession = (): PersistedSession | null => {
  try {
    const rawLocal = localStorage.getItem(SESSION_KEY);
    if (rawLocal) return JSON.parse(rawLocal);
  } catch {}
  try {
    const rawSess = sessionStorage.getItem(SESSION_KEY);
    if (rawSess) return JSON.parse(rawSess);
  } catch {}
  try {
    if (typeof window !== 'undefined' && window.name && window.name.startsWith(WINDOW_NAME_PREFIX)) {
      return JSON.parse(window.name.slice(WINDOW_NAME_PREFIX.length));
    }
  } catch {}
  try {
    const legacyId = localStorage.getItem('savedUserId');
    if (legacyId) return { userId: legacyId };
  } catch {}
  return null;
};

const writeSession = (patch: Partial<PersistedSession>) => {
  const existing = readSession() || { userId: '' };
  const next: PersistedSession = {
    ...existing,
    ...patch,
    user: patch.user !== undefined ? sanitizeUserForSession(patch.user) : existing.user,
  };
  if (!next.userId && next.user?.id) {
    next.userId = next.user.id.toString();
  }
  const serialized = JSON.stringify(next);
  try {
    localStorage.setItem(SESSION_KEY, serialized);
    if (next.userId) localStorage.setItem('savedUserId', next.userId);
  } catch {}
  try {
    sessionStorage.setItem(SESSION_KEY, serialized);
  } catch {}
  try {
    if (typeof window !== 'undefined') {
      window.name = WINDOW_NAME_PREFIX + serialized;
    }
  } catch {}
};

const clearSession = () => {
  try {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem('savedUserId');
  } catch {}
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {}
  try {
    if (typeof window !== 'undefined' && window.name?.startsWith(WINDOW_NAME_PREFIX)) {
      window.name = '';
    }
  } catch {}
};

export default function App() {
  const initialSession = useMemo(() => readSession(), []);

  const [currentUser, setCurrentUser] = useState<any>(() => initialSession?.user || null);
  const [users, setUsers] = useState<any[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [deptDocs, setDeptDocs] = useState<any[]>([]);
  const [vacations, setVacations] = useState<any[]>([]);
  const [holidays, setHolidays] = useState<any>(GLOBAL_HOLIDAYS);
  const [authSettings, setAuthSettings] = useState<any>({ password: true, google: false, yandex: false });
  const [emailTemplates, setEmailTemplates] = useState<any>({
    rejectionSubject: 'Заявка на отпуск отклонена',
    rejectionMessage: 'Здравствуйте, {{name}}. Ваша заявка на отпуск с {{startDate}} по {{endDate}} была отклонена руководителем.',
    rejectionCc: '',
    reminderSubject: 'Скоро отпуск у сотрудника',
    reminderMessage: 'Через 7 дней у сотрудника {{name}} начнется отпуск с {{startDate}} по {{endDate}}.',
    reminderCc: '',
    downloadPopupMessage: '{{name}}, распечатай скачанное заявление, подпиши и отправь скан на почту buh@test.ru'
  });
  const [telegramSettings, setTelegramSettings] = useState<TelegramSettings>(DEFAULT_TELEGRAM_SETTINGS);
  const [brandingSettings, setBrandingSettings] = useState<BrandingSettings>(DEFAULT_BRANDING_SETTINGS);
  const [serverSessionToken, setServerSessionToken] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [isReady, setIsReady] = useState<boolean>(() => Boolean(initialSession?.user));
  const [usersLoaded, setUsersLoaded] = useState<boolean>(false);

  const [currentMonthDate, setCurrentMonthDate] = useState(new Date(CURRENT_YEAR, new Date().getMonth(), 1));
  const [viewMode, setViewMode] = useState<string>(() => initialSession?.viewMode || 'month');
  const [managerTab, setManagerTab] = useState<ManagerTab>(() => {
    if (initialSession?.managerTab) return initialSession.managerTab;
    return initialSession?.showManagerAnalytics ? 'analytics' : 'calendar';
  });
  const [isCeoAdminView, setIsCeoAdminView] = useState<boolean>(() => Boolean(initialSession?.isCeoAdminView));

  const statusUrlParams = useMemo(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const hash = (window.location.hash || '').toLowerCase();
      const view = (sp.get('view') || sp.get('mode') || '').toLowerCase();
      const active = view === 'status' || view === 'board' || hash === '#status' || hash === '#board';
      return {
        active,
        dept: sp.get('dept') || 'ALL',
        tv: sp.get('tv') === '1',
        theme: (sp.get('theme') === 'dark' ? 'dark' : sp.get('theme') === 'light' ? 'light' : undefined) as
          | 'light'
          | 'dark'
          | undefined
      };
    } catch {
      return { active: false, dept: 'ALL', tv: false, theme: undefined };
    }
  }, []);

  const [isStatusBoardMode, setIsStatusBoardMode] = useState<boolean>(() => statusUrlParams.active);

  const openStatusBoard = useCallback(() => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('view', 'status');
      window.history.replaceState({}, '', url.toString());
    } catch {}
    setIsStatusBoardMode(true);
  }, []);

  const closeStatusBoard = useCallback(() => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('view');
      url.searchParams.delete('mode');
      url.searchParams.delete('dept');
      url.searchParams.delete('tv');
      url.searchParams.delete('theme');
      if (url.hash === '#status' || url.hash === '#board') url.hash = '';
      window.history.replaceState({}, '', url.toString());
    } catch {}
    setIsStatusBoardMode(false);
  }, []);

  const notifiedVacationsRef = useRef<Set<string>>(new Set());
  const telegramInFlightRef = useRef<Set<string>>(new Set());

  // Persist navigation state for active logged-in sessions
  useEffect(() => {
    if (currentUser) {
      writeSession({
        userId: currentUser.id.toString(),
        user: currentUser,
        isCeoAdminView,
        managerTab,
        viewMode,
      });
    }
  }, [currentUser, isCeoAdminView, managerTab, viewMode]);

  const pendingApprovalsCount = useMemo(() => {
    if (!currentUser || (currentUser.role !== 'manager' && currentUser.role !== 'ceo')) return 0;
    return vacations.filter((v: any) => {
      if (v.status !== 'pending') return false;
      const reqUser = users.find((u: any) => u.id === v.userId);
      if (!reqUser || reqUser.id === currentUser.id) return false;
      if (currentUser.role === 'ceo') {
        return (
          reqUser.role === 'manager' ||
          (reqUser.role === 'employee' &&
            !users.some((u: any) => u.department === reqUser.department && u.role === 'manager'))
        );
      }
      if (currentUser.role === 'manager') {
        return reqUser.department === currentUser.department && reqUser.role === 'employee';
      }
      return false;
    }).length;
  }, [currentUser, vacations, users]);

  // Core Firestore listeners (excluding heavy auditLogs for non-admin sessions)
  useEffect(() => {
    const unsubUsers = onSnapshot(collection(db, 'artifacts', appId, 'public', 'data', 'users'), 
      (snap) => {
        setUsers(snap.docs.map(d => ({ ...d.data(), _docId: d.id })));
        setUsersLoaded(true);
      },
      (err) => {
        console.error("Users snapshot error:", err);
        setUsersLoaded(true);
      }
    );

    const unsubDepts = onSnapshot(collection(db, 'artifacts', appId, 'public', 'data', 'departments'), 
      (snap) => {
        const docs: any[] = snap.docs.map(d => ({ ...d.data(), id: d.id }));
        const uniqueNames = new Set();
        const duplicates: any[] = [];
        docs.forEach((d: any) => {
          const name = (d.name || '').trim();
          if (uniqueNames.has(name.toLowerCase())) duplicates.push(d);
          else uniqueNames.add(name.toLowerCase());
        });
        
        if (duplicates.length > 0 && auth.currentUser) {
          duplicates.forEach(async (d) => {
            try {
              await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'departments', d.id));
            } catch (e) { console.error("Failed to delete duplicate dept:", e); }
          });
        }
        
        const uniqueDocs = docs.filter(d => !duplicates.includes(d));
        setDeptDocs(uniqueDocs); 
        setDepartments(uniqueDocs.map((d: any) => d.name));
      },
      (err) => console.error("Departments snapshot error:", err)
    );

    const unsubVacs = onSnapshot(collection(db, 'artifacts', appId, 'public', 'data', 'vacations'), 
      (snap) => setVacations(snap.docs.map(d => ({ ...d.data(), _docId: d.id }))),
      (err) => console.error("Vacations snapshot error:", err)
    );

    const unsubHolidays = onSnapshot(doc(db, 'artifacts', appId, 'public', 'data', 'settings', 'holidays'), 
      (snap) => { 
        if (snap.exists()) {
          const data = snap.data();
          setHolidays(data);
          setGlobalHolidays(data);
        }
      },
      (err) => console.error("Holidays snapshot error:", err)
    );

    const unsubAuth = onSnapshot(doc(db, 'artifacts', appId, 'public', 'data', 'settings', 'auth'), 
      (snap) => { if (snap.exists()) setAuthSettings(snap.data()); },
      (err) => console.error("Auth settings snapshot error:", err)
    );

    const unsubEmailTpls = onSnapshot(doc(db, 'artifacts', appId, 'public', 'data', 'settings', 'email_templates'), 
      (snap) => { if (snap.exists()) setEmailTemplates(snap.data()); },
      (err) => console.error("Email templates snapshot error:", err)
    );

    const unsubTelegram = onSnapshot(doc(db, 'artifacts', appId, 'public', 'data', 'settings', 'telegram'),
      (snap) => {
        if (snap.exists()) {
          const merged = { ...DEFAULT_TELEGRAM_SETTINGS, ...snap.data() };
          setRuntimeAppsScriptUrl(merged.appsScriptUrl);
          setTelegramSettings(merged);
        }
      },
      (err) => console.error("Telegram settings snapshot error:", err)
    );

    const unsubBranding = onSnapshot(doc(db, 'artifacts', appId, 'public', 'data', 'settings', 'branding'),
      (snap) => {
        if (snap.exists()) {
          setBrandingSettings(mergeBrandingSettings(snap.data() as Partial<BrandingSettings>));
        } else {
          setBrandingSettings(DEFAULT_BRANDING_SETTINGS);
        }
      },
      (err) => console.error("Branding settings snapshot error:", err)
    );

    const unsubFirebase = onAuthStateChanged(auth, () => {
      setIsReady(true);
    });

    return () => {
      unsubUsers();
      unsubDepts();
      unsubVacs();
      unsubHolidays();
      unsubAuth();
      unsubEmailTpls();
      unsubTelegram();
      unsubBranding();
      unsubFirebase();
    };
  }, []);

  // Sync browser tab title and theme-color with branding settings
  useEffect(() => {
    const merged = mergeBrandingSettings(brandingSettings);
    document.title = merged.appName;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', merged.accentColor);
    }
  }, [brandingSettings]);

  // Subscribe to audit_logs ONLY when Admin panel is active (avoids global re-renders on every action)
  const isAdminPanelActive = currentUser?.role === 'admin' || (currentUser?.role === 'ceo' && isCeoAdminView);
  useEffect(() => {
    if (!isAdminPanelActive) {
      setAuditLogs([]);
      return;
    }
    const auditQuery = query(
      collection(db, 'artifacts', appId, 'public', 'data', 'audit_logs'),
      orderBy('timestamp', 'desc'),
      limit(200)
    );
    const unsubAudit = onSnapshot(
      auditQuery,
      (snap) => setAuditLogs(snap.docs.map(d => ({ ...d.data(), _docId: d.id }))),
      (err) => console.error("Audit logs snapshot error:", err)
    );
    return () => unsubAudit();
  }, [isAdminPanelActive]);

  // Keep parent iframe height synchronized when switching tabs/screens (prevents empty space at bottom)
  useEffect(() => {
    const parentIFrame = (window as any).parentIFrame;
    if (parentIFrame && typeof parentIFrame.size === 'function') {
      const t1 = window.setTimeout(() => parentIFrame.size(), 50);
      const t2 = window.setTimeout(() => parentIFrame.size(), 250);
      return () => {
        window.clearTimeout(t1);
        window.clearTimeout(t2);
      };
    }
  }, [currentUser?.id, isCeoAdminView, managerTab, vacations.length, users.length]);

  // 7-day vacation reminder (guarded per session so it doesn't spam on snapshots)
  useEffect(() => {
    if (!isReady || vacations.length === 0 || users.length === 0) return;
    
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    vacations.forEach(async (v) => {
      const key = v._docId || String(v.id);
      if (v.status === 'approved' && !v.notified7Days && !notifiedVacationsRef.current.has(key)) {
        const startDate = new Date(v.startDate);
        startDate.setHours(0, 0, 0, 0);
        
        const diffDays = Math.ceil((startDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
        
        if (diffDays <= 7 && diffDays > 0) {
          const emp = users.find(u => u.id === v.userId);
          if (emp) {
            const manager = users.find(u => u.department === emp.department && u.role === 'manager');
            if (manager) {
              notifiedVacationsRef.current.add(key);

              window.dispatchEvent(new CustomEvent('app-toast', { 
                detail: { 
                  title: 'Уведомление руководителю', 
                  message: `Отправлено письмо руководителю: Через 7 дней у сотрудника ${formatShortName(emp.name)} начнется отпуск.`, 
                  type: 'email' 
                } 
              }));
              
              const subject = emailTemplates.reminderSubject || 'Скоро отпуск у сотрудника';
              let message = emailTemplates.reminderMessage || 'Через 7 дней у сотрудника {{name}} начнется отпуск с {{startDate}} по {{endDate}}.';
              message = message.replace(/{{name}}/g, formatShortName(emp.name)).replace(/{{startDate}}/g, new Date(v.startDate).toLocaleDateString()).replace(/{{endDate}}/g, new Date(v.endDate).toLocaleDateString());

              emailjs.send(
                'service_0rphyiq', 
                'template_ledfu5o', 
                { 
                  to_email: manager.email,
                  to_name: formatShortName(manager.name),
                  cc_emails: emailTemplates.reminderCc || '',
                  subject: subject,
                  message: message
                }, 
                '5Q8hmgz0oZzkUr87Z'
              ).catch((e: any) => {
                console.error(e);
                window.dispatchEvent(new CustomEvent('app-toast', { 
                  detail: { 
                    title: 'Ошибка отправки письма', 
                    message: `EmailJS: ${e.text || e.message || 'Проверьте Service ID и настройки.'}`, 
                    type: 'error' 
                  } 
                }));
              });
              
              if (v._docId && auth.currentUser) {
                try {
                  await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'vacations', v._docId), { ...v, notified7Days: true });
                } catch (e) { console.error("Failed to update vacation notification status:", e); }
              }
            }
          }
        }
      }
    });
  }, [vacations, users, isReady, emailTemplates]);

  // Automatic Telegram upcoming vacation reminders (employee / manager / replacement / HR chat)
  useEffect(() => {
    if (!isReady || !usersLoaded || !currentUser || !telegramSettings.enabled) return;
    if (vacations.length === 0 || users.length === 0) return;
    if (currentUser.role !== 'admin' && currentUser.role !== 'ceo' && currentUser.role !== 'manager') return;

    let cancelled = false;
    const runReminders = async () => {
      const status = await fetchTelegramStatus();
      if (cancelled || !status.configured || status.botError || status.trigger?.installed) return;

      await processUpcomingTelegramReminders({
        vacations,
        users,
        holidays,
        settings: telegramSettings,
        inFlightKeys: telegramInFlightRef.current,
        onMarkSent: async (vac, personalMilestones, teamMilestones) => {
          if (!vac._docId) return;
          const now = Date.now();
          const patch: Record<string, any> = {};
          if (personalMilestones.length > 0) {
            const nextMap: Record<string, number> = { ...(vac.telegramNotified || {}) };
            personalMilestones.forEach((m) => {
              nextMap[String(m)] = now;
            });
            patch.telegramNotified = nextMap;
          }
          if (teamMilestones.length > 0) {
            const nextTeamMap: Record<string, number> = { ...(vac.telegramTeamNotified || {}) };
            teamMilestones.forEach((m) => {
              nextTeamMap[String(m)] = now;
            });
            patch.telegramTeamNotified = nextTeamMap;
          }
          if (Object.keys(patch).length > 0) {
            await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'vacations', vac._docId), patch);
          }
        }
      });
    };

    runReminders().catch((err) => console.error('Telegram reminder scheduler error:', err));
    return () => {
      cancelled = true;
    };
  }, [vacations, users, holidays, telegramSettings, isReady, usersLoaded, currentUser]);

  // Synchronize currentUser with Firestore users collection without triggering needless renders
  useEffect(() => {
    if (!usersLoaded || users.length === 0) return;

    const session = readSession();
    const savedUserId = session?.userId;

    if (currentUser) {
      const matched = users.find(u => u.id === currentUser.id);
      if (matched) {
        const { password: _p1, ...safeMatched } = matched;
        const { password: _p2, ...safeCurrent } = currentUser;
        if (JSON.stringify(safeMatched) !== JSON.stringify(safeCurrent)) {
          setCurrentUser(matched);
        }
      }
    } else if (auth.currentUser) {
      const matchedUser = users.find(u => u.email === auth.currentUser?.email);
      if (matchedUser) {
        setCurrentUser(matchedUser);
        writeSession({ userId: matchedUser.id.toString(), user: matchedUser });
      }
    } else if (savedUserId) {
      const matchedUser = users.find(u => u.id.toString() === savedUserId);
      if (matchedUser) {
        setCurrentUser(matchedUser);
        writeSession({ userId: matchedUser.id.toString(), user: matchedUser });
      } else {
        clearSession();
      }
    }
  }, [users, usersLoaded]);

  const logAction = useCallback(async (type: string, details: string, targetId?: string, previousData?: any, newData?: any) => {
    try {
      await addDoc(collection(db, 'artifacts', appId, 'public', 'data', 'audit_logs'), {
        timestamp: Date.now(), userId: currentUser?.id || 'system', userName: currentUser?.name || 'System',
        type, details, targetId: targetId || null, previousData: previousData || null, newData: newData || null, reverted: false
      });
    } catch (e) { console.error("Audit log error:", e); }
  }, [currentUser?.id, currentUser?.name]);

  const handleAddVacation = useCallback(async (vacation: any) => {
    const docRef = await addDoc(collection(db, 'artifacts', appId, 'public', 'data', 'vacations'), { ...vacation, id: Date.now() });
    const startStr = parseDateLocalObj(vacation.startDate).toLocaleDateString();
    const endStr = parseDateLocalObj(vacation.endDate).toLocaleDateString();
    logAction('CREATE_VACATION', `Создана заявка на отпуск (${vacation.status}) с ${startStr} по ${endStr}`, docRef.id, null, { ...vacation, id: Date.now(), _docId: docRef.id });

    if (vacation.status === 'pending' && telegramSettings.enabled) {
      const emp = users.find(u => u.id === vacation.userId);
      sendTelegramSubmitNotification({
        vacation,
        employee: emp,
        users,
        holidays,
        settings: telegramSettings
      }).catch((e) => console.error('Telegram submit notification error:', e));
    }
  }, [logAction, telegramSettings, users, holidays]);

  const handleUpdateVacation = useCallback(async (vacation: any) => {
    if (!vacation._docId) return;
    const oldVac = vacations.find(v => v._docId === vacation._docId);
    const {
      _docId,
      user: _transientUser,
      emp: _transientEmp,
      replacement: _transientReplacement,
      analysis: _transientAnalysis,
      billableDays: _transientBillableDays,
      ...cleanVacation
    } = vacation;
    if (currentUser?.role === 'employee' && oldVac?.status === 'approved' && cleanVacation.status === 'cancelled') {
      return;
    }
    await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'vacations', _docId), cleanVacation);
    if (cleanVacation.status === 'cancelled' && oldVac?.status !== 'cancelled') {
      const empName = formatShortName(users.find(u => u.id === cleanVacation.userId)?.name) || 'Сотрудник';
      const startStr = parseDateLocalObj(cleanVacation.startDate).toLocaleDateString();
      const endStr = parseDateLocalObj(cleanVacation.endDate).toLocaleDateString();
      logAction(
        'CANCEL_VACATION',
        `Отменен согласованный отпуск (${empName}) с ${startStr} по ${endStr}${cleanVacation.cancelReason ? ` — ${cleanVacation.cancelReason}` : ''}`,
        _docId,
        oldVac,
        { ...cleanVacation, _docId }
      );
    } else if (cleanVacation.status === 'pending' && oldVac?.status === 'approved') {
      const empName = formatShortName(users.find(u => u.id === cleanVacation.userId)?.name) || 'Сотрудник';
      const startStr = parseDateLocalObj(cleanVacation.startDate).toLocaleDateString();
      const endStr = parseDateLocalObj(cleanVacation.endDate).toLocaleDateString();
      logAction(
        'UNAPPROVE_VACATION',
        `Отменено согласование отпуска (${empName}) с ${startStr} по ${endStr} — возвращено в статус «На согласовании»`,
        _docId,
        oldVac,
        { ...cleanVacation, _docId }
      );
    } else {
      logAction('UPDATE_VACATION', `Обновлена заявка на отпуск (статус: ${cleanVacation.status})`, _docId, oldVac, { ...cleanVacation, _docId });
    }

    if (telegramSettings.enabled && oldVac?.status !== cleanVacation.status) {
      const emp = users.find(u => u.id === cleanVacation.userId);
      if (cleanVacation.status === 'pending' && oldVac?.status !== 'approved') {
        sendTelegramSubmitNotification({
          vacation: cleanVacation,
          employee: emp,
          users,
          holidays,
          settings: telegramSettings
        }).catch((e) => console.error('Telegram submit notification error:', e));
      } else if (
        cleanVacation.status === 'approved' ||
        cleanVacation.status === 'rejected' ||
        cleanVacation.status === 'cancelled'
      ) {
        sendTelegramDecisionNotification({
          status: cleanVacation.status,
          vacation: cleanVacation,
          employee: emp,
          users,
          holidays,
          settings: telegramSettings,
          reason: cleanVacation.cancelReason
        }).catch((e) => console.error('Telegram decision notification error:', e));
      }
    }
  }, [vacations, users, currentUser?.role, logAction, telegramSettings, holidays]);

  const handleDeleteVacation = useCallback(async (id: number) => {
    const vac = vacations.find(v => v.id === id);
    if (vac && vac._docId) {
      if (currentUser?.role === 'employee' && vac.status === 'approved') return;
      await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'vacations', vac._docId));
      logAction('DELETE_VACATION', `Удалена заявка на отпуск`, vac._docId, vac);
    }
  }, [vacations, currentUser?.role, logAction]);

  const updateEmailTemplates = useCallback(async (newTemplates: any) => {
    await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'settings', 'email_templates'), newTemplates);
  }, []);

  const updateTelegramSettings = useCallback(async (newSettings: TelegramSettings) => {
    await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'settings', 'telegram'), newSettings);
  }, []);

  const updateBrandingSettings = useCallback(async (newBranding: BrandingSettings) => {
    await setDoc(
      doc(db, 'artifacts', appId, 'public', 'data', 'settings', 'branding'),
      mergeBrandingSettings(newBranding)
    );
  }, []);

  const calendarProps = useMemo(() => ({
    currentMonthDate,
    setCurrentMonthDate,
    onPrev: () => setCurrentMonthDate(new Date(currentMonthDate.getFullYear(), currentMonthDate.getMonth() - (viewMode === 'year' ? 12 : viewMode === 'quarter' ? 3 : 1), 1)),
    onNext: () => setCurrentMonthDate(new Date(currentMonthDate.getFullYear(), currentMonthDate.getMonth() + (viewMode === 'year' ? 12 : viewMode === 'quarter' ? 3 : 1), 1)),
    onPrevYear: () => setCurrentMonthDate(new Date(currentMonthDate.getFullYear() - 1, currentMonthDate.getMonth(), 1)),
    onNextYear: () => setCurrentMonthDate(new Date(currentMonthDate.getFullYear() + 1, currentMonthDate.getMonth(), 1)),
    viewMode,
    setViewMode
  }), [currentMonthDate, viewMode]);

  const loginContextValue = useMemo(
    () => ({ users, authSettings, brandingSettings }),
    [users, authSettings, brandingSettings]
  );

  const statusBoardContextValue = useMemo(
    () => ({ users, departments, vacations, holidays, brandingSettings }),
    [users, departments, vacations, holidays, brandingSettings]
  );

  const appContextValue = useMemo(() => ({
    currentUser,
    users,
    departments,
    deptDocs,
    vacations,
    holidays,
    authSettings,
    auditLogs,
    logAction,
    emailTemplates,
    updateEmailTemplates,
    telegramSettings,
    updateTelegramSettings,
    brandingSettings,
    updateBrandingSettings,
    serverSessionToken,
    setServerSessionToken
  }), [
    currentUser,
    users,
    departments,
    deptDocs,
    vacations,
    holidays,
    authSettings,
    auditLogs,
    logAction,
    emailTemplates,
    updateEmailTemplates,
    telegramSettings,
    updateTelegramSettings,
    brandingSettings,
    updateBrandingSettings,
    serverSessionToken
  ]);

  // Wait for users if a savedUserId exists without cached user object, so LoginScreen doesn't flash
  const waitingForSavedSession = !currentUser && Boolean(initialSession?.userId) && !usersLoaded;

  if (!isReady || (!isStatusBoardMode && waitingForSavedSession)) {
    return (
      <div className="min-h-[540px] flex items-center justify-center bg-gray-50">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  if (isStatusBoardMode) {
    return (
      <AppContext.Provider value={statusBoardContextValue}>
        <TeamStatusBoard
          onExit={closeStatusBoard}
          initialDept={statusUrlParams.dept}
          initialTvMode={statusUrlParams.tv}
          initialTheme={statusUrlParams.theme}
        />
        <OfflineIndicator />
      </AppContext.Provider>
    );
  }

  if (!currentUser) {
    return (
      <AppContext.Provider value={loginContextValue}>
        <LoginScreen
          onLogin={(user: any, serverToken?: string | null) => {
            writeSession({
              userId: user.id.toString(),
              user,
              isCeoAdminView: false,
              managerTab: 'calendar',
            });
            setServerSessionToken(serverToken || null);
            setManagerTab('calendar');
            setCurrentUser(user);
          }}
        />
        <OfflineIndicator />
      </AppContext.Provider>
    );
  }

  return (
    <AppContext.Provider value={appContextValue}>
      <div className="min-h-[540px] bg-gray-50/50 font-sans text-gray-900 pb-8">
        <Header
          onLogout={() => {
            auth.signOut();
            clearSession();
            setServerSessionToken(null);
            setIsCeoAdminView(false);
            setManagerTab('calendar');
            setCurrentUser(null);
          }}
          isCeoAdminView={isCeoAdminView}
          onToggleCeoAdmin={() => {
            setIsCeoAdminView((prev) => !prev);
            setManagerTab('calendar');
          }}
          onOpenStatusBoard={openStatusBoard}
        />
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {isAdminPanelActive ? (
            <AdminDashboard
              onBackToCeo={currentUser.role === 'ceo' ? () => setIsCeoAdminView(false) : undefined}
              onUpdateVacation={handleUpdateVacation}
            />
          ) : (
            <>
              {(currentUser.role === 'manager' || currentUser.role === 'ceo') && (
                <div className="mb-6 flex flex-wrap justify-between items-center gap-3 bg-white p-4 rounded-xl shadow-sm border border-gray-200">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-indigo-100 flex items-center justify-center text-indigo-600 font-bold">
                      {currentUser.role === 'ceo' ? 'CEO' : 'RUK'}
                    </div>
                    <div>
                      <h2 className="font-bold text-gray-800">Панель руководителя</h2>
                      <p className="text-xs text-gray-500">Управление отделом, график и проверка заявок</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="flex items-center gap-1 p-1 bg-gray-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setManagerTab('calendar')}
                        className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          managerTab === 'calendar'
                            ? 'bg-white text-gray-900 shadow-2xs'
                            : 'text-gray-600 hover:text-gray-900'
                        }`}
                      >
                        <Calendar className="w-4 h-4" />
                        График отпусков
                      </button>
                      <button
                        type="button"
                        onClick={() => setManagerTab('requests')}
                        className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                          managerTab === 'requests'
                            ? 'bg-white text-blue-700 shadow-2xs'
                            : 'text-gray-600 hover:text-gray-900'
                        }`}
                      >
                        <ClipboardCheck className="w-4 h-4" />
                        Заявки на отпуск{pendingApprovalsCount > 0 ? ` (${pendingApprovalsCount})` : ''}
                      </button>
                      <button
                        type="button"
                        onClick={() => setManagerTab('analytics')}
                        className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          managerTab === 'analytics'
                            ? 'bg-white text-indigo-700 shadow-2xs'
                            : 'text-gray-600 hover:text-gray-900'
                        }`}
                      >
                        <PieChart className="w-4 h-4" />
                        Аналитика отдела
                      </button>
                    </div>
                    {currentUser.role === 'ceo' && (
                      <button
                        onClick={() => {
                          setManagerTab('calendar');
                          setIsCeoAdminView(true);
                        }}
                        className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 shadow-sm transition-colors whitespace-nowrap shrink-0"
                        title="Быстрый переход в панель администратора без ввода пароля"
                      >
                        <Settings className="w-4 h-4" /> Админ-панель
                      </button>
                    )}
                  </div>
                </div>
              )}
              {(currentUser.role === 'manager' || currentUser.role === 'ceo') && managerTab === 'requests' ? (
                <VacationRequestsTab onUpdateVacation={handleUpdateVacation} />
              ) : (currentUser.role === 'manager' || currentUser.role === 'ceo') && managerTab === 'analytics' ? (
                <ManagerAnalyticsPage onBack={() => setManagerTab('calendar')} />
              ) : (
                <>
                  {(currentUser.role === 'manager' || currentUser.role === 'ceo') && pendingApprovalsCount > 0 && (
                    <div className="mb-6 bg-amber-50 border border-amber-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="text-sm text-amber-900 font-medium tabular-nums">
                        Ожидают проверки: <b>{pendingApprovalsCount}</b> {pendingApprovalsCount === 1 ? 'заявка' : pendingApprovalsCount < 5 ? 'заявки' : 'заявок'} на отпуск — с проверкой пересечений и рисков.
                      </div>
                      <button
                        type="button"
                        onClick={() => setManagerTab('requests')}
                        className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                      >
                        Открыть «Заявки на отпуск»
                      </button>
                    </div>
                  )}
                  <UserView
                    onAdd={handleAddVacation}
                    onUpdate={handleUpdateVacation}
                    onDel={handleDeleteVacation}
                    calendarProps={calendarProps}
                  />
                </>
              )}
            </>
          )}
        </main>
        <OfflineIndicator />
      </div>
    </AppContext.Provider>
  );
}
