import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Users,
  Palmtree,
  RotateCcw,
  Clock,
  ArrowRightLeft,
  Maximize2,
  Minimize2,
  Sun,
  Moon,
  Copy,
  Check,
  ArrowLeft,
  Building2,
  UserCheck
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { countBillableDays, formatShortName, isWeekend, parseDateLocalObj } from '../lib/utils';
import { getContrastTextColor, mergeBrandingSettings } from '../lib/branding';

interface TeamStatusBoardProps {
  onExit: () => void;
  initialDept?: string;
  initialTvMode?: boolean;
  initialTheme?: 'light' | 'dark';
}

const getFirstWorkingDayAfter = (endDateStr: string, holidays: any): Date => {
  const d = parseDateLocalObj(endDateStr);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 1);
  let guard = 0;
  while (isWeekend(d, holidays) && guard < 30) {
    d.setDate(d.getDate() + 1);
    guard += 1;
  }
  return d;
};

const formatDayMonth = (d: Date): string =>
  d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace(/\.$/, '');

const formatShortDate = (d: Date): string =>
  d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });

const formatRelativeDays = (diffDays: number): string => {
  if (diffDays <= 0) return 'сегодня';
  if (diffDays === 1) return 'завтра';
  if (diffDays === 2) return 'послезавтра';
  return `через ${diffDays} дн.`;
};

const buildStatusUrl = (dept: string, theme: 'light' | 'dark', tv: boolean) => {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('view', 'status');
  if (dept && dept !== 'ALL') url.searchParams.set('dept', dept);
  if (theme === 'dark') url.searchParams.set('theme', 'dark');
  if (tv) url.searchParams.set('tv', '1');
  return url.toString();
};

export const TeamStatusBoard: React.FC<TeamStatusBoardProps> = ({
  onExit,
  initialDept = 'ALL',
  initialTvMode = false,
  initialTheme
}) => {
  const { users, departments, vacations, holidays, brandingSettings } = useAppContext();
  const branding = useMemo(() => mergeBrandingSettings(brandingSettings), [brandingSettings]);
  const accentTextColor = getContrastTextColor(branding.accentColor);

  const [now, setNow] = useState<Date>(() => new Date());
  const [selectedDept, setSelectedDept] = useState<string>(initialDept || 'ALL');
  const [isTvMode, setIsTvMode] = useState<boolean>(initialTvMode);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (initialTheme === 'dark' || initialTheme === 'light') return initialTheme;
    try {
      const saved = localStorage.getItem('res_status_board_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {}
    return 'light';
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next = prev === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem('res_status_board_theme', next);
      } catch {}
      return next;
    });
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
        setIsTvMode(true);
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
        setIsTvMode(false);
      } else {
        setIsTvMode((prev) => !prev);
      }
    } catch {
      setIsTvMode((prev) => !prev);
    }
  };

  const handleCopyLink = async () => {
    const link = buildStatusUrl(selectedDept, theme, isTvMode);
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors inside restricted iframes
    }
  };

  const isDark = theme === 'dark';

  const boardData = useMemo(() => {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayMs = today.getTime();
    const dayMs = 86_400_000;

    const visibleEmployees = (users || []).filter((u: any) => {
      if (!u || u.role === 'admin') return false;
      if (selectedDept !== 'ALL' && u.department !== selectedDept) return false;
      return true;
    });

    const userById = new Map<string, any>();
    (users || []).forEach((u: any) => {
      if (u && u.id !== undefined) userById.set(String(u.id), u);
    });

    const visibleIds = new Set(visibleEmployees.map((u: any) => String(u.id)));
    const approvedVacs = (vacations || []).filter(
      (v: any) => v && v.status === 'approved' && v.startDate && v.endDate && visibleIds.has(String(v.userId))
    );

    const activeNow: any[] = [];
    const activeUserIds = new Set<string>();
    const returningSoon: any[] = [];
    const upcoming: any[] = [];

    approvedVacs.forEach((v: any) => {
      const emp = userById.get(String(v.userId));
      if (!emp) return;

      const startObj = parseDateLocalObj(v.startDate);
      startObj.setHours(0, 0, 0, 0);
      const endObj = parseDateLocalObj(v.endDate);
      endObj.setHours(0, 0, 0, 0);

      const startMs = startObj.getTime();
      const endMs = endObj.getTime();
      const replacement = v.replacementId ? userById.get(String(v.replacementId)) : null;
      const returnDate = getFirstWorkingDayAfter(v.endDate, holidays);
      const billableDays = countBillableDays(v.startDate, v.endDate, holidays);
      const calendarTotal = Math.max(1, Math.round((endMs - startMs) / dayMs) + 1);

      const entry = {
        id: v._docId || `${v.userId}-${v.startDate}`,
        employee: emp,
        replacement,
        startObj,
        endObj,
        returnDate,
        billableDays,
        calendarTotal
      };

      if (todayMs >= startMs && todayMs <= endMs) {
        const currentDay = Math.min(calendarTotal, Math.round((todayMs - startMs) / dayMs) + 1);
        const daysLeftToEnd = Math.round((endMs - todayMs) / dayMs);
        const daysUntilReturn = Math.round((returnDate.getTime() - todayMs) / dayMs);
        const progressPct = Math.round((currentDay / calendarTotal) * 100);
        activeUserIds.add(String(emp.id));
        const activeEntry = { ...entry, currentDay, daysLeftToEnd, daysUntilReturn, progressPct };
        activeNow.push(activeEntry);
        if (daysLeftToEnd <= 3) {
          returningSoon.push(activeEntry);
        }
      } else if (startMs > todayMs) {
        const diffDays = Math.round((startMs - todayMs) / dayMs);
        if (diffDays <= 14) {
          upcoming.push({ ...entry, diffDays });
        }
      }
    });

    activeNow.sort((a, b) => a.endObj.getTime() - b.endObj.getTime());
    returningSoon.sort((a, b) => a.returnDate.getTime() - b.returnDate.getTime());
    upcoming.sort((a, b) => a.diffDays - b.diffDays);

    const upcoming7Count = upcoming.filter((x) => x.diffDays <= 7).length;
    const totalEmployees = visibleEmployees.length;
    const onVacationCount = activeUserIds.size;
    const presentCount = Math.max(0, totalEmployees - onVacationCount);
    const presencePct = totalEmployees > 0 ? Math.round((presentCount / totalEmployees) * 100) : 100;

    // Department breakdown (always computed for all departments except admin)
    const allDepts =
      departments && departments.length > 0
        ? departments
        : Array.from(new Set((users || []).filter((u: any) => u.role !== 'admin' && u.department).map((u: any) => u.department)));

    const departmentStats = allDepts
      .filter((d: string) => selectedDept === 'ALL' || d === selectedDept)
      .map((deptName: string) => {
        const deptUsers = (users || []).filter((u: any) => u.role !== 'admin' && u.department === deptName);
        const deptIds = new Set(deptUsers.map((u: any) => String(u.id)));
        const absentToday = new Set<string>();
        const soonCountSet = new Set<string>();
        (vacations || []).forEach((v: any) => {
          if (!v || v.status !== 'approved' || !deptIds.has(String(v.userId))) return;
          const s = parseDateLocalObj(v.startDate).getTime();
          const e = parseDateLocalObj(v.endDate).getTime();
          if (todayMs >= s && todayMs <= e) absentToday.add(String(v.userId));
          else if (s > todayMs && Math.round((s - todayMs) / dayMs) <= 7) soonCountSet.add(String(v.userId));
        });
        const total = deptUsers.length;
        const absent = absentToday.size;
        const present = Math.max(0, total - absent);
        return {
          name: deptName,
          total,
          absent,
          present,
          soon: soonCountSet.size,
          pct: total > 0 ? Math.round((present / total) * 100) : 100
        };
      })
      .filter((d: any) => d.total > 0)
      .sort((a: any, b: any) => b.absent - a.absent || a.name.localeCompare(b.name, 'ru'));

    return {
      totalEmployees,
      onVacationCount,
      presentCount,
      presencePct,
      returningSoon,
      upcoming,
      upcoming7Count,
      activeNow,
      departmentStats,
      allDepts
    };
  }, [users, departments, vacations, holidays, selectedDept, now]);

  const formattedDate = now.toLocaleDateString('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
  const formattedTime = now.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit'
  });

  const surfaceCard = isDark
    ? 'bg-slate-900 border-slate-800 text-slate-100'
    : 'bg-white border-gray-200 text-gray-900';
  const mutedText = isDark ? 'text-slate-400' : 'text-gray-500';
  const subtleBg = isDark ? 'bg-slate-800/70 border-slate-700/70' : 'bg-gray-50 border-gray-100';

  return (
    <div
      className={`min-h-screen transition-colors ${
        isDark ? 'bg-slate-950 text-slate-100' : 'bg-gray-50 text-gray-900'
      }`}
    >
      {/* Header Bar */}
      <header
        className={`border-b sticky top-0 z-20 ${
          isDark ? 'bg-slate-900/95 border-slate-800' : 'bg-white/95 border-gray-200'
        } backdrop-blur-sm`}
      >
        <div
          className={`mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-4 ${
            isTvMode ? 'max-w-[1600px]' : 'max-w-7xl'
          }`}
        >
          <div className="flex items-center gap-3.5">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shadow-sm shrink-0 overflow-hidden ${
                branding.logoDataUrl ? 'bg-white border border-gray-200 p-1.5' : ''
              }`}
              style={branding.logoDataUrl ? undefined : { backgroundColor: branding.accentColor, color: accentTextColor }}
            >
              {branding.logoDataUrl ? (
                <img src={branding.logoDataUrl} alt={branding.appName} className="w-full h-full object-contain" />
              ) : (
                <Calendar className="w-6 h-6" />
              )}
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight leading-tight">
                Статус команды
              </h1>
              <p className={`text-xs sm:text-sm ${mutedText}`}>
                {branding.companyName} · <span className="capitalize">{formattedDate}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div
              className={`px-3.5 py-2 rounded-xl border font-bold tabular-nums text-lg sm:text-xl flex items-center gap-2 ${
                isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-gray-50 border-gray-200 text-gray-900'
              }`}
            >
              <Clock className="w-4 h-4 text-blue-500" />
              {formattedTime}
            </div>

            {!isFullscreen && (
              <select
                value={selectedDept}
                onChange={(e) => setSelectedDept(e.target.value)}
                aria-label="Фильтр по отделу"
                className={`px-3 py-2 rounded-lg border text-xs font-semibold outline-none ${
                  isDark
                    ? 'bg-slate-800 border-slate-700 text-slate-100 focus:border-blue-500'
                    : 'bg-white border-gray-200 text-gray-700 focus:border-blue-500'
                }`}
              >
                <option value="ALL">Все отделы</option>
                {boardData.allDepts.map((dept: string) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              className={`p-2 rounded-lg border transition-colors ${
                isDark
                  ? 'bg-slate-800 border-slate-700 text-amber-300 hover:bg-slate-700'
                  : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
              }`}
              title={isDark ? 'Светлая тема' : 'Тёмная тема (для ТВ)'}
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleCopyLink}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                copied
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : isDark
                    ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                    : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'
              }`}
              title="Скопировать ссылку на это табло для вики или монитора"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{copied ? 'Скопировано' : 'Ссылка'}</span>
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                isDark
                  ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                  : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'
              }`}
              title={isFullscreen || isTvMode ? 'Выйти из режима экрана' : 'Развернуть на весь экран (ТВ-режим)'}
            >
              {isFullscreen || isTvMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isFullscreen || isTvMode ? 'Обычно' : 'ТВ-экран'}</span>
            </button>

            {!isFullscreen && (
              <button
                type="button"
                onClick={onExit}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg hover:opacity-90 text-xs font-semibold transition-opacity"
                style={{ backgroundColor: branding.accentColor, color: accentTextColor }}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>В график</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main
        className={`mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6 ${
          isTvMode ? 'max-w-[1600px]' : 'max-w-7xl'
        }`}
      >
        {/* KPI Row */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className={`rounded-2xl border p-5 shadow-xs ${surfaceCard}`}>
            <div className="flex items-center justify-between mb-2">
              <span className={`text-xs font-semibold uppercase tracking-wide ${mutedText}`}>На месте</span>
              <UserCheck className="w-5 h-5 text-emerald-500" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl sm:text-4xl font-bold tabular-nums">{boardData.presentCount}</span>
              <span className={`text-sm font-medium tabular-nums ${mutedText}`}>
                из {boardData.totalEmployees} ({boardData.presencePct}%)
              </span>
            </div>
          </div>

          <div className={`rounded-2xl border p-5 shadow-xs ${surfaceCard}`}>
            <div className="flex items-center justify-between mb-2">
              <span className={`text-xs font-semibold uppercase tracking-wide ${mutedText}`}>В отпуске сейчас</span>
              <Palmtree className="w-5 h-5 text-blue-500" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className={`text-3xl sm:text-4xl font-bold tabular-nums ${isDark ? 'text-blue-400' : 'text-blue-600'}`}>
                {boardData.onVacationCount}
              </span>
              <span className={`text-sm font-medium ${mutedText}`}>сотрудн.</span>
            </div>
          </div>

          <div className={`rounded-2xl border p-5 shadow-xs ${surfaceCard}`}>
            <div className="flex items-center justify-between mb-2">
              <span className={`text-xs font-semibold uppercase tracking-wide ${mutedText}`}>Вернутся скоро</span>
              <RotateCcw className="w-5 h-5 text-amber-500" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl sm:text-4xl font-bold tabular-nums">{boardData.returningSoon.length}</span>
              <span className={`text-sm font-medium ${mutedText}`}>до 3 дн.</span>
            </div>
          </div>

          <div className={`rounded-2xl border p-5 shadow-xs ${surfaceCard}`}>
            <div className="flex items-center justify-between mb-2">
              <span className={`text-xs font-semibold uppercase tracking-wide ${mutedText}`}>Уйдут за 7 дн.</span>
              <Users className="w-5 h-5 text-sky-500" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl sm:text-4xl font-bold tabular-nums">{boardData.upcoming7Count}</span>
              <span className={`text-sm font-medium ${mutedText}`}>запланир.</span>
            </div>
          </div>
        </section>

        {/* Main 2-column Live View */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Active Now */}
          <div className={`lg:col-span-7 rounded-2xl border shadow-xs overflow-hidden flex flex-col ${surfaceCard}`}>
            <div
              className={`px-6 py-4 border-b flex items-center justify-between ${
                isDark ? 'border-slate-800 bg-slate-900' : 'border-gray-100 bg-gray-50/70'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Palmtree className="w-5 h-5 text-blue-500" />
                <h2 className="font-bold text-base sm:text-lg">Сейчас в отпуске</h2>
              </div>
              <span className={`text-xs font-bold tabular-nums px-2.5 py-1 rounded-md ${
                isDark ? 'bg-blue-900/50 text-blue-300' : 'bg-blue-100 text-blue-700'
              }`}>
                {boardData.activeNow.length}
              </span>
            </div>

            <div className="p-5 flex-1">
              {boardData.activeNow.length === 0 ? (
                <div className={`py-14 text-center ${mutedText}`}>
                  <UserCheck className="w-10 h-10 mx-auto mb-3 text-emerald-500 opacity-80" />
                  <p className="text-base font-semibold">Сегодня вся команда на месте</p>
                  <p className="text-xs mt-1">Активных согласованных отпусков на текущую дату нет.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {boardData.activeNow.map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-4 space-y-3 ${subtleBg}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-xl bg-blue-600 text-white font-bold text-sm flex items-center justify-center shrink-0">
                            {item.employee.avatar || formatShortName(item.employee.name).slice(0, 2).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="font-bold text-base truncate">
                              {formatShortName(item.employee.name)}
                            </div>
                            <div className={`text-xs truncate ${mutedText}`}>
                              {item.employee.department}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs tabular-nums">
                          <span className={mutedText}>
                            {formatShortDate(item.startObj)} — {formatShortDate(item.endObj)}
                          </span>
                          <span className="font-semibold">
                            день {item.currentDay} из {item.calendarTotal}
                          </span>
                        </div>
                        <div className={`h-2 w-full rounded-full overflow-hidden ${isDark ? 'bg-slate-700' : 'bg-gray-200'}`}>
                          <div
                            className="h-full bg-blue-500 rounded-full transition-all"
                            style={{ width: `${Math.max(6, Math.min(100, item.progressPct))}%` }}
                          />
                        </div>
                      </div>

                      <div className={`pt-2 border-t text-xs space-y-1.5 ${isDark ? 'border-slate-700/70' : 'border-gray-200/80'}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`inline-flex items-center gap-1 ${mutedText}`}>
                            <RotateCcw className="w-3.5 h-3.5 text-emerald-500" />
                            Выйдет на работу
                          </span>
                          <span className="font-bold tabular-nums">
                            {formatDayMonth(item.returnDate)} ({formatRelativeDays(item.daysUntilReturn)})
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`inline-flex items-center gap-1 ${mutedText}`}>
                            <ArrowRightLeft className="w-3.5 h-3.5 text-sky-500" />
                            На замене
                          </span>
                          <span className="font-semibold truncate max-w-[60%]">
                            {item.replacement ? formatShortName(item.replacement.name) : 'не назначен'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Stacked Column: Returning Soon & Upcoming */}
          <div className="lg:col-span-5 space-y-6 flex flex-col">
            {/* Returning Soon */}
            {boardData.returningSoon.length > 0 && (
              <div className={`rounded-2xl border shadow-xs overflow-hidden ${surfaceCard}`}>
                <div
                  className={`px-5 py-3.5 border-b flex items-center justify-between ${
                    isDark ? 'border-slate-800 bg-amber-950/30' : 'border-amber-100 bg-amber-50/70'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <RotateCcw className="w-4 h-4 text-amber-500" />
                    <h2 className="font-bold text-sm sm:text-base">Скоро вернутся</h2>
                  </div>
                  <span className={`text-xs font-bold tabular-nums px-2 py-0.5 rounded-md ${
                    isDark ? 'bg-amber-900/50 text-amber-300' : 'bg-amber-100 text-amber-700'
                  }`}>
                    {boardData.returningSoon.length}
                  </span>
                </div>
                <div className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-gray-100'}`}>
                  {boardData.returningSoon.map((item) => (
                    <div key={`ret-${item.id}`} className="px-5 py-3 flex items-center justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{formatShortName(item.employee.name)}</div>
                        <div className={`text-xs truncate ${mutedText}`}>{item.employee.department}</div>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <div className={`font-bold text-xs ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>
                          {formatDayMonth(item.returnDate)}
                        </div>
                        <div className={`text-[11px] ${mutedText}`}>
                          {formatRelativeDays(item.daysUntilReturn)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Upcoming 14 days */}
            <div className={`rounded-2xl border shadow-xs overflow-hidden flex-1 flex flex-col ${surfaceCard}`}>
              <div
                className={`px-5 py-4 border-b flex items-center justify-between ${
                  isDark ? 'border-slate-800 bg-slate-900' : 'border-gray-100 bg-gray-50/70'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Clock className="w-5 h-5 text-sky-500" />
                  <h2 className="font-bold text-base">Уходят в ближайшие 14 дней</h2>
                </div>
                <span className={`text-xs font-bold tabular-nums px-2.5 py-1 rounded-md ${
                  isDark ? 'bg-sky-900/50 text-sky-300' : 'bg-sky-100 text-sky-700'
                }`}>
                  {boardData.upcoming.length}
                </span>
              </div>

              <div className="flex-1">
                {boardData.upcoming.length === 0 ? (
                  <div className={`p-8 text-center text-sm ${mutedText}`}>
                    В ближайшие 2 недели новых отпусков не запланировано.
                  </div>
                ) : (
                  <div className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-gray-100'}`}>
                    {boardData.upcoming.map((item) => (
                      <div key={`up-${item.id}`} className="px-5 py-3.5 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-semibold text-sm sm:text-base truncate">
                            {formatShortName(item.employee.name)}
                          </div>
                          <div className={`text-xs mt-0.5 ${mutedText}`}>
                            {item.employee.department} · {formatShortDate(item.startObj)} — {formatShortDate(item.endObj)} ({item.billableDays} дн.)
                          </div>
                          <div className={`text-xs mt-1 ${mutedText}`}>
                            Замена:{' '}
                            <span className={isDark ? 'text-slate-200 font-medium' : 'text-gray-700 font-medium'}>
                              {item.replacement ? formatShortName(item.replacement.name) : 'не назначен'}
                            </span>
                          </div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-md text-xs font-bold shrink-0 tabular-nums ${
                            item.diffDays <= 3
                              ? isDark
                                ? 'bg-amber-900/50 text-amber-300'
                                : 'bg-amber-100 text-amber-800'
                              : isDark
                                ? 'bg-sky-900/50 text-sky-300'
                                : 'bg-sky-100 text-sky-700'
                          }`}
                        >
                          {formatRelativeDays(item.diffDays)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Department Presence Breakdown */}
        {boardData.departmentStats.length > 0 && (
          <section className={`rounded-2xl border shadow-xs p-5 ${surfaceCard}`}>
            <div className="flex items-center gap-2 mb-4">
              <Building2 className="w-4 h-4 text-indigo-500" />
              <h2 className="font-bold text-sm sm:text-base">Присутствие по отделам сегодня</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {boardData.departmentStats.map((dept: any) => {
                const barColor =
                  dept.pct >= 80
                    ? 'bg-emerald-500'
                    : dept.pct >= 65
                      ? 'bg-amber-500'
                      : 'bg-red-500';
                return (
                  <div key={dept.name} className={`rounded-xl border p-3.5 space-y-2 ${subtleBg}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm truncate">{dept.name}</span>
                      <span className="text-xs font-bold tabular-nums shrink-0">
                        {dept.present}/{dept.total}
                      </span>
                    </div>
                    <div className={`h-2 w-full rounded-full overflow-hidden ${isDark ? 'bg-slate-700' : 'bg-gray-200'}`}>
                      <div className={`h-full rounded-full ${barColor}`} style={{ width: `${dept.pct}%` }} />
                    </div>
                    <div className={`flex items-center justify-between text-[11px] tabular-nums ${mutedText}`}>
                      <span>
                        {dept.absent > 0 ? `В отпуске: ${dept.absent}` : 'Все на месте'}
                      </span>
                      {dept.soon > 0 && <span>Скоро: +{dept.soon}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
