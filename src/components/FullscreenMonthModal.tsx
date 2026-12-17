import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Search,
  Filter,
  Calendar,
  UserCheck,
  Check,
  Ban,
  List,
  CheckCircle2,
  Clock,
  FileText,
  FileSpreadsheet,
  ChevronsUpDown,
  ChevronDown,
  AlertTriangle,
  RotateCcw
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import {
  isWeekend,
  isSameDay,
  parseDateLocal,
  parseDateLocalObj,
  countBillableDays,
  formatShortName
} from '../lib/utils';
import { FULL_MONTHS, WEEKDAYS, CURRENT_YEAR } from '../lib/constants';
import { exportVacationsTableToExcel } from '../lib/excelExport';
import { ViewportModal } from './ViewportModal';

interface FullscreenMonthModalProps {
  isOpen: boolean;
  initialYear: number;
  initialMonth: number;
  onClose: () => void;
  onUpdateVacation?: (vacation: any) => Promise<void> | void;
  onMonthChange?: (year: number, month: number) => void;
}

export const FullscreenMonthModal: React.FC<FullscreenMonthModalProps> = ({
  isOpen,
  initialYear,
  initialMonth,
  onClose,
  onUpdateVacation,
  onMonthChange
}) => {
  const { vacations, users, departments, currentUser, holidays, logAction } = useAppContext();

  const [viewYear, setViewYear] = useState<number>(initialYear);
  const [viewMonth, setViewMonth] = useState<number>(initialMonth);

  useEffect(() => {
    if (isOpen) {
      setViewYear(initialYear);
      setViewMonth(initialMonth);
    }
  }, [isOpen, initialYear, initialMonth]);

  // Filters
  const [ceoFilter, setCeoFilter] = useState<'direct' | 'all'>('all');
  const [selectedDeptFilter, setSelectedDeptFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [onlyWithVacations, setOnlyWithVacations] = useState<boolean>(false);
  const [statusFilter, setStatusFilter] = useState<{
    approved: boolean;
    pending: boolean;
    draft: boolean;
  }>({
    approved: true,
    pending: true,
    draft: true
  });
  const [expandedDepts, setExpandedDepts] = useState<string[]>([]);
  const [showListPanel, setShowListPanel] = useState<boolean>(true);
  const [selectedVacId, setSelectedVacId] = useState<string | number | null>(null);

  // Action confirmation modals inside fullscreen
  const [cancelConfirm, setCancelConfirm] = useState<{ vac: any; user: any } | null>(null);
  const [cancelReason, setCancelReason] = useState<string>('');
  const [rejectConfirm, setRejectConfirm] = useState<{ vac: any; user: any } | null>(null);
  const [unapproveConfirm, setUnapproveConfirm] = useState<{ vac: any; user: any } | null>(null);
  const [modalAnchorY, setModalAnchorY] = useState<number | null>(null);

  useEffect(() => {
    if (currentUser?.role === 'admin' || currentUser?.role === 'ceo') {
      setExpandedDepts(departments);
    } else if (currentUser?.department) {
      setExpandedDepts([currentUser.department]);
    }
  }, [currentUser, departments]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (cancelConfirm) setCancelConfirm(null);
        else if (rejectConfirm) setRejectConfirm(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, cancelConfirm, rejectConfirm]);

  const changeMonth = (newYear: number, newMonth: number) => {
    let targetY = newYear;
    let targetM = newMonth;
    if (targetM < 0) {
      targetY -= 1;
      targetM = 11;
    } else if (targetM > 11) {
      targetY += 1;
      targetM = 0;
    }
    setViewYear(targetY);
    setViewMonth(targetM);
    setSelectedVacId(null);
    onMonthChange?.(targetY, targetM);
  };

  const todayObj = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }, []);

  const daysInMonth = useMemo(() => new Date(viewYear, viewMonth + 1, 0).getDate(), [viewYear, viewMonth]);
  const monthStartMs = useMemo(() => new Date(viewYear, viewMonth, 1).getTime(), [viewYear, viewMonth]);
  const monthEndMs = useMemo(() => new Date(viewYear, viewMonth + 1, 0).getTime(), [viewYear, viewMonth]);

  // Scoped users visible to the approver
  const scopedUsers = useMemo(() => {
    return users.filter((u: any) => {
      if (u.role === 'admin') return false;
      if (selectedDeptFilter !== 'all' && u.department !== selectedDeptFilter) return false;
      if (currentUser?.role === 'manager') {
        return u.department === currentUser.department;
      }
      if (currentUser?.role === 'ceo' && ceoFilter === 'direct') {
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

  // All vacations (approved, pending, draft) overlapping the selected month for scoped users
  const monthVacationsAll = useMemo(() => {
    return vacations
      .filter((v: any) => {
        if (!scopedUserIds.has(v.userId)) return false;
        if (v.status !== 'approved' && v.status !== 'pending' && v.status !== 'draft') return false;
        const sMs = parseDateLocal(v.startDate);
        const eMs = parseDateLocal(v.endDate);
        return sMs <= monthEndMs && eMs >= monthStartMs;
      })
      .map((v: any) => {
        const emp = users.find((u: any) => u.id === v.userId);
        const replacement = v.replacementId ? users.find((u: any) => u.id === v.replacementId) : null;
        return {
          ...v,
          emp,
          replacement,
          billableDays: countBillableDays(v.startDate, v.endDate, holidays)
        };
      })
      .sort((a: any, b: any) => parseDateLocal(a.startDate) - parseDateLocal(b.startDate));
  }, [vacations, scopedUserIds, monthStartMs, monthEndMs, users, holidays]);

  const statusCounts = useMemo(() => {
    let approved = 0;
    let pending = 0;
    let draft = 0;
    monthVacationsAll.forEach((v: any) => {
      if (v.status === 'approved') approved++;
      else if (v.status === 'pending') pending++;
      else if (v.status === 'draft') draft++;
    });
    return { approved, pending, draft, total: monthVacationsAll.length };
  }, [monthVacationsAll]);

  const filteredMonthVacations = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();
    return monthVacationsAll.filter((v: any) => {
      if (v.status === 'approved' && !statusFilter.approved) return false;
      if (v.status === 'pending' && !statusFilter.pending) return false;
      if (v.status === 'draft' && !statusFilter.draft) return false;
      if (normalizedSearch && v.emp) {
        const nameMatch = (v.emp.name || '').toLowerCase().includes(normalizedSearch);
        const posMatch = (v.emp.position || '').toLowerCase().includes(normalizedSearch);
        if (!nameMatch && !posMatch) return false;
      }
      return true;
    });
  }, [monthVacationsAll, statusFilter, searchQuery]);

  const usersWithActiveMonthVacations = useMemo(() => {
    const set = new Set<number>();
    filteredMonthVacations.forEach((v: any) => set.add(v.userId));
    return set;
  }, [filteredMonthVacations]);

  // Group filtered employees by department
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
      if (onlyWithVacations && !usersWithActiveMonthVacations.has(u.id)) return;
      if (grouped[u.department]) grouped[u.department].push(u);
    });

    Object.keys(grouped).forEach((dept) => {
      grouped[dept].sort((a: any, b: any) =>
        (a.name || '').trim().localeCompare((b.name || '').trim(), 'ru', { sensitivity: 'base' })
      );
    });
    return grouped;
  }, [departments, scopedUsers, searchQuery, onlyWithVacations, usersWithActiveMonthVacations]);

  const visibleDepartments = useMemo(() => {
    const base = selectedDeptFilter === 'all' ? departments : [selectedDeptFilter];
    return base.filter((d: string) => (usersByDept[d]?.length || 0) > 0);
  }, [departments, selectedDeptFilter, usersByDept]);

  const totalVisibleEmployees = useMemo(
    () => visibleDepartments.reduce((acc: number, d: string) => acc + (usersByDept[d]?.length || 0), 0),
    [visibleDepartments, usersByDept]
  );

  // Daily load counter across filtered statuses
  const dailyStats = useMemo(() => {
    const map: Record<
      number,
      {
        approved: string[];
        pending: string[];
        draft: string[];
        total: number;
      }
    > = {};

    for (let d = 1; d <= daysInMonth; d++) {
      const dMs = new Date(viewYear, viewMonth, d).getTime();
      const approved: string[] = [];
      const pending: string[] = [];
      const draft: string[] = [];

      filteredMonthVacations.forEach((v: any) => {
        if (dMs >= parseDateLocal(v.startDate) && dMs <= parseDateLocal(v.endDate)) {
          const nm = formatShortName(v.emp?.name) || 'Сотрудник';
          if (v.status === 'approved' && !approved.includes(nm)) approved.push(nm);
          else if (v.status === 'pending' && !pending.includes(nm)) pending.push(nm);
          else if (v.status === 'draft' && !draft.includes(nm)) draft.push(nm);
        }
      });

      map[d] = {
        approved,
        pending,
        draft,
        total: approved.length + pending.length + draft.length
      };
    }
    return map;
  }, [daysInMonth, viewYear, viewMonth, filteredMonthVacations]);

  const peakApprovedInMonth = useMemo(() => {
    let max = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const s = dailyStats[d];
      if (s && s.approved.length > max) max = s.approved.length;
    }
    return max;
  }, [dailyStats, daysInMonth]);

  const canActOnVacation = (emp: any) => {
    if (!onUpdateVacation || !emp || !currentUser) return false;
    if (currentUser.role === 'employee') return false;
    if (emp.id === currentUser.id) return true;
    if (currentUser.role === 'admin' || currentUser.role === 'ceo') return true;
    if (currentUser.role === 'manager') {
      return emp.department === currentUser.department && emp.role === 'employee';
    }
    return false;
  };

  const handleQuickApprove = async (vac: any) => {
    if (!onUpdateVacation) return;
    await onUpdateVacation({ ...vac, status: 'approved' });
    logAction?.('APPROVE_VACATION', `Согласован отпуск сотрудника ${formatShortName(vac.emp?.name) || ''}`, vac.id, vac, {
      ...vac,
      status: 'approved'
    });
  };

  const handleConfirmReject = async () => {
    if (!rejectConfirm || !onUpdateVacation) return;
    const { vac, user } = rejectConfirm;
    await onUpdateVacation({ ...vac, status: 'rejected' });
    logAction?.('REJECT_VACATION', `Отклонен отпуск сотрудника ${formatShortName(user?.name) || ''}`, vac.id, vac, {
      ...vac,
      status: 'rejected'
    });
    setRejectConfirm(null);
  };

  const handleConfirmCancel = async () => {
    if (!cancelConfirm || !onUpdateVacation) return;
    const { vac } = cancelConfirm;
    await onUpdateVacation({
      ...vac,
      status: 'cancelled',
      cancelReason: cancelReason.trim() || null,
      cancelledAt: Date.now(),
      cancelledBy: currentUser?.name || 'Руководитель'
    });
    window.dispatchEvent(
      new CustomEvent('app-toast', {
        detail: {
          title: 'Отпуск отменён',
          message: `Согласованный отпуск сотрудника ${formatShortName(cancelConfirm.user?.name) || ''} отменён, дни возвращены на баланс.`,
          type: 'self'
        }
      })
    );
    setCancelConfirm(null);
    setCancelReason('');
  };

  const handleConfirmUnapprove = async () => {
    if (!unapproveConfirm || !onUpdateVacation) return;
    const { vac } = unapproveConfirm;
    await onUpdateVacation({
      ...vac,
      status: 'pending',
      cancelReason: null,
      cancelledAt: null,
      cancelledBy: null
    });
    window.dispatchEvent(
      new CustomEvent('app-toast', {
        detail: {
          title: 'Согласование отменено',
          message: `Заявка сотрудника ${formatShortName(unapproveConfirm.user?.name) || ''} возвращена в статус «На согласовании».`,
          type: 'self'
        }
      })
    );
    setUnapproveConfirm(null);
  };

  const selectedVacation = useMemo(() => {
    if (selectedVacId === null) return null;
    return filteredMonthVacations.find((v: any) => (v._docId || v.id) === selectedVacId) || null;
  }, [selectedVacId, filteredMonthVacations]);

  const yearOptions = useMemo(() => {
    const base = CURRENT_YEAR;
    return [base - 1, base, base + 1, base + 2];
  }, []);

  if (!isOpen) return null;

  const allExpanded =
    visibleDepartments.length > 0 && visibleDepartments.every((d: string) => expandedDepts.includes(d));

  const toggleExpandAll = () => {
    if (allExpanded) setExpandedDepts([]);
    else setExpandedDepts(visibleDepartments);
  };

  const toggleDept = (dept: string) => {
    if (expandedDepts.includes(dept)) setExpandedDepts(expandedDepts.filter((d) => d !== dept));
    else setExpandedDepts([...expandedDepts, dept]);
  };

  const getStatusBadge = (status: string) => {
    if (status === 'approved')
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-800">
          <CheckCircle2 className="w-3 h-3" /> Согласовано
        </span>
      );
    if (status === 'pending')
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">
          <Clock className="w-3 h-3" /> На согласовании
        </span>
      );
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 border border-dashed border-slate-400">
        <FileText className="w-3 h-3" /> Черновик
      </span>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-gray-50 flex flex-col animate-fadeIn">
      {/* Top Fullscreen Header */}
      <div className="bg-white border-b border-gray-200 px-5 py-3 shadow-2xs flex-shrink-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Month & Year Picker */}
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2 text-gray-900 font-bold text-lg">
              <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-2xs">
                <Calendar className="w-5 h-5" />
              </div>
              <span className="hidden sm:inline">Детальный график:</span>
            </div>

            <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-xl border border-gray-200">
              <button
                type="button"
                onClick={() => changeMonth(viewYear, viewMonth - 1)}
                className="p-1.5 rounded-lg hover:bg-white text-gray-700 transition-colors"
                title="Предыдущий месяц"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <select
                value={viewMonth}
                onChange={(e) => changeMonth(viewYear, Number(e.target.value))}
                className="bg-white border border-gray-200 rounded-lg px-2.5 py-1 text-sm font-bold text-gray-800 outline-none cursor-pointer"
              >
                {FULL_MONTHS.map((mName, idx) => (
                  <option key={mName} value={idx}>
                    {mName}
                  </option>
                ))}
              </select>

              <select
                value={viewYear}
                onChange={(e) => changeMonth(Number(e.target.value), viewMonth)}
                className="bg-white border border-gray-200 rounded-lg px-2.5 py-1 text-sm font-bold text-gray-800 outline-none cursor-pointer"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => changeMonth(viewYear, viewMonth + 1)}
                className="p-1.5 rounded-lg hover:bg-white text-gray-700 transition-colors"
                title="Следующий месяц"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Summary KPI Badges */}
            <div className="hidden xl:flex items-center gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 font-semibold">
                Согласовано: {statusCounts.approved}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                На согласовании: {statusCounts.pending}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 border border-slate-300 font-semibold">
                Черновики: {statusCounts.draft}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 font-semibold">
                Пик одновременно: {peakApprovedInMonth} чел.
              </span>
            </div>
          </div>

          {/* Right Controls */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setShowListPanel((prev) => !prev)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                showListPanel
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-100'
              }`}
            >
              <List className="w-4 h-4" />
              Список месяца ({filteredMonthVacations.length})
            </button>

            <button
              type="button"
              onClick={() =>
                exportVacationsTableToExcel({
                  users: scopedUsers,
                  vacations,
                  holidays,
                  year: viewYear,
                  department: selectedDeptFilter
                })
              }
              className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors"
              title={`Скачать таблицу отпусков за ${viewYear} год`}
            >
              <FileSpreadsheet className="w-4 h-4" />
              Excel ({viewYear})
            </button>

            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-gray-800 hover:bg-gray-900 text-white transition-colors"
              title="Закрыть полноэкранный режим (Esc)"
            >
              <X className="w-4 h-4" />
              Закрыть
            </button>
          </div>
        </div>

        {/* Filters & Status Toggles Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100">
          <div className="flex flex-wrap items-center gap-2">
            {/* Search */}
            <div className="relative min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Поиск сотрудника..."
                className="w-full pl-8 pr-7 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-xs text-gray-800 outline-none focus:bg-white focus:border-blue-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {currentUser?.role === 'ceo' && (
              <div className="flex bg-gray-100 p-0.5 rounded-lg border border-gray-200">
                <button
                  type="button"
                  onClick={() => setCeoFilter('direct')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
                    ceoFilter === 'direct' ? 'bg-white text-purple-700 shadow-2xs' : 'text-gray-500'
                  }`}
                >
                  Мои подчиненные
                </button>
                <button
                  type="button"
                  onClick={() => setCeoFilter('all')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
                    ceoFilter === 'all' ? 'bg-white text-purple-700 shadow-2xs' : 'text-gray-500'
                  }`}
                >
                  Все сотрудники
                </button>
              </div>
            )}

            {(currentUser?.role === 'ceo' || currentUser?.role === 'admin') && (
              <select
                value={selectedDeptFilter}
                onChange={(e) => setSelectedDeptFilter(e.target.value)}
                className="bg-gray-50 border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-gray-700 outline-none"
              >
                <option value="all">Все отделы</option>
                {departments.map((d: string) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setOnlyWithVacations((p) => !p)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                onlyWithVacations
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              Только с отпусками
            </button>

            {visibleDepartments.length > 1 && (
              <button
                type="button"
                onClick={toggleExpandAll}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-gray-50 hover:bg-gray-100 text-gray-600 border border-gray-200"
              >
                <ChevronsUpDown className="w-3.5 h-3.5" />
                {allExpanded ? 'Свернуть' : 'Развернуть'}
              </button>
            )}
          </div>

          {/* Status Toggles */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-gray-400 font-medium mr-1">Статусы:</span>
            <button
              type="button"
              onClick={() => setStatusFilter((s) => ({ ...s, approved: !s.approved }))}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-medium transition-colors ${
                statusFilter.approved
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-gray-500 border-gray-200'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-current" />
              Согласовано ({statusCounts.approved})
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter((s) => ({ ...s, pending: !s.pending }))}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-medium transition-colors ${
                statusFilter.pending
                  ? 'bg-amber-400 text-amber-950 border-amber-400'
                  : 'bg-white text-gray-500 border-gray-200'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-current" />
              На согласовании ({statusCounts.pending})
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter((s) => ({ ...s, draft: !s.draft }))}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-medium transition-colors ${
                statusFilter.draft
                  ? 'bg-slate-600 text-white border-slate-600'
                  : 'bg-white text-gray-500 border-gray-200'
              }`}
            >
              <span className="w-2 h-2 rounded-full border border-current" />
              Черновики ({statusCounts.draft})
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Split: Fullscreen Calendar Grid + Right Details/List Drawer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Calendar Grid Area */}
        <div className="flex-1 overflow-auto bg-white">
          <div className="min-w-[1050px] w-full">
            {/* Sticky Dates & Load Header */}
            <div className="sticky top-0 z-30 bg-gray-50 border-b border-gray-200 shadow-2xs">
              {/* Row 1: Dates */}
              <div className="flex">
                <div className="w-64 flex-shrink-0 px-4 py-2 border-r border-gray-200 text-xs font-bold text-gray-600 uppercase tracking-wider sticky left-0 bg-gray-50 z-40 shadow-[4px_0_10px_-4px_rgba(0,0,0,0.08)] flex items-center justify-between">
                  <span>Сотрудник ({totalVisibleEmployees})</span>
                  <span className="text-[10px] font-medium normal-case text-gray-400">
                    {FULL_MONTHS[viewMonth]}
                  </span>
                </div>
                <div className="flex-1 grid" style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(28px, 1fr))` }}>
                  {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
                    const currentDt = new Date(viewYear, viewMonth, d);
                    const isWe = isWeekend(currentDt, holidays);
                    const isToday = isSameDay(currentDt, todayObj);
                    const weekdayIdx = (currentDt.getDay() + 6) % 7;
                    return (
                      <div
                        key={`fs-hdr-${d}`}
                        className={`flex flex-col items-center justify-center py-1.5 border-r border-gray-200 last:border-r-0 ${
                          isToday
                            ? 'bg-blue-100 text-blue-800 font-bold ring-1 ring-inset ring-blue-300'
                            : isWe
                              ? 'bg-gray-100 text-red-500'
                              : 'bg-white text-gray-700'
                        }`}
                      >
                        <span className="text-[9px] uppercase leading-none opacity-75 mb-0.5">
                          {WEEKDAYS[weekdayIdx]}
                        </span>
                        <span className="text-xs font-bold leading-none">{d}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Row 2: Daily Load Counter (All visible statuses) */}
              <div className="flex border-t border-gray-200 bg-gray-50">
                <div
                  className="w-64 flex-shrink-0 px-4 py-1.5 border-r border-gray-200 text-[11px] font-semibold text-gray-500 sticky left-0 bg-gray-50 z-40 shadow-[4px_0_10px_-4px_rgba(0,0,0,0.08)] flex items-center justify-between"
                  title="Количество сотрудников с активными отпусками (согласовано / на согласовании / черновики) в этот день"
                >
                  <span>Отсутствуют (все статусы)</span>
                  <span className="text-[10px] text-gray-400 font-normal">чел.</span>
                </div>
                <div className="flex-1 grid" style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(28px, 1fr))` }}>
                  {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
                    const st = dailyStats[d] || { approved: [], pending: [], draft: [], total: 0 };
                    const tooltipLines = [
                      `${String(d).padStart(2, '0')}.${String(viewMonth + 1).padStart(2, '0')}.${viewYear}`
                    ];
                    if (st.approved.length) tooltipLines.push(`Согласовано (${st.approved.length}): ${st.approved.join(', ')}`);
                    if (st.pending.length) tooltipLines.push(`На согласовании (${st.pending.length}): ${st.pending.join(', ')}`);
                    if (st.draft.length) tooltipLines.push(`Черновики (${st.draft.length}): ${st.draft.join(', ')}`);
                    if (st.total === 0) tooltipLines.push('Все сотрудники на месте');

                    const loadBg =
                      st.approved.length >= 3
                        ? 'bg-red-100 text-red-700 font-bold'
                        : st.total >= 2
                          ? 'bg-amber-100 text-amber-800 font-bold'
                          : st.total > 0
                            ? 'bg-blue-50 text-blue-700 font-semibold'
                            : 'text-gray-300 bg-gray-50/40';

                    return (
                      <div
                        key={`fs-load-${d}`}
                        className={`flex items-center justify-center text-[11px] py-1 border-r border-gray-200 last:border-r-0 cursor-default ${loadBg}`}
                        title={tooltipLines.join('\n')}
                      >
                        {st.total > 0 ? st.total : '·'}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Empty State */}
            {totalVisibleEmployees === 0 && (
              <div className="p-16 text-center text-gray-500">
                <p className="font-semibold text-gray-700 mb-1">Нет сотрудников по выбранным фильтрам</p>
                <p className="text-xs text-gray-400">
                  Попробуйте сбросить поиск или переключить фильтр «Только с отпусками».
                </p>
              </div>
            )}

            {/* Department & Employee Rows */}
            {visibleDepartments.map((dept: string) => {
              const deptUsers = usersByDept[dept] || [];
              const isExpanded = expandedDepts.includes(dept);

              return (
                <React.Fragment key={`fs-dept-${dept}`}>
                  <div
                    onClick={() => toggleDept(dept)}
                    className="bg-gray-100 hover:bg-gray-200/80 border-b border-gray-200 cursor-pointer flex items-center"
                  >
                    <div className="w-64 flex-shrink-0 px-4 py-2 text-xs font-bold uppercase text-gray-700 sticky left-0 z-10 bg-gray-100 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 truncate">
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 flex-shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 flex-shrink-0" />
                        )}
                        <span className="truncate">{dept}</span>
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-gray-200 text-gray-700 text-[10px] font-semibold normal-case">
                        {deptUsers.length}
                      </span>
                    </div>
                    <div className="flex-1" />
                  </div>

                  {isExpanded &&
                    deptUsers.map((u: any) => {
                      const userMonthVacs = filteredMonthVacations.filter((v: any) => v.userId === u.id);
                      return (
                        <div
                          key={`fs-row-${u._docId || u.id}`}
                          className="flex border-b border-gray-100 min-h-[46px] hover:bg-gray-50/70 transition-colors"
                        >
                          {/* Sticky Employee Cell */}
                          <div className="w-64 flex-shrink-0 px-4 py-1.5 border-r border-gray-200 flex items-center gap-3 text-sm sticky left-0 z-10 bg-white shadow-[4px_0_10px_-4px_rgba(0,0,0,0.05)]">
                            <div className="w-7 h-7 rounded-full bg-gradient-to-br from-gray-100 to-gray-200 flex items-center justify-center font-bold text-xs text-gray-600 border border-gray-200 flex-shrink-0">
                              {u.avatar}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate font-medium text-gray-800 text-xs leading-tight" title={formatShortName(u.name)}>
                                {formatShortName(u.name)}
                              </div>
                              {u.position && (
                                <div className="text-[10px] text-gray-400 truncate leading-tight">{u.position}</div>
                              )}
                            </div>
                          </div>

                          {/* Month Timeline Cells + Continuous Labeled Bars */}
                          <div className="flex-1 relative">
                            {/* Background Day Grid */}
                            <div
                              className="absolute inset-0 grid"
                              style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(28px, 1fr))` }}
                            >
                              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
                                const currentDt = new Date(viewYear, viewMonth, d);
                                const isWe = isWeekend(currentDt, holidays);
                                const isToday = isSameDay(currentDt, todayObj);
                                return (
                                  <div
                                    key={`fs-bg-${u.id}-${d}`}
                                    className={`border-r border-gray-100 last:border-r-0 ${
                                      isToday ? 'bg-blue-50/80' : isWe ? 'bg-gray-50/90' : 'bg-white'
                                    }`}
                                  />
                                );
                              })}
                            </div>

                            {/* Overlay Labeled Vacation Bars */}
                            <div className="relative z-10 h-full flex flex-col justify-center py-1 gap-0.5 pointer-events-none">
                              {userMonthVacs.map((v: any) => {
                                const sObj = parseDateLocalObj(v.startDate);
                                const eObj = parseDateLocalObj(v.endDate);
                                const clampedStartDay =
                                  sObj.getFullYear() < viewYear ||
                                  (sObj.getFullYear() === viewYear && sObj.getMonth() < viewMonth)
                                    ? 1
                                    : sObj.getDate();
                                const clampedEndDay =
                                  eObj.getFullYear() > viewYear ||
                                  (eObj.getFullYear() === viewYear && eObj.getMonth() > viewMonth)
                                    ? daysInMonth
                                    : eObj.getDate();

                                const spanDays = Math.max(1, clampedEndDay - clampedStartDay + 1);
                                const leftPct = ((clampedStartDay - 1) / daysInMonth) * 100;
                                const widthPct = (spanDays / daysInMonth) * 100;
                                const isSelected = selectedVacId === (v._docId || v.id);

                                const barStyle =
                                  v.status === 'approved'
                                    ? 'bg-blue-600 text-white hover:bg-blue-700'
                                    : v.status === 'pending'
                                      ? 'bg-amber-400 text-amber-950 hover:bg-amber-500 border border-amber-500/50'
                                      : 'bg-slate-200 text-slate-800 hover:bg-slate-300 border-2 border-dashed border-slate-500';

                                const shortRange = `${sObj.getDate()}.${String(sObj.getMonth() + 1).padStart(
                                  2,
                                  '0'
                                )}–${eObj.getDate()}.${String(eObj.getMonth() + 1).padStart(2, '0')}`;

                                const statusText =
                                  v.status === 'approved'
                                    ? 'Согласовано'
                                    : v.status === 'pending'
                                      ? 'На согласовании'
                                      : 'Черновик';

                                return (
                                  <div key={`fs-bar-${v._docId || v.id}`} className="relative h-7 w-full">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedVacId(v._docId || v.id);
                                        setShowListPanel(true);
                                      }}
                                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                      className={`pointer-events-auto absolute top-0.5 bottom-0.5 rounded-md px-2 flex items-center gap-1.5 text-[11px] font-semibold shadow-2xs transition-all overflow-hidden whitespace-nowrap ${barStyle} ${
                                        isSelected ? 'ring-2 ring-indigo-600 ring-offset-1 z-20' : ''
                                      }`}
                                      title={`${formatShortName(u.name)} • ${statusText}: ${sObj.toLocaleDateString('ru-RU')} — ${eObj.toLocaleDateString('ru-RU')} (${v.billableDays} дн.)${
                                        v.replacement ? ` • Зам: ${formatShortName(v.replacement.name)}` : ''
                                      }`}
                                    >
                                      <span className="truncate">
                                        {spanDays >= 4
                                          ? `${shortRange} (${v.billableDays} дн.) · ${statusText}${
                                              v.replacement ? ` · Зам: ${formatShortName(v.replacement.name)}` : ''
                                            }`
                                          : spanDays >= 2
                                            ? `${v.billableDays} дн.`
                                            : `${v.billableDays}`}
                                      </span>
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Right Side Details & Month Summary Drawer */}
        {showListPanel && (
          <div className="w-80 lg:w-96 flex-shrink-0 bg-white border-l border-gray-200 flex flex-col min-h-0">
            <div className="p-4 border-b border-gray-200 bg-gray-50 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-gray-800 text-sm">
                  {selectedVacation ? 'Детали отпуска' : `Все отпуска: ${FULL_MONTHS[viewMonth]} ${viewYear}`}
                </h3>
                <p className="text-[11px] text-gray-500">
                  {selectedVacation
                    ? 'Информация и управление заявкой'
                    : `Показано записей: ${filteredMonthVacations.length}`}
                </p>
              </div>
              {selectedVacation ? (
                <button
                  type="button"
                  onClick={() => setSelectedVacId(null)}
                  className="text-xs font-semibold text-blue-600 hover:underline"
                >
                  К списку
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowListPanel(false)}
                  className="p-1 text-gray-400 hover:text-gray-600 rounded"
                  title="Скрыть панель"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {selectedVacation ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl border border-gray-200 bg-gray-50/70 space-y-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-blue-600 text-white flex items-center justify-center font-bold text-sm">
                        {selectedVacation.emp?.avatar || '??'}
                      </div>
                      <div>
                        <div className="font-bold text-gray-900 text-sm">
                          {formatShortName(selectedVacation.emp?.name) || 'Сотрудник'}
                        </div>
                        <div className="text-xs text-gray-500">
                          {selectedVacation.emp?.department}
                          {selectedVacation.emp?.position ? ` · ${selectedVacation.emp.position}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-gray-200 space-y-2 text-xs">
                      <div className="flex justify-between items-center">
                        <span className="text-gray-500">Статус:</span>
                        {getStatusBadge(selectedVacation.status)}
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-gray-500">Период:</span>
                        <span className="font-semibold text-gray-800">
                          {parseDateLocalObj(selectedVacation.startDate).toLocaleDateString('ru-RU')} —{' '}
                          {parseDateLocalObj(selectedVacation.endDate).toLocaleDateString('ru-RU')}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-gray-500">Длительность:</span>
                        <span className="font-bold text-blue-700">{selectedVacation.billableDays} дн.</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-gray-500">Заместитель:</span>
                        <span className="font-medium text-gray-800 flex items-center gap-1">
                          {selectedVacation.replacement ? (
                            <>
                              <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                              {formatShortName(selectedVacation.replacement.name)}
                            </>
                          ) : (
                            <span className="text-gray-400">Не назначен</span>
                          )}
                        </span>
                      </div>
                    </div>

                    {/* Quick Actions for Approver */}
                    {canActOnVacation(selectedVacation.emp) && (
                      <div className="pt-3 border-t border-gray-200 flex flex-col gap-2">
                        {selectedVacation.status === 'pending' &&
                          selectedVacation.emp?.id !== currentUser?.id && (
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => handleQuickApprove(selectedVacation)}
                                className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
                              >
                                <Check className="w-4 h-4" /> Согласовать
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  setModalAnchorY(e.clientY);
                                  setRejectConfirm({ vac: selectedVacation, user: selectedVacation.emp });
                                }}
                                className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-red-100 hover:bg-red-200 text-red-700 text-xs font-semibold transition-colors"
                              >
                                <X className="w-4 h-4" /> Отклонить
                              </button>
                            </div>
                          )}

                        {selectedVacation.status === 'approved' && (
                          <div className="space-y-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                setModalAnchorY(e.clientY);
                                setUnapproveConfirm({ vac: selectedVacation, user: selectedVacation.emp });
                              }}
                              className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold transition-colors"
                            >
                              <RotateCcw className="w-4 h-4" /> Отменить согласование
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                setModalAnchorY(e.clientY);
                                setCancelReason('');
                                setCancelConfirm({ vac: selectedVacation, user: selectedVacation.emp });
                              }}
                              className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold transition-colors"
                            >
                              <Ban className="w-4 h-4" /> Отменить согласованный отпуск
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ) : filteredMonthVacations.length === 0 ? (
                <div className="text-center py-12 text-xs text-gray-400">
                  В этом месяце нет отпусков по выбранным фильтрам.
                </div>
              ) : (
                filteredMonthVacations.map((v: any) => (
                  <div
                    key={`drawer-item-${v._docId || v.id}`}
                    onClick={() => setSelectedVacId(v._docId || v.id)}
                    className="p-3 rounded-xl border border-gray-200 hover:border-blue-300 hover:bg-blue-50/30 cursor-pointer transition-colors space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-gray-800 text-xs">{formatShortName(v.emp?.name) || 'Сотрудник'}</div>
                        <div className="text-[10px] text-gray-400">{v.emp?.department}</div>
                      </div>
                      {getStatusBadge(v.status)}
                    </div>
                    <div className="text-xs text-gray-700 font-medium">
                      {parseDateLocalObj(v.startDate).toLocaleDateString('ru-RU')} —{' '}
                      {parseDateLocalObj(v.endDate).toLocaleDateString('ru-RU')}{' '}
                      <span className="text-blue-600 font-bold">({v.billableDays} дн.)</span>
                    </div>
                    {v.replacement && (
                      <div className="text-[11px] text-gray-500 flex items-center gap-1">
                        <UserCheck className="w-3 h-3 text-emerald-600" /> Зам: {formatShortName(v.replacement.name)}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Cancel Approved Vacation Confirmation Modal */}
      <ViewportModal
        isOpen={!!cancelConfirm}
        onClose={() => {
          setCancelConfirm(null);
          setCancelReason('');
        }}
        anchorY={modalAnchorY}
        zIndexClass="z-[70]"
      >
        {cancelConfirm && (
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 border border-gray-200">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-red-100 text-red-600 flex items-center justify-center">
                <Ban className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-bold text-gray-900">Отмена согласованного отпуска</h4>
                <p className="text-xs text-gray-500">{formatShortName(cancelConfirm.user?.name)}</p>
              </div>
            </div>
            <p className="text-sm text-gray-600 mb-4">
              Отпуск с{' '}
              <b>{parseDateLocalObj(cancelConfirm.vac.startDate).toLocaleDateString('ru-RU')}</b> по{' '}
              <b>{parseDateLocalObj(cancelConfirm.vac.endDate).toLocaleDateString('ru-RU')}</b> (
              {cancelConfirm.vac.billableDays} дн.) будет отменён, а дни вернутся на баланс сотрудника.
            </p>
            <div className="mb-4">
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Причина отмены (необязательно)
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Например: перенос по производственной необходимости"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm outline-none focus:border-red-500"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setCancelConfirm(null);
                  setCancelReason('');
                }}
                className="px-4 py-2 rounded-lg text-sm font-medium bg-gray-100 hover:bg-gray-200 text-gray-700"
              >
                Назад
              </button>
              <button
                type="button"
                onClick={handleConfirmCancel}
                className="px-4 py-2 rounded-lg text-sm font-medium bg-red-600 hover:bg-red-700 text-white"
              >
                Отменить отпуск
              </button>
            </div>
          </div>
        )}
      </ViewportModal>

      {/* Reject Pending Vacation Confirmation Modal */}
      <ViewportModal
        isOpen={!!rejectConfirm}
        onClose={() => setRejectConfirm(null)}
        anchorY={modalAnchorY}
        zIndexClass="z-[70]"
      >
        {rejectConfirm && (
          <div className="bg-white rounded-xl shadow-xl max-w-sm w-full p-6 border border-gray-200 text-center">
            <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto mb-3">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h4 className="font-bold text-gray-900 mb-2">Отклонить заявку?</h4>
            <p className="text-sm text-gray-600 mb-5">
              Заявка сотрудника <b>{formatShortName(rejectConfirm.user?.name)}</b> будет отклонена.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRejectConfirm(null)}
                className="flex-1 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 text-sm font-medium"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleConfirmReject}
                className="flex-1 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-medium"
              >
                Отклонить
              </button>
            </div>
          </div>
        )}
      </ViewportModal>

      {/* Revoke Approval Modal */}
      <ViewportModal
        isOpen={!!unapproveConfirm}
        onClose={() => setUnapproveConfirm(null)}
        anchorY={modalAnchorY}
        zIndexClass="z-[70]"
      >
        {unapproveConfirm && (
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 border border-gray-200">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center">
                <RotateCcw className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-bold text-gray-900">Отменить согласование?</h4>
                <p className="text-xs text-gray-500">{formatShortName(unapproveConfirm.user?.name)}</p>
              </div>
            </div>
            <p className="text-sm text-gray-600 mb-5">
              Согласование отпуска с{' '}
              <b>{parseDateLocalObj(unapproveConfirm.vac.startDate).toLocaleDateString('ru-RU')}</b> по{' '}
              <b>{parseDateLocalObj(unapproveConfirm.vac.endDate).toLocaleDateString('ru-RU')}</b> (
              {unapproveConfirm.vac.billableDays} дн.) будет снято, а заявка перейдёт в статус <b>«На согласовании»</b>.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUnapproveConfirm(null)}
                className="px-4 py-2 rounded-lg text-sm font-medium bg-gray-100 hover:bg-gray-200 text-gray-700"
              >
                Назад
              </button>
              <button
                type="button"
                onClick={handleConfirmUnapprove}
                className="px-4 py-2 rounded-lg text-sm font-medium bg-amber-600 hover:bg-amber-700 text-white"
              >
                Перевести на согласование
              </button>
            </div>
          </div>
        )}
      </ViewportModal>
    </div>
  );
};
