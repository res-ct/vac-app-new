import React, { useState, useMemo, useEffect } from 'react';
import {
    Calendar,
    ChevronLeft,
    ChevronRight,
    ChevronDown,
    FileSpreadsheet,
    Search,
    X,
    Filter,
    UserCheck,
    Users,
    Palmtree,
    Clock,
    ChevronsUpDown,
    Maximize2
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { isWeekend, isSameDay, parseDateLocal, parseDateLocalObj, formatShortName } from '../lib/utils';
import { MONTHS_SHORT, FULL_MONTHS } from '../lib/constants';
import { exportVacationsTableToExcel } from '../lib/excelExport';

export const TeamCalendar = ({ currentMonthDate, setCurrentMonthDate, onPrev, onNext, viewMode, setViewMode, localDraft, onOpenMonthFullscreen }: any) => {
    const { vacations, users, departments, currentUser, holidays } = useAppContext();
    const isApprover = currentUser.role === 'manager' || currentUser.role === 'ceo' || currentUser.role === 'admin';
    const year = currentMonthDate.getFullYear();
    const month = currentMonthDate.getMonth();

    const todayObj = useMemo(() => {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }, []);
    const todayMs = todayObj.getTime();

    const months = useMemo(
        () =>
            viewMode === 'year'
                ? MONTHS_SHORT.map((_, i) => i)
                : viewMode === 'quarter'
                    ? [Math.floor(month / 3) * 3, Math.floor(month / 3) * 3 + 1, Math.floor(month / 3) * 3 + 2]
                    : [month],
        [viewMode, month]
    );

    const periodStartMs = useMemo(() => new Date(year, months[0], 1).getTime(), [year, months]);
    const periodEndMs = useMemo(
        () => new Date(year, months[months.length - 1] + 1, 0).getTime(),
        [year, months]
    );

    const [expandedDepts, setExpandedDepts] = useState<string[]>([]);
    const [ceoFilter, setCeoFilter] = useState('direct');
    const [selectedDeptFilter, setSelectedDeptFilter] = useState<string>('all');
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [onlyWithVacations, setOnlyWithVacations] = useState<boolean>(false);

    useEffect(() => {
        if (currentUser.role === 'admin' || currentUser.role === 'ceo') setExpandedDepts(departments);
        else setExpandedDepts([currentUser.department]);
    }, [currentUser, departments]);

    const toggleDept = (dept: string) => {
        if (expandedDepts.includes(dept)) setExpandedDepts(expandedDepts.filter((d) => d !== dept));
        else setExpandedDepts([...expandedDepts, dept]);
    };

    const getVacationForDay = (uid: number, dMs: number) =>
        vacations.find(
            (v: any) =>
                v.userId === uid &&
                v.status !== 'rejected' &&
                v.status !== 'cancelled' &&
                dMs >= parseDateLocal(v.startDate) &&
                dMs <= parseDateLocal(v.endDate)
        );

    const isLocalDraftDay = (dMs: number) => {
        if (!localDraft || !localDraft.start || !localDraft.end) return false;
        return dMs >= parseDateLocal(localDraft.start) && dMs <= parseDateLocal(localDraft.end);
    };

    // Users within the selected CEO / department scope (used for load counters & "Who is off today" widget)
    const scopedUsers = useMemo(() => {
        return users.filter((u: any) => {
            if (u.role === 'admin') return false;
            if (selectedDeptFilter !== 'all' && u.department !== selectedDeptFilter) return false;
            if (currentUser.role === 'ceo' && ceoFilter === 'direct') {
                const isManager = u.role === 'manager';
                const isOrphan =
                    u.role === 'employee' &&
                    !users.some((other: any) => other.department === u.department && other.role === 'manager');
                if (!isManager && !isOrphan) return false;
            }
            return true;
        });
    }, [users, selectedDeptFilter, currentUser, ceoFilter]);

    const scopedUserIds = useMemo(() => new Set(scopedUsers.map((u: any) => u.id)), [scopedUsers]);

    // Helper: check if user has any active vacation overlapping the current viewed period
    const usersWithVacationsInPeriod = useMemo(() => {
        const set = new Set<number>();
        vacations.forEach((v: any) => {
            if (v.status === 'rejected' || v.status === 'cancelled') return;
            const sMs = parseDateLocal(v.startDate);
            const eMs = parseDateLocal(v.endDate);
            if (sMs <= periodEndMs && eMs >= periodStartMs) {
                set.add(v.userId);
            }
        });
        return set;
    }, [vacations, periodStartMs, periodEndMs]);

    // Widget data: who is on vacation today + upcoming within 7 days
    const { onVacationToday, upcomingSoon } = useMemo(() => {
        const todayList: any[] = [];
        const soonList: any[] = [];
        const sevenDaysMs = todayMs + 7 * 24 * 60 * 60 * 1000;

        vacations.forEach((v: any) => {
            if (v.status !== 'approved' || !scopedUserIds.has(v.userId)) return;
            const emp = users.find((u: any) => u.id === v.userId);
            if (!emp) return;
            const sMs = parseDateLocal(v.startDate);
            const eMs = parseDateLocal(v.endDate);
            const replacement = v.replacementId ? users.find((u: any) => u.id === v.replacementId) : null;

            if (todayMs >= sMs && todayMs <= eMs) {
                todayList.push({ vacation: v, user: emp, replacement });
            } else if (sMs > todayMs && sMs <= sevenDaysMs) {
                soonList.push({ vacation: v, user: emp, replacement, startMs: sMs });
            }
        });

        todayList.sort((a, b) => a.user.name.localeCompare(b.user.name, 'ru'));
        soonList.sort((a, b) => a.startMs - b.startMs);

        return { onVacationToday: todayList, upcomingSoon: soonList };
    }, [vacations, users, scopedUserIds, todayMs]);

    // Group & filter users by department (search + onlyWithVacations + alphabetical sorting)
    const usersByDept = useMemo(() => {
        const grouped: Record<string, any[]> = {};
        departments.forEach((d: string) => {
            grouped[d] = [];
        });

        const normalizedSearch = searchQuery.trim().toLowerCase();

        scopedUsers.forEach((u: any) => {
            if (normalizedSearch) {
                const nameMatch = (u.name || '').toLowerCase().includes(normalizedSearch);
                const posMatch = (u.position || '').toLowerCase().includes(normalizedSearch);
                if (!nameMatch && !posMatch) return;
            }
            if (onlyWithVacations) {
                const hasLocalDraft =
                    u.id === currentUser.id &&
                    localDraft?.start &&
                    localDraft?.end &&
                    parseDateLocal(localDraft.start) <= periodEndMs &&
                    parseDateLocal(localDraft.end) >= periodStartMs;
                if (!usersWithVacationsInPeriod.has(u.id) && !hasLocalDraft) return;
            }
            if (grouped[u.department]) grouped[u.department].push(u);
        });

        Object.keys(grouped).forEach((dept) => {
            grouped[dept].sort((a: any, b: any) => {
                if (currentUser.role !== 'admin' && currentUser.role !== 'ceo') {
                    if (a.id === currentUser.id) return -1;
                    if (b.id === currentUser.id) return 1;
                }
                return (a.name || '').trim().localeCompare((b.name || '').trim(), 'ru', { sensitivity: 'base' });
            });
        });

        return grouped;
    }, [
        departments,
        scopedUsers,
        searchQuery,
        onlyWithVacations,
        usersWithVacationsInPeriod,
        currentUser,
        localDraft,
        periodStartMs,
        periodEndMs
    ]);

    // Auto-expand matching departments when searching or filtering
    useEffect(() => {
        if (searchQuery.trim() || onlyWithVacations) {
            const nonEmpty = Object.keys(usersByDept).filter((d) => usersByDept[d]?.length > 0);
            setExpandedDepts(nonEmpty);
        }
    }, [searchQuery, onlyWithVacations, usersByDept]);

    // Daily load counter (how many employees from scopedUsers have approved vacation on each day)
    const dailyLoadMap = useMemo(() => {
        const map: Record<string, { count: number; names: string[] }> = {};
        if (viewMode === 'year') return map;

        const approvedVacs = vacations.filter(
            (v: any) => v.status === 'approved' && scopedUserIds.has(v.userId)
        );
        const userMap = new Map<number, string>();
        scopedUsers.forEach((u: any) => userMap.set(u.id, formatShortName(u.name)));

        months.forEach((mIdx) => {
            const daysInMonth = new Date(year, mIdx + 1, 0).getDate();
            for (let d = 1; d <= daysInMonth; d++) {
                const dMs = new Date(year, mIdx, d).getTime();
                const names: string[] = [];
                approvedVacs.forEach((v: any) => {
                    if (dMs >= parseDateLocal(v.startDate) && dMs <= parseDateLocal(v.endDate)) {
                        const nm = userMap.get(v.userId);
                        if (nm && !names.includes(nm)) names.push(nm);
                    }
                });
                map[`${mIdx}-${d}`] = { count: names.length, names };
            }
        });
        return map;
    }, [vacations, scopedUsers, scopedUserIds, months, year, viewMode]);

    // Monthly load counter for Year view (peak simultaneous absences / total people in month)
    const monthlyLoadMap = useMemo(() => {
        const map: Record<number, { count: number; maxSimultaneous: number }> = {};
        if (viewMode !== 'year') return map;

        const approvedVacs = vacations.filter(
            (v: any) => v.status === 'approved' && scopedUserIds.has(v.userId)
        );

        months.forEach((mIdx) => {
            const daysInMonth = new Date(year, mIdx + 1, 0).getDate();
            const uniqueUsers = new Set<number>();
            let maxSimultaneous = 0;

            for (let d = 1; d <= daysInMonth; d++) {
                const dMs = new Date(year, mIdx, d).getTime();
                let dayCount = 0;
                approvedVacs.forEach((v: any) => {
                    if (dMs >= parseDateLocal(v.startDate) && dMs <= parseDateLocal(v.endDate)) {
                        dayCount++;
                        uniqueUsers.add(v.userId);
                    }
                });
                if (dayCount > maxSimultaneous) maxSimultaneous = dayCount;
            }
            map[mIdx] = { count: uniqueUsers.size, maxSimultaneous };
        });

        return map;
    }, [vacations, scopedUserIds, months, year, viewMode]);

    const getHeaderText = () => {
        if (viewMode === 'year') return `${year} год`;
        if (viewMode === 'quarter') {
            const qStart = FULL_MONTHS[Math.floor(month / 3) * 3];
            const qEnd = FULL_MONTHS[Math.floor(month / 3) * 3 + 2];
            const formatMonth = (m: string) => m.charAt(0).toUpperCase() + m.slice(1).toLowerCase();
            return `${formatMonth(qStart)} — ${formatMonth(qEnd)} (${Math.floor(month / 3) + 1} кв. ${year})`;
        }
        const mStr = FULL_MONTHS[month];
        return `${mStr.charAt(0).toUpperCase() + mStr.slice(1).toLowerCase()} ${year}`;
    };

    const visibleDepartments = selectedDeptFilter === 'all' ? departments : [selectedDeptFilter];
    const totalVisibleEmployees = visibleDepartments.reduce(
        (acc: number, dept: string) => acc + (usersByDept[dept]?.length || 0),
        0
    );

    const nonEmptyVisibleDepts = visibleDepartments.filter((d: string) => (usersByDept[d]?.length || 0) > 0);
    const allExpanded =
        nonEmptyVisibleDepts.length > 0 &&
        nonEmptyVisibleDepts.every((d: string) => expandedDepts.includes(d));

    const toggleExpandAll = () => {
        if (allExpanded) setExpandedDepts([]);
        else setExpandedDepts(nonEmptyVisibleDepts);
    };

    const getLoadCellStyle = (count: number) => {
        if (count === 0) return 'text-gray-300 bg-gray-50/40';
        const teamSize = Math.max(1, scopedUsers.length);
        const ratio = count / teamSize;
        if (count >= 4 || (teamSize >= 4 && ratio >= 0.3)) {
            return 'bg-red-100 text-red-700 font-bold';
        }
        if (count >= 2 || (teamSize >= 4 && ratio >= 0.15)) {
            return 'bg-amber-100 text-amber-800 font-bold';
        }
        return 'bg-blue-50 text-blue-700 font-semibold';
    };

    return (
        <div className="space-y-4">
            {/* Widget: Who is on vacation today + upcoming 7 days */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-bold text-gray-800">
                        <div className="w-7 h-7 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600">
                            <Palmtree className="w-4 h-4" />
                        </div>
                        <span>Сегодня в отпуске ({todayObj.toLocaleDateString('ru-RU')}):</span>
                        <span
                            className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                                onVacationToday.length > 0
                                    ? 'bg-blue-100 text-blue-800'
                                    : 'bg-emerald-100 text-emerald-700'
                            }`}
                        >
                            {onVacationToday.length} чел.
                        </span>
                    </div>
                    <div className="text-xs text-gray-400">
                        В выборке: {scopedUsers.length} сотр.
                    </div>
                </div>

                {onVacationToday.length === 0 ? (
                    <div className="text-xs text-emerald-700 bg-emerald-50/70 border border-emerald-100 rounded-lg px-3 py-2 flex items-center gap-2">
                        <Users className="w-3.5 h-3.5 flex-shrink-0" />
                        Сегодня все сотрудники выбранной группы на рабочих местах.
                    </div>
                ) : (
                    <div className="flex flex-wrap gap-2">
                        {onVacationToday.map(({ vacation, user, replacement }) => (
                            <div
                                key={`today-off-${vacation.id}`}
                                className="flex items-center gap-2 bg-blue-50/70 border border-blue-200/80 px-2.5 py-1.5 rounded-lg text-xs"
                            >
                                <div className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold flex-shrink-0">
                                    {user.avatar}
                                </div>
                                <div className="leading-tight">
                                    <span className="font-semibold text-gray-800">{formatShortName(user.name)}</span>
                                    {selectedDeptFilter === 'all' && (
                                        <span className="text-gray-400 ml-1">({user.department})</span>
                                    )}
                                    <span className="text-blue-700 font-medium ml-1.5">
                                        по {parseDateLocalObj(vacation.endDate).toLocaleDateString('ru-RU')}
                                    </span>
                                    {replacement && (
                                        <span className="text-gray-500 ml-1.5 inline-flex items-center gap-0.5">
                                            <UserCheck className="w-3 h-3 text-emerald-600" />
                                            зам: {formatShortName(replacement.name)}
                                        </span>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {upcomingSoon.length > 0 && (
                    <div className="pt-2 border-t border-gray-100 flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-amber-700 font-semibold flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            Уходят в ближайшие 7 дней:
                        </span>
                        {upcomingSoon.map(({ vacation, user, replacement }) => (
                            <span
                                key={`soon-off-${vacation.id}`}
                                className="bg-amber-50 border border-amber-200 text-amber-900 px-2 py-0.5 rounded-md inline-flex items-center gap-1"
                                title={replacement ? `Заместитель: ${formatShortName(replacement.name)}` : undefined}
                            >
                                <b>{formatShortName(user.name)}</b> с {parseDateLocalObj(vacation.startDate).toLocaleDateString('ru-RU')}
                            </span>
                        ))}
                    </div>
                )}
            </div>

            {/* Main Calendar Card */}
            <div className="bg-white rounded-xl shadow-lg border border-gray-200 overflow-hidden">
                {/* Top Header Bar */}
                <div className="p-4 border-b border-gray-200 bg-white space-y-3">
                    <div className="flex justify-between items-center flex-wrap gap-3">
                        <div className="font-bold text-gray-800 flex gap-2 text-lg items-center flex-wrap">
                            <Calendar className="w-6 h-6 text-blue-600" />
                            <span>{getHeaderText()}</span>
                            {isApprover && setCurrentMonthDate && (
                                <select
                                    value={month}
                                    onChange={(e) => {
                                        const targetMonth = Number(e.target.value);
                                        setCurrentMonthDate(new Date(year, targetMonth, 1));
                                        if (viewMode !== 'month') setViewMode('month');
                                    }}
                                    className="ml-1 px-2.5 py-1 text-xs font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 border border-gray-200 rounded-lg outline-none cursor-pointer transition-colors"
                                    title="Быстрый переход к конкретному месяцу"
                                >
                                    {FULL_MONTHS.map((mName, idx) => (
                                        <option key={`jump-m-${idx}`} value={idx}>
                                            {mName}
                                        </option>
                                    ))}
                                </select>
                            )}
                        </div>
                        <div className="flex gap-2.5 items-center flex-wrap">
                            {currentUser.role === 'ceo' && (
                                <div className="flex bg-gray-100 p-1 rounded-lg">
                                    <button
                                        onClick={() => setCeoFilter('direct')}
                                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                                            ceoFilter === 'direct'
                                                ? 'bg-white text-purple-600 shadow-sm'
                                                : 'text-gray-500 hover:text-gray-700'
                                        }`}
                                    >
                                        Мои подчиненные
                                    </button>
                                    <button
                                        onClick={() => setCeoFilter('all')}
                                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                                            ceoFilter === 'all'
                                                ? 'bg-white text-purple-600 shadow-sm'
                                                : 'text-gray-500 hover:text-gray-700'
                                        }`}
                                    >
                                        Все сотрудники
                                    </button>
                                </div>
                            )}
                            <div className="flex bg-gray-100 p-1 rounded-lg">
                                <button
                                    onClick={() => setViewMode('month')}
                                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                                        viewMode === 'month'
                                            ? 'bg-white text-blue-600 shadow-sm'
                                            : 'text-gray-500 hover:text-gray-700'
                                    }`}
                                >
                                    Месяц
                                </button>
                                <button
                                    onClick={() => setViewMode('quarter')}
                                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                                        viewMode === 'quarter'
                                            ? 'bg-white text-blue-600 shadow-sm'
                                            : 'text-gray-500 hover:text-gray-700'
                                    }`}
                                >
                                    Квартал
                                </button>
                                <button
                                    onClick={() => setViewMode('year')}
                                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                                        viewMode === 'year'
                                            ? 'bg-white text-blue-600 shadow-sm'
                                            : 'text-gray-500 hover:text-gray-700'
                                    }`}
                                >
                                    Год
                                </button>
                            </div>
                            {isApprover && onOpenMonthFullscreen && (
                                <button
                                    type="button"
                                    onClick={() => onOpenMonthFullscreen(year, month)}
                                    className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold shadow-2xs transition-colors"
                                    title="Открыть выбранный месяц на весь экран со всей информацией об отпусках"
                                >
                                    <Maximize2 className="w-3.5 h-3.5" />
                                    На весь экран
                                </button>
                            )}
                            {isApprover && (
                                <button
                                    onClick={() => {
                                        const exportUsers =
                                            currentUser.role === 'ceo' && ceoFilter === 'direct'
                                                ? Object.values(usersByDept).flat()
                                                : users;
                                        exportVacationsTableToExcel({
                                            users: exportUsers,
                                            vacations,
                                            holidays,
                                            year,
                                            department: selectedDeptFilter,
                                        });
                                    }}
                                    className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg text-xs font-medium shadow-2xs transition-colors"
                                    title={`Скачать таблицу отпусков за ${year} год (Excel)`}
                                >
                                    <FileSpreadsheet className="w-3.5 h-3.5" />
                                    Excel ({year})
                                </button>
                            )}
                            <div className="flex gap-1">
                                <button
                                    onClick={onPrev}
                                    className="p-2 hover:bg-gray-100 rounded-full text-gray-600"
                                    title="Назад"
                                >
                                    <ChevronLeft className="w-5 h-5" />
                                </button>
                                <button
                                    onClick={onNext}
                                    className="p-2 hover:bg-gray-100 rounded-full text-gray-600"
                                    title="Вперёд"
                                >
                                    <ChevronRight className="w-5 h-5" />
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Search & Filters Toolbar */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100">
                        <div className="flex flex-wrap items-center gap-2.5 flex-1">
                            {/* Search by employee name or position */}
                            <div className="relative flex-1 min-w-[210px] max-w-xs">
                                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                    type="text"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder="Поиск по ФИО или должности..."
                                    className="w-full pl-9 pr-8 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-xs text-gray-800 outline-none focus:bg-white focus:border-blue-500 transition-colors"
                                />
                                {searchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => setSearchQuery('')}
                                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                                        title="Очистить поиск"
                                    >
                                        <X className="w-3.5 h-3.5" />
                                    </button>
                                )}
                            </div>

                            {/* Department Dropdown */}
                            <div className="flex items-center gap-2 bg-gray-50 px-2.5 py-1.5 rounded-lg border border-gray-200">
                                <span className="text-xs text-gray-500 font-medium">Отдел:</span>
                                <select
                                    value={selectedDeptFilter}
                                    onChange={(e) => {
                                        setSelectedDeptFilter(e.target.value);
                                        if (e.target.value !== 'all' && !expandedDepts.includes(e.target.value)) {
                                            setExpandedDepts([...expandedDepts, e.target.value]);
                                        }
                                    }}
                                    className="bg-transparent text-xs font-semibold text-gray-700 outline-none cursor-pointer"
                                >
                                    <option value="all">Все отделы</option>
                                    {departments.map((d: string) => (
                                        <option key={d} value={d}>
                                            {d}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {/* Toggle: Only employees with vacations in viewed period */}
                            <button
                                type="button"
                                onClick={() => setOnlyWithVacations((prev) => !prev)}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                                    onlyWithVacations
                                        ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                                        : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
                                }`}
                                title="Скрыть сотрудников, у которых нет отпусков в выбранном периоде"
                            >
                                <Filter className="w-3.5 h-3.5" />
                                Только с отпусками
                            </button>

                            {nonEmptyVisibleDepts.length > 1 && (
                                <button
                                    type="button"
                                    onClick={toggleExpandAll}
                                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-gray-50 hover:bg-gray-100 text-gray-600 border border-gray-200 transition-colors"
                                >
                                    <ChevronsUpDown className="w-3.5 h-3.5" />
                                    {allExpanded ? 'Свернуть все' : 'Развернуть все'}
                                </button>
                            )}
                        </div>

                        <div className="text-xs text-gray-500">
                            Показано: <b className="text-gray-800">{totalVisibleEmployees}</b> сотр.
                        </div>
                    </div>
                </div>

                {/* Scrollable Matrix Container with Sticky Top Header + Sticky Left Column */}
                <div className="overflow-auto max-h-[600px] relative">
                    <div className="w-max min-w-full">
                        {/* Sticky Header (Dates + Daily Load Counter Row) */}
                        <div className="sticky top-0 z-30 bg-gray-50 border-b border-gray-200 shadow-2xs">
                            {/* Row 1: Month/Date Numbers */}
                            <div className="flex">
                                <div className="w-64 flex-shrink-0 px-3 py-2 border-r border-gray-200 text-xs font-bold text-gray-600 uppercase tracking-wider sticky left-0 bg-gray-50 z-40 shadow-[4px_0_10px_-4px_rgba(0,0,0,0.08)] flex items-center justify-between">
                                    <span>Сотрудник</span>
                                    {viewMode !== 'year' && (
                                        <span className="text-[10px] font-medium normal-case text-gray-400">
                                            Дата
                                        </span>
                                    )}
                                </div>
                                <div className="flex-grow flex">
                                    {months.map((mIdx) => {
                                        const daysInMonth = new Date(year, mIdx + 1, 0).getDate();
                                        if (viewMode === 'year') {
                                            return (
                                                <div
                                                    key={`mhdr-${mIdx}`}
                                                    onClick={() => isApprover && onOpenMonthFullscreen?.(year, mIdx)}
                                                    className={`flex-1 min-w-[44px] text-center text-xs font-semibold py-2.5 border-r border-gray-200 text-gray-700 bg-gray-50 ${
                                                        isApprover && onOpenMonthFullscreen
                                                            ? 'cursor-pointer hover:bg-blue-50 hover:text-blue-700 transition-colors'
                                                            : ''
                                                    }`}
                                                    title={
                                                        isApprover && onOpenMonthFullscreen
                                                            ? `Открыть ${FULL_MONTHS[mIdx]} ${year} на весь экран`
                                                            : undefined
                                                    }
                                                >
                                                    {MONTHS_SHORT[mIdx]}
                                                </div>
                                            );
                                        }
                                        return (
                                            <div key={`mgrp-${mIdx}`} className="flex flex-col border-r border-gray-300 last:border-r-0">
                                                {viewMode === 'quarter' && (
                                                    <div
                                                        onClick={() => isApprover && onOpenMonthFullscreen?.(year, mIdx)}
                                                        className={`text-[10px] font-bold uppercase tracking-wider text-center py-0.5 bg-gray-100 text-gray-600 border-b border-gray-200 ${
                                                            isApprover && onOpenMonthFullscreen
                                                                ? 'cursor-pointer hover:bg-blue-50 hover:text-blue-700 transition-colors'
                                                                : ''
                                                        }`}
                                                        title={
                                                            isApprover && onOpenMonthFullscreen
                                                                ? `Открыть ${FULL_MONTHS[mIdx]} ${year} на весь экран`
                                                                : undefined
                                                        }
                                                    >
                                                        {FULL_MONTHS[mIdx]}
                                                    </div>
                                                )}
                                                <div className="flex">
                                                    {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
                                                        const currentDate = new Date(year, mIdx, d);
                                                        const isWe = isWeekend(currentDate, holidays);
                                                        const isToday = isSameDay(currentDate, todayObj);
                                                        return (
                                                            <div
                                                                key={`dhdr-${mIdx}-${d}`}
                                                                className={`w-8 flex-shrink-0 flex flex-col items-center justify-center text-[10px] py-1.5 border-r border-gray-200 last:border-r-0 min-w-[28px] ${
                                                                    isToday
                                                                        ? 'text-blue-700 font-bold bg-blue-100 ring-1 ring-inset ring-blue-300'
                                                                        : isWe
                                                                            ? 'bg-gray-100/80 text-gray-400'
                                                                            : 'bg-white text-gray-700'
                                                                }`}
                                                            >
                                                                {d}
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Row 2: Daily Load Counter (or Monthly Load in Year view) */}
                            <div className="flex border-t border-gray-200 bg-gray-50">
                                <div
                                    className="w-64 flex-shrink-0 px-3 py-1.5 border-r border-gray-200 text-[11px] font-semibold text-gray-500 sticky left-0 bg-gray-50 z-40 shadow-[4px_0_10px_-4px_rgba(0,0,0,0.08)] flex items-center justify-between"
                                    title="Количество сотрудников выбранной выборки, находящихся в согласованном отпуске в этот день"
                                >
                                    <span>В отпуске (нагрузка)</span>
                                    <span className="text-[10px] text-gray-400 font-normal">чел.</span>
                                </div>
                                <div className="flex-grow flex">
                                    {months.map((mIdx) => {
                                        const daysInMonth = new Date(year, mIdx + 1, 0).getDate();
                                        if (viewMode === 'year') {
                                            const mStats = monthlyLoadMap[mIdx] || { count: 0, maxSimultaneous: 0 };
                                            return (
                                                <div
                                                    key={`mload-${mIdx}`}
                                                    className={`flex-1 min-w-[44px] text-center text-[10px] py-1.5 border-r border-gray-200 ${getLoadCellStyle(
                                                        mStats.maxSimultaneous
                                                    )}`}
                                                    title={`${FULL_MONTHS[mIdx]} ${year}: всего в отпуске ${mStats.count} чел., пик одновременно: ${mStats.maxSimultaneous} чел.`}
                                                >
                                                    {mStats.count > 0 ? `${mStats.count} (пик ${mStats.maxSimultaneous})` : '—'}
                                                </div>
                                            );
                                        }
                                        return (
                                            <div key={`mloadgrp-${mIdx}`} className="flex border-r border-gray-300 last:border-r-0">
                                                {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
                                                    const load = dailyLoadMap[`${mIdx}-${d}`] || { count: 0, names: [] };
                                                    const tooltip =
                                                        load.count > 0
                                                            ? `${String(d).padStart(2, '0')}.${String(mIdx + 1).padStart(
                                                                  2,
                                                                  '0'
                                                              )}.${year}: в отпуске ${load.count} чел. (${load.names.join(', ')})`
                                                            : `${String(d).padStart(2, '0')}.${String(mIdx + 1).padStart(
                                                                  2,
                                                                  '0'
                                                              )}.${year}: в отпуске 0 чел.`;
                                                    return (
                                                        <div
                                                            key={`dload-${mIdx}-${d}`}
                                                            className={`w-8 flex-shrink-0 flex items-center justify-center text-[10px] py-1 border-r border-gray-200 last:border-r-0 min-w-[28px] cursor-default ${getLoadCellStyle(
                                                                load.count
                                                            )}`}
                                                            title={tooltip}
                                                        >
                                                            {load.count > 0 ? load.count : '·'}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>

                        {/* Empty state when filters match 0 employees */}
                        {totalVisibleEmployees === 0 && (
                            <div className="p-10 text-center text-sm text-gray-500 bg-white">
                                <p className="font-medium text-gray-700 mb-1">Нет сотрудников по заданным фильтрам</p>
                                <p className="text-xs text-gray-400 mb-3">
                                    {onlyWithVacations
                                        ? 'В выбранном периоде нет сотрудников с запланированными отпусками или поиск не дал результатов.'
                                        : 'Попробуйте изменить поисковый запрос или выбрать другой отдел.'}
                                </p>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSearchQuery('');
                                        setOnlyWithVacations(false);
                                        setSelectedDeptFilter('all');
                                    }}
                                    className="text-xs font-semibold text-blue-600 hover:text-blue-800 hover:underline"
                                >
                                    Сбросить фильтры
                                </button>
                            </div>
                        )}

                        {/* Department & Employee Rows */}
                        {visibleDepartments.map((dept: string, index: number) => {
                            const deptUsers = usersByDept[dept];
                            if (!deptUsers || deptUsers.length === 0) return null;
                            const isExpanded = expandedDepts.includes(dept);
                            const deptOnVacTodayCount = onVacationToday.filter(
                                (item) => item.user.department === dept
                            ).length;

                            return (
                                <React.Fragment key={`dept-${dept}-${index}`}>
                                    <div
                                        onClick={() => toggleDept(dept)}
                                        className="bg-gray-100 hover:bg-gray-200/80 border-b border-gray-200 cursor-pointer flex items-center"
                                    >
                                        <div className="w-64 flex-shrink-0 px-4 py-2 text-xs font-bold uppercase text-gray-700 sticky left-0 z-10 bg-gray-100 flex items-center justify-between gap-2">
                                            <span className="flex items-center gap-1.5 truncate">
                                                {isExpanded ? (
                                                    <ChevronDown className="w-3.5 h-3.5 flex-shrink-0" />
                                                ) : (
                                                    <ChevronRight className="w-3.5 h-3.5 flex-shrink-0" />
                                                )}
                                                <span className="truncate">{dept}</span>
                                            </span>
                                            <span className="flex items-center gap-1 flex-shrink-0">
                                                {deptOnVacTodayCount > 0 && (
                                                    <span
                                                        className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[10px] font-bold normal-case"
                                                        title={`Сегодня в отпуске: ${deptOnVacTodayCount}`}
                                                    >
                                                        сегодня: {deptOnVacTodayCount}
                                                    </span>
                                                )}
                                                <span className="px-1.5 py-0.5 rounded bg-gray-200 text-gray-700 text-[10px] font-semibold normal-case">
                                                    {deptUsers.length}
                                                </span>
                                            </span>
                                        </div>
                                        <div className="flex-grow"></div>
                                    </div>

                                    {isExpanded &&
                                        deptUsers.map((u: any) => (
                                            <div
                                                key={u._docId || u.id}
                                                className={`flex border-b border-gray-100 h-10 transition-colors ${
                                                    u.id === currentUser.id
                                                        ? 'bg-blue-50/40 hover:bg-blue-50/70'
                                                        : 'hover:bg-gray-50'
                                                }`}
                                            >
                                                <div
                                                    className={`w-64 flex-shrink-0 px-4 border-r border-gray-200 flex items-center gap-3 text-sm sticky left-0 z-10 shadow-[4px_0_10px_-4px_rgba(0,0,0,0.05)] ${
                                                        u.id === currentUser.id ? 'bg-blue-50' : 'bg-white'
                                                    }`}
                                                >
                                                    <div className="w-7 h-7 rounded-full bg-gradient-to-br from-gray-100 to-gray-200 flex items-center justify-center font-bold text-xs text-gray-600 border border-gray-200 shadow-sm flex-shrink-0">
                                                        {u.avatar}
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div
                                                            className={`truncate leading-tight ${
                                                                u.id === currentUser.id
                                                                    ? 'font-semibold text-blue-700'
                                                                    : 'text-gray-700'
                                                            }`}
                                                            title={formatShortName(u.name)}
                                                        >
                                                            {formatShortName(u.name)}
                                                        </div>
                                                        {u.position && (
                                                            <div className="text-[10px] text-gray-400 truncate leading-tight">
                                                                {u.position}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>

                                                <div className="flex-grow flex">
                                                    {months.map((mIdx) => {
                                                        const days = new Date(year, mIdx + 1, 0).getDate();
                                                        if (viewMode === 'year') {
                                                            return (
                                                                <div
                                                                    key={`cyear-${u.id}-${mIdx}`}
                                                                    className="flex-1 min-w-[44px] border-r border-gray-200 relative bg-white"
                                                                >
                                                                    {Array.from({ length: days }, (_, i) => i + 1).map((d) => {
                                                                        const dt = new Date(year, mIdx, d).getTime();
                                                                        const v = getVacationForDay(u.id, dt);
                                                                        const isToday = isSameDay(new Date(year, mIdx, d), todayObj);
                                                                        const res = [];
                                                                        if (isToday) {
                                                                            res.push(
                                                                                <div
                                                                                    key={`today-${u.id}-${mIdx}-${d}`}
                                                                                    className="absolute inset-y-0 bg-blue-200/60"
                                                                                    style={{
                                                                                        left: `${((d - 1) / days) * 100}%`,
                                                                                        width: `${100 / days}%`
                                                                                    }}
                                                                                />
                                                                            );
                                                                        }
                                                                        if (v && v.status === 'approved') {
                                                                            const dateStr = `${parseDateLocalObj(
                                                                                v.startDate
                                                                            ).toLocaleDateString()} — ${parseDateLocalObj(
                                                                                v.endDate
                                                                            ).toLocaleDateString()}`;
                                                                            res.push(
                                                                                <div
                                                                                    key={`v-${u.id}-${mIdx}-${d}`}
                                                                                    className="absolute inset-y-1 bg-blue-500 rounded-sm opacity-90"
                                                                                    title={`${formatShortName(u.name)} • Отпуск: ${dateStr}`}
                                                                                    style={{
                                                                                        left: `${((d - 1) / days) * 100}%`,
                                                                                        width: `${100 / days}%`
                                                                                    }}
                                                                                />
                                                                            );
                                                                        } else if (v && v.status === 'pending') {
                                                                            const dateStr = `${parseDateLocalObj(
                                                                                v.startDate
                                                                            ).toLocaleDateString()} — ${parseDateLocalObj(
                                                                                v.endDate
                                                                            ).toLocaleDateString()}`;
                                                                            res.push(
                                                                                <div
                                                                                    key={`vp-${u.id}-${mIdx}-${d}`}
                                                                                    className="absolute inset-y-1 bg-amber-300 rounded-sm opacity-90"
                                                                                    title={`${formatShortName(u.name)} • На согласовании: ${dateStr}`}
                                                                                    style={{
                                                                                        left: `${((d - 1) / days) * 100}%`,
                                                                                        width: `${100 / days}%`
                                                                                    }}
                                                                                />
                                                                            );
                                                                        }
                                                                        return res;
                                                                    })}
                                                                </div>
                                                            );
                                                        }

                                                        return (
                                                            <div
                                                                key={`cmgrp-${u.id}-${mIdx}`}
                                                                className="flex border-r border-gray-300 last:border-r-0"
                                                            >
                                                                {Array.from({ length: days }, (_, i) => i + 1).map((d) => {
                                                                    const currentDtObj = new Date(year, mIdx, d);
                                                                    const dt = currentDtObj.getTime();
                                                                    const v = getVacationForDay(u.id, dt);
                                                                    const isWe = isWeekend(currentDtObj, holidays);
                                                                    const isLocal = u.id === currentUser.id && isLocalDraftDay(dt);
                                                                    const isToday = isSameDay(currentDtObj, todayObj);

                                                                    let content = null;
                                                                    if (isLocal) {
                                                                        content = (
                                                                            <div
                                                                                className="absolute inset-1 bg-[url('https://www.transparenttextures.com/patterns/diagonal-stripes-light.png')] bg-indigo-100 border border-indigo-300 rounded-sm animate-pulse"
                                                                                title="Планируется"
                                                                            ></div>
                                                                        );
                                                                    } else if (v) {
                                                                        const dateStr = `${parseDateLocalObj(
                                                                            v.startDate
                                                                        ).toLocaleDateString()} — ${parseDateLocalObj(
                                                                            v.endDate
                                                                        ).toLocaleDateString()}`;
                                                                        const repl = v.replacementId
                                                                            ? formatShortName(users.find((r: any) => r.id === v.replacementId)?.name)
                                                                            : null;
                                                                        const replSuffix = repl ? ` • Зам: ${repl}` : '';

                                                                        if (v.status === 'approved') {
                                                                            content = (
                                                                                <div
                                                                                    className="absolute inset-1 bg-blue-500 rounded-sm shadow-sm"
                                                                                    title={`${formatShortName(u.name)} • Отпуск: ${dateStr}${replSuffix}`}
                                                                                ></div>
                                                                            );
                                                                        } else if (v.status === 'pending') {
                                                                            content = (
                                                                                <div
                                                                                    className="absolute inset-1 bg-[url('https://www.transparenttextures.com/patterns/diagonal-stripes-light.png')] bg-amber-200 rounded-sm border border-amber-300"
                                                                                    title={`${formatShortName(u.name)} • На согласовании: ${dateStr}${replSuffix}`}
                                                                                ></div>
                                                                            );
                                                                        } else if (v.status === 'draft') {
                                                                            content = (
                                                                                <div
                                                                                    className="absolute inset-1 border-2 border-dashed border-gray-300 rounded-sm bg-gray-50"
                                                                                    title={`${formatShortName(u.name)} • Черновик: ${dateStr}`}
                                                                                ></div>
                                                                            );
                                                                        }
                                                                    }

                                                                    return (
                                                                        <div
                                                                            key={`cday-${u.id}-${mIdx}-${d}`}
                                                                            className={`w-8 flex-shrink-0 border-r border-gray-100 last:border-r-0 relative min-w-[28px] ${
                                                                                isToday
                                                                                    ? 'bg-blue-100'
                                                                                    : isWe
                                                                                        ? 'bg-gray-50'
                                                                                        : 'bg-white'
                                                                            }`}
                                                                        >
                                                                            {content}
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        ))}
                                </React.Fragment>
                            );
                        })}
                    </div>
                </div>
            </div>
        </div>
    );
};
