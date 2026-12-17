import React, { useState, useMemo, useEffect } from 'react';
import {
  Search,
  X,
  Check,
  Ban,
  AlertTriangle,
  ShieldAlert,
  Calendar,
  Users,
  UserCheck,
  CheckCircle2,
  Clock,
  FileText,
  Info,
  Sparkles,
  Filter,
  RotateCcw,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import emailjs from '@emailjs/browser';
import { useAppContext } from '../context/AppContext';
import {
  parseDateLocalObj,
  parseDateLocal,
  isWeekend,
  isHoliday,
  isSameDay,
  countBillableDays,
  formatShortName
} from '../lib/utils';
import { FULL_MONTHS, MONTHS_SHORT, CURRENT_YEAR } from '../lib/constants';
import { analyzeVacationRequest, VacationRiskFlag } from '../lib/riskAnalyzer';
import { ViewportModal } from './ViewportModal';

interface VacationRequestsTabProps {
  onUpdateVacation: (vacation: any) => Promise<void> | void;
}

type StatusTab = 'pending' | 'approved' | 'closed' | 'all';

export const VacationRequestsTab: React.FC<VacationRequestsTabProps> = ({ onUpdateVacation }) => {
  const { currentUser, users, departments, vacations, holidays, logAction, emailTemplates } = useAppContext();

  const [statusTab, setStatusTab] = useState<StatusTab>('pending');
  const [approvedYear, setApprovedYear] = useState<number | 'all'>(CURRENT_YEAR);
  const [ceoScope, setCeoScope] = useState<'direct' | 'all'>('all');
  const [selectedDept, setSelectedDept] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [onlyWithRisks, setOnlyWithRisks] = useState<boolean>(false);
  const [selectedId, setSelectedId] = useState<string | number | null>(null);
  const [calendarScope, setCalendarScope] = useState<'dept' | 'all'>('dept');
  const [showAllQueue, setShowAllQueue] = useState<boolean>(false);

  // Interactive modals
  const [approveConfirm, setApproveConfirm] = useState<{ vac: any; analysis: any } | null>(null);
  const [rejectModal, setRejectModal] = useState<any>(null);
  const [cancelModal, setCancelModal] = useState<any>(null);
  const [unapproveModal, setUnapproveModal] = useState<any>(null);
  const [cancelReason, setCancelReason] = useState<string>('');
  const [modalAnchorY, setModalAnchorY] = useState<number | null>(null);

  // Determine which requests this approver manages
  const scopedVacations = useMemo(() => {
    return vacations
      .filter((v: any) => {
        const reqUser = users.find((u: any) => u.id === v.userId);
        if (!reqUser || reqUser.role === 'admin') return false;
        if (v.status === 'draft') return false;

        if (currentUser.role === 'manager') {
          return reqUser.department === currentUser.department && reqUser.role === 'employee';
        }
        if (currentUser.role === 'ceo') {
          if (reqUser.id === currentUser.id) return false;
          if (ceoScope === 'direct') {
            return (
              reqUser.role === 'manager' ||
              (reqUser.role === 'employee' &&
                !users.some((u: any) => u.department === reqUser.department && u.role === 'manager'))
            );
          }
          return true;
        }
        // admin
        return true;
      })
      .map((v: any) => {
        const emp = users.find((u: any) => u.id === v.userId);
        const analysis = analyzeVacationRequest(v, emp, users, vacations, holidays);
        return {
          ...v,
          emp,
          analysis
        };
      })
      .sort((a: any, b: any) => {
        // Pending first, then nearest startDate
        if (a.status === 'pending' && b.status !== 'pending') return -1;
        if (a.status !== 'pending' && b.status === 'pending') return 1;
        return parseDateLocal(a.startDate) - parseDateLocal(b.startDate);
      });
  }, [vacations, users, currentUser, ceoScope, holidays]);

  const { availableApprovedYears, approvedCountsByYear } = useMemo(() => {
    const yearSet = new Set<number>([CURRENT_YEAR]);
    const counts: Record<number, number> = {};
    scopedVacations.forEach((v: any) => {
      if (v.status !== 'approved') return;
      const sY = parseDateLocalObj(v.startDate).getFullYear();
      const eY = parseDateLocalObj(v.endDate).getFullYear();
      yearSet.add(sY);
      yearSet.add(eY);
      counts[sY] = (counts[sY] || 0) + 1;
      if (eY !== sY) {
        counts[eY] = (counts[eY] || 0) + 1;
      }
    });
    const years = Array.from(yearSet).sort((a, b) => a - b);
    return { availableApprovedYears: years, approvedCountsByYear: counts };
  }, [scopedVacations]);

  const statusCounts = useMemo(() => {
    let pending = 0;
    let approvedTotal = 0;
    let approvedForYear = 0;
    let closed = 0;
    scopedVacations.forEach((v: any) => {
      if (v.status === 'pending') pending++;
      else if (v.status === 'approved') {
        approvedTotal++;
        if (approvedYear === 'all') {
          approvedForYear++;
        } else {
          const sY = parseDateLocalObj(v.startDate).getFullYear();
          const eY = parseDateLocalObj(v.endDate).getFullYear();
          if (sY === approvedYear || eY === approvedYear) approvedForYear++;
        }
      } else if (v.status === 'rejected' || v.status === 'cancelled') closed++;
    });
    return { pending, approved: approvedForYear, approvedTotal, closed, all: scopedVacations.length };
  }, [scopedVacations, approvedYear]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedVacations.filter((item: any) => {
      if (statusTab === 'pending' && item.status !== 'pending') return false;
      if (statusTab === 'approved') {
        if (item.status !== 'approved') return false;
        if (approvedYear !== 'all') {
          const sY = parseDateLocalObj(item.startDate).getFullYear();
          const eY = parseDateLocalObj(item.endDate).getFullYear();
          if (sY !== approvedYear && eY !== approvedYear) return false;
        }
      }
      if (statusTab === 'closed' && item.status !== 'rejected' && item.status !== 'cancelled') return false;

      if (selectedDept !== 'all' && item.emp?.department !== selectedDept) return false;
      if (q) {
        const n = (item.emp?.name || '').toLowerCase();
        const p = (item.emp?.position || '').toLowerCase();
        const d = (item.emp?.department || '').toLowerCase();
        if (!n.includes(q) && !p.includes(q) && !d.includes(q)) return false;
      }
      if (onlyWithRisks && item.analysis.risks.length === 0) {
        return false;
      }
      return true;
    });
  }, [scopedVacations, statusTab, approvedYear, selectedDept, searchQuery, onlyWithRisks]);

  useEffect(() => {
    setShowAllQueue(false);
  }, [statusTab, approvedYear, selectedDept, searchQuery, onlyWithRisks]);

  const QUEUE_INITIAL_LIMIT = 15;
  const displayedQueue = useMemo(() => {
    if (showAllQueue || filteredRequests.length <= QUEUE_INITIAL_LIMIT) {
      return filteredRequests;
    }
    const sliced = filteredRequests.slice(0, QUEUE_INITIAL_LIMIT);
    if (selectedId !== null && !sliced.some((r: any) => (r._docId || r.id) === selectedId)) {
      const selected = filteredRequests.find((r: any) => (r._docId || r.id) === selectedId);
      if (selected) return [...sliced, selected];
    }
    return sliced;
  }, [filteredRequests, showAllQueue, selectedId]);

  useEffect(() => {
    const parentIFrame = (window as any).parentIFrame;
    if (parentIFrame && typeof parentIFrame.size === 'function') {
      const timer = window.setTimeout(() => parentIFrame.size(), 60);
      return () => window.clearTimeout(timer);
    }
  }, [statusTab, approvedYear, selectedId, showAllQueue, filteredRequests.length]);

  // Auto-select first matching request when filter changes or initial mount
  useEffect(() => {
    if (filteredRequests.length === 0) {
      setSelectedId(null);
      return;
    }
    const stillExists = filteredRequests.some((r: any) => (r._docId || r.id) === selectedId);
    if (!stillExists) {
      setSelectedId(filteredRequests[0]._docId || filteredRequests[0].id);
    }
  }, [filteredRequests, selectedId]);

  const selectedItem = useMemo(() => {
    if (selectedId === null) return null;
    return filteredRequests.find((r: any) => (r._docId || r.id) === selectedId) || null;
  }, [filteredRequests, selectedId]);

  const handleApproveClick = (item: any, anchorY?: number) => {
    const hasWarnings = item.analysis.risks.some((r: VacationRiskFlag) => r.severity === 'high' || r.severity === 'medium');
    if (hasWarnings) {
      setModalAnchorY(typeof anchorY === 'number' ? anchorY : null);
      setApproveConfirm({ vac: item, analysis: item.analysis });
    } else {
      executeApprove(item);
    }
  };

  const executeApprove = async (item: any) => {
    const { emp, analysis: _a, ...cleanVac } = item;
    await onUpdateVacation({ ...cleanVac, status: 'approved' });
    logAction(
      'APPROVE_VACATION',
      `Согласован отпуск сотрудника ${formatShortName(emp?.name) || ''}`,
      cleanVac.id,
      cleanVac,
      { ...cleanVac, status: 'approved' }
    );
    window.dispatchEvent(
      new CustomEvent('app-toast', {
        detail: {
          title: 'Заявка согласована',
          message: `Отпуск сотрудника ${formatShortName(emp?.name) || ''} успешно согласован.`,
          type: 'success'
        }
      })
    );
    setApproveConfirm(null);
  };

  const executeReject = async () => {
    if (!rejectModal) return;
    const { emp, analysis: _a, ...cleanVac } = rejectModal;
    await onUpdateVacation({ ...cleanVac, status: 'rejected' });
    logAction(
      'REJECT_VACATION',
      `Отклонен отпуск сотрудника ${formatShortName(emp?.name) || ''}`,
      cleanVac.id,
      cleanVac,
      { ...cleanVac, status: 'rejected' }
    );

    window.dispatchEvent(
      new CustomEvent('app-toast', {
        detail: {
          title: 'Заявка отклонена',
          message: `Отправлено уведомление сотруднику ${formatShortName(emp?.name) || ''}.`,
          type: 'email'
        }
      })
    );

    try {
      const subject = emailTemplates?.rejectionSubject || 'Заявка на отпуск отклонена';
      let message =
        emailTemplates?.rejectionMessage ||
        'Здравствуйте, {{name}}. Ваша заявка на отпуск с {{startDate}} по {{endDate}} была отклонена руководителем.';
      message = message
        .replace(/{{name}}/g, formatShortName(emp?.name) || '')
        .replace(/{{startDate}}/g, parseDateLocalObj(cleanVac.startDate).toLocaleDateString())
        .replace(/{{endDate}}/g, parseDateLocalObj(cleanVac.endDate).toLocaleDateString());

      await emailjs.send(
        'service_0rphyiq',
        'template_ledfu5o',
        {
          to_email: emp?.email,
          to_name: formatShortName(emp?.name),
          cc_emails: emailTemplates?.rejectionCc || '',
          subject,
          message
        },
        '5Q8hmgz0oZzkUr87Z'
      );
    } catch (e: any) {
      console.error('Error sending rejection email:', e);
    }

    setRejectModal(null);
  };

  const executeCancel = async () => {
    if (!cancelModal) return;
    const { emp, analysis: _a, ...cleanVac } = cancelModal;
    await onUpdateVacation({
      ...cleanVac,
      status: 'cancelled',
      cancelReason: cancelReason.trim() || null,
      cancelledAt: Date.now(),
      cancelledBy: currentUser.name
    });
    window.dispatchEvent(
      new CustomEvent('app-toast', {
        detail: {
          title: 'Отпуск отменён',
          message: `Согласованный отпуск сотрудника ${formatShortName(emp?.name) || ''} отменён, дни возвращены на баланс.`,
          type: 'self'
        }
      })
    );
    setCancelModal(null);
    setCancelReason('');
  };

  const executeUnapprove = async () => {
    if (!unapproveModal) return;
    const { emp, analysis: _a, ...cleanVac } = unapproveModal;
    await onUpdateVacation({
      ...cleanVac,
      status: 'pending',
      cancelReason: null,
      cancelledAt: null,
      cancelledBy: null
    });
    window.dispatchEvent(
      new CustomEvent('app-toast', {
        detail: {
          title: 'Согласование отменено',
          message: `Заявка сотрудника ${formatShortName(emp?.name) || ''} возвращена в статус «На согласовании».`,
          type: 'self'
        }
      })
    );
    setUnapproveModal(null);
  };

  // Interactive month timeline dates for selectedItem
  const monthTimelineData = useMemo(() => {
    if (!selectedItem) return null;
    const sObj = parseDateLocalObj(selectedItem.startDate);
    const year = sObj.getFullYear();
    const month = sObj.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const monthStartMs = new Date(year, month, 1).getTime();
    const monthEndMs = new Date(year, month + 1, 0).getTime();

    const colleaguesInMonth = vacations
      .filter((v: any) => {
        if (v.userId === selectedItem.userId) return false;
        if (v.status === 'rejected' || v.status === 'cancelled') return false;
        const u = users.find((usr: any) => usr.id === v.userId);
        if (!u || u.role === 'admin') return false;
        if (calendarScope === 'dept' && u.department !== selectedItem.emp?.department) return false;
        const vs = parseDateLocal(v.startDate);
        const ve = parseDateLocal(v.endDate);
        return vs <= monthEndMs && ve >= monthStartMs;
      })
      .map((v: any) => ({
        vacation: v,
        user: users.find((usr: any) => usr.id === v.userId)
      }))
      .sort((a: any, b: any) => parseDateLocal(a.vacation.startDate) - parseDateLocal(b.vacation.startDate));

    return {
      year,
      month,
      daysInMonth,
      colleaguesInMonth
    };
  }, [selectedItem, vacations, users, calendarScope]);

  const getStatusLabel = (status: string) => {
    if (status === 'pending') return 'На согласовании';
    if (status === 'approved') return 'Согласовано';
    if (status === 'rejected') return 'Отклонено';
    if (status === 'cancelled') return 'Отменён';
    return status;
  };

  const getStatusColor = (status: string) => {
    if (status === 'pending') return 'text-amber-700';
    if (status === 'approved') return 'text-emerald-700';
    if (status === 'rejected') return 'text-red-700';
    return 'text-slate-500';
  };

  const getSeverityBadgeStyle = (severity: string) => {
    if (severity === 'high') return 'bg-red-50 border-red-200 text-red-900';
    if (severity === 'medium') return 'bg-amber-50 border-amber-200 text-amber-900';
    return 'bg-slate-50 border-slate-200 text-slate-800';
  };

  const getSeverityText = (severity: string) => {
    if (severity === 'high') return 'Высокий риск';
    if (severity === 'medium') return 'Средний риск';
    return 'К сведению';
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden animate-fadeIn">
      {/* Top Filter & Controls Bar */}
      <div className="px-5 py-4 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setStatusTab('pending')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                statusTab === 'pending'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              На согласовании ({statusCounts.pending})
            </button>
            <button
              type="button"
              onClick={() => setStatusTab('approved')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                statusTab === 'approved'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Согласованные ({statusCounts.approved})
            </button>
            <button
              type="button"
              onClick={() => setStatusTab('closed')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                statusTab === 'closed'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Отклонённые / Отменённые ({statusCounts.closed})
            </button>
            <button
              type="button"
              onClick={() => setStatusTab('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                statusTab === 'all'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Все ({statusCounts.all})
            </button>
          </div>

          {currentUser.role === 'ceo' && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setCeoScope('all')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  ceoScope === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Вся компания
              </button>
              <button
                type="button"
                onClick={() => setCeoScope('direct')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  ceoScope === 'direct' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Прямые подчинённые
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по сотруднику или отделу..."
              className="w-full pl-8 pr-7 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 outline-none focus:bg-white focus:border-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {(currentUser.role === 'ceo' || currentUser.role === 'admin') && (
            <select
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 outline-none cursor-pointer"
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
            onClick={() => setOnlyWithRisks((p) => !p)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
              onlyWithRisks
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            Только с рисками
          </button>
        </div>
      </div>

      {/* Year Switcher for Approved Requests */}
      {statusTab === 'approved' && (
        <div className="px-5 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-semibold text-slate-600">Год согласованных отпусков:</span>
            <div className="flex items-center gap-1 p-0.5 bg-white border border-slate-200 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  const base = approvedYear === 'all' ? CURRENT_YEAR : approvedYear;
                  setApprovedYear(base - 1);
                }}
                className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors"
                title="Предыдущий год"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              {availableApprovedYears.map((yr) => (
                <button
                  key={`app-yr-${yr}`}
                  type="button"
                  onClick={() => setApprovedYear(yr)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors tabular-nums whitespace-nowrap ${
                    approvedYear === yr
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {yr} ({approvedCountsByYear[yr] || 0})
                </button>
              ))}
              <button
                type="button"
                onClick={() => setApprovedYear('all')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors tabular-nums whitespace-nowrap ${
                  approvedYear === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                Все годы ({statusCounts.approvedTotal})
              </button>
              <button
                type="button"
                onClick={() => {
                  const base = approvedYear === 'all' ? CURRENT_YEAR : approvedYear;
                  setApprovedYear(base + 1);
                }}
                className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors"
                title="Следующий год"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          {approvedYear !== 'all' && (
            <span className="text-[11px] text-slate-500 tabular-nums">
              Показаны согласованные отпуска за {approvedYear} г.
            </span>
          )}
        </div>
      )}

      {/* Main Master-Detail Split (single natural page scroll, no nested vertical scrollbars) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 items-start">
        {/* Left Queue */}
        <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/40 divide-y divide-slate-200">
          {filteredRequests.length === 0 ? (
            <div className="p-10 text-center text-slate-500">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2 opacity-80" />
              <p className="text-sm font-semibold text-slate-700">Заявок в этом списке нет</p>
              <p className="text-xs text-slate-400 mt-1">
                {statusTab === 'pending'
                  ? 'Все текущие заявки уже обработаны.'
                  : statusTab === 'approved' && approvedYear !== 'all'
                    ? `За ${approvedYear} год согласованных отпусков не найдено.`
                    : 'Попробуйте изменить фильтры или строку поиска.'}
              </p>
            </div>
          ) : (
            displayedQueue.map((item: any) => {
              const itemId = item._docId || item.id;
              const isSelected = itemId === selectedId;
              const { emp, analysis } = item;
              const startStr = parseDateLocalObj(item.startDate).toLocaleDateString('ru-RU');
              const endStr = parseDateLocalObj(item.endDate).toLocaleDateString('ru-RU');
              const riskCount = analysis.risks.length;
              const highCount = analysis.risks.filter((r: VacationRiskFlag) => r.severity === 'high').length;

              return (
                <button
                  key={itemId}
                  type="button"
                  onClick={() => setSelectedId(itemId)}
                  className={`w-full text-left px-4 py-3.5 transition-colors flex flex-col gap-1.5 ${
                    isSelected ? 'bg-blue-50/80' : 'hover:bg-white bg-transparent'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-slate-900 truncate">
                        {formatShortName(emp?.name) || 'Сотрудник'}
                      </div>
                      <div className="text-xs text-slate-500 truncate mt-0.5">
                        {emp?.department}
                        {emp?.position ? ` · ${emp.position}` : ''}
                      </div>
                    </div>
                    <span className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${getStatusColor(item.status)}`}>
                      {getStatusLabel(item.status)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-700 tabular-nums pt-0.5">
                    <span>
                      {startStr} — {endStr}
                    </span>
                    <span className="font-semibold text-slate-900">
                      {analysis.billableDays} дн.
                      {analysis.extendedSpanDays > analysis.billableDays && (
                        <span className="text-slate-400 font-normal"> (вне работы {analysis.extendedSpanDays})</span>
                      )}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-[11px] pt-0.5 flex-wrap">
                    {highCount > 0 ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        Рисков: {riskCount} (критичных: {highCount})
                      </span>
                    ) : riskCount > 0 ? (
                      <span className="inline-flex items-center gap-1 font-medium text-amber-700">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Замечаний: {riskCount}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Без рисков
                      </span>
                    )}

                    {analysis.sameDeptOverlaps.length > 0 && (
                      <>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="text-slate-600 tabular-nums">
                          В отделе в эти даты: {analysis.sameDeptOverlaps.length}
                        </span>
                      </>
                    )}
                  </div>
                </button>
              );
            })
          )}
          {!showAllQueue && filteredRequests.length > displayedQueue.length && (
            <div className="p-3 bg-white text-center">
              <button
                type="button"
                onClick={() => setShowAllQueue(true)}
                className="w-full py-2 px-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors"
              >
                Показать ещё ({filteredRequests.length - displayedQueue.length})
              </button>
            </div>
          )}
        </div>

        {/* Right Interactive Workbench */}
        <div className="lg:col-span-8 bg-white">
          {!selectedItem ? (
            <div className="h-full min-h-[400px] flex flex-col items-center justify-center p-10 text-center text-slate-400">
              <Calendar className="w-10 h-10 mb-3 opacity-40" />
              <p className="text-sm font-medium text-slate-600">Выберите заявку из списка слева</p>
              <p className="text-xs text-slate-400 mt-1 max-w-sm">
                Здесь появятся пересечения по датам и месяцу, нагрузка на отдел и автоматическая проверка рисков.
              </p>
            </div>
          ) : (
            (() => {
              const { emp, analysis } = selectedItem;
              const replacement = selectedItem.replacementId
                ? users.find((u: any) => u.id === selectedItem.replacementId)
                : null;
              const sObj = parseDateLocalObj(selectedItem.startDate);
              const eObj = parseDateLocalObj(selectedItem.endDate);

              return (
                <div className="divide-y divide-slate-200">
                  {/* 1. Request Summary & Decision Actions */}
                  <div className="p-6 space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex items-center gap-3.5">
                        <div className="w-12 h-12 rounded-xl bg-slate-900 text-white flex items-center justify-center font-bold text-base shrink-0">
                          {emp?.avatar || '??'}
                        </div>
                        <div>
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <h2 className="text-lg font-bold text-slate-900">{formatShortName(emp?.name)}</h2>
                            <span className={`text-xs font-semibold ${getStatusColor(selectedItem.status)}`}>
                              {getStatusLabel(selectedItem.status)}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span>{emp?.department}</span>
                            {emp?.position && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{emp.position}</span>
                              </>
                            )}
                            {emp?.hireDate && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  В компании с {parseDateLocalObj(emp.hireDate).toLocaleDateString('ru-RU')}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Primary Decisions */}
                      <div className="flex items-center gap-2 flex-wrap">
                        {selectedItem.status === 'pending' && selectedItem.userId !== currentUser.id && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => handleApproveClick(selectedItem, e.clientY)}
                              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                            >
                              <Check className="w-4 h-4" />
                              Согласовать
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                setModalAnchorY(e.clientY);
                                setRejectModal(selectedItem);
                              }}
                              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                            >
                              <X className="w-4 h-4" />
                              Отклонить
                            </button>
                          </>
                        )}
                        {selectedItem.status === 'approved' && currentUser.role !== 'employee' && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                setModalAnchorY(e.clientY);
                                setUnapproveModal(selectedItem);
                              }}
                              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                              title="Вернуть заявку в статус «На согласовании» без удаления"
                            >
                              <RotateCcw className="w-4 h-4" />
                              Отменить согласование
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                setModalAnchorY(e.clientY);
                                setCancelReason('');
                                setCancelModal(selectedItem);
                              }}
                              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                            >
                              <Ban className="w-4 h-4" />
                              Отменить отпуск
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Key Metrics Grid (Tabular Numerals, flat hairline cells) */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 border border-slate-200 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-slate-50/50">
                      <div className="p-3.5">
                        <div className="text-[11px] text-slate-500">Запрошенный период</div>
                        <div className="text-sm font-bold text-slate-900 mt-0.5 tabular-nums">
                          {sObj.toLocaleDateString('ru-RU')} — {eObj.toLocaleDateString('ru-RU')}
                        </div>
                      </div>
                      <div className="p-3.5">
                        <div className="text-[11px] text-slate-500">Дней по квоте / Вне работы</div>
                        <div className="text-sm font-bold text-slate-900 mt-0.5 tabular-nums">
                          {analysis.billableDays} дн.
                          <span className="text-slate-500 font-normal"> / {analysis.extendedSpanDays} календ.</span>
                        </div>
                      </div>
                      <div className="p-3.5">
                        <div className="text-[11px] text-slate-500">Остаток на {sObj.getFullYear()} г.</div>
                        <div className="text-sm font-bold text-slate-900 mt-0.5 tabular-nums">
                          {analysis.yearStats.remainingDays} из {analysis.yearStats.totalAllowance} дн.
                        </div>
                      </div>
                      <div className="p-3.5">
                        <div className="text-[11px] text-slate-500">Заместитель</div>
                        <div className="text-sm font-semibold text-slate-900 mt-0.5 truncate flex items-center gap-1">
                          {replacement ? (
                            <>
                              <UserCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span className="truncate">{formatShortName(replacement.name)}</span>
                            </>
                          ) : (
                            <span className="text-slate-400 font-normal">Не указан</span>
                          )}
                        </div>
                      </div>
                    </div>

                    {selectedItem.status === 'cancelled' && (selectedItem.cancelReason || selectedItem.cancelledBy) && (
                      <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                        <b>Причина отмены:</b> {selectedItem.cancelReason || 'не указана'}
                        {selectedItem.cancelledBy ? ` · Отменил: ${formatShortName(selectedItem.cancelledBy)}` : ''}
                      </div>
                    )}
                  </div>

                  {/* 2. Risk & Abuse Diagnostics */}
                  <div className="p-6 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                        <ShieldAlert className="w-4 h-4 text-slate-700" />
                        Анализ рисков и злоупотреблений
                      </h3>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {analysis.risks.length === 0
                          ? 'Замечаний нет'
                          : `Обнаружено сигналов: ${analysis.risks.length}`}
                      </span>
                    </div>

                    {analysis.risks.length === 0 ? (
                      <div className="border border-emerald-200 bg-emerald-50/50 rounded-lg p-3.5 text-xs text-emerald-800 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        Пересечений по отделу, конфликтных паттернов (серии подряд, «мостики» к праздникам) и нарушений квоты не обнаружено.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {analysis.risks.map((risk: VacationRiskFlag) => (
                          <div
                            key={risk.id}
                            className={`border rounded-lg p-3.5 flex items-start justify-between gap-3 ${getSeverityBadgeStyle(
                              risk.severity
                            )}`}
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-bold">{risk.title}</span>
                                <span className="text-[11px] opacity-75">· {getSeverityText(risk.severity)}</span>
                              </div>
                              <p className="text-xs opacity-90 leading-relaxed">{risk.description}</p>
                              {risk.evidence && (
                                <p className="text-[11px] font-medium opacity-80 tabular-nums pt-0.5">
                                  {risk.evidence}
                                </p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 3. Interactive Month Context Timeline */}
                  {monthTimelineData && (
                    <div className="p-6 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                            <Calendar className="w-4 h-4 text-slate-700" />
                            Контекст на {FULL_MONTHS[monthTimelineData.month]} {monthTimelineData.year} г.
                          </h3>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Синим — запрошенный отпуск, пунктиром — примыкающие выходные/праздники, ниже — коллеги в этом месяце
                          </p>
                        </div>
                        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                          <button
                            type="button"
                            onClick={() => setCalendarScope('dept')}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                              calendarScope === 'dept' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                            }`}
                          >
                            Отдел ({emp?.department})
                          </button>
                          <button
                            type="button"
                            onClick={() => setCalendarScope('all')}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                              calendarScope === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                            }`}
                          >
                            Вся компания
                          </button>
                        </div>
                      </div>

                      <div className="border border-slate-200 rounded-lg overflow-x-auto">
                        <div className="min-w-[740px]">
                          {/* Days Header */}
                          <div className="flex border-b border-slate-200 bg-slate-50">
                            <div className="w-44 shrink-0 px-3 py-2 text-[11px] font-semibold text-slate-600 border-r border-slate-200">
                              Сотрудник
                            </div>
                            <div
                              className="flex-1 grid"
                              style={{ gridTemplateColumns: `repeat(${monthTimelineData.daysInMonth}, minmax(20px, 1fr))` }}
                            >
                              {Array.from({ length: monthTimelineData.daysInMonth }, (_, i) => i + 1).map((d) => {
                                const dt = new Date(monthTimelineData.year, monthTimelineData.month, d);
                                const hol = isHoliday(dt, holidays);
                                const we = isWeekend(dt, holidays);
                                return (
                                  <div
                                    key={`tl-d-${d}`}
                                    title={hol ? 'Государственный праздник' : undefined}
                                    className={`text-center text-[10px] py-1.5 border-r border-slate-200 last:border-r-0 tabular-nums ${
                                      hol
                                        ? 'bg-red-50 text-red-700 font-bold'
                                        : we
                                          ? 'bg-slate-100 text-slate-500'
                                          : 'text-slate-700 font-medium'
                                    }`}
                                  >
                                    {d}
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {/* Requesting Employee Row */}
                          <div className="flex border-b border-slate-200 bg-blue-50/30">
                            <div className="w-44 shrink-0 px-3 py-2 text-xs font-bold text-slate-900 border-r border-slate-200 truncate">
                              {formatShortName(emp?.name)}
                            </div>
                            <div
                              className="flex-1 grid"
                              style={{ gridTemplateColumns: `repeat(${monthTimelineData.daysInMonth}, minmax(20px, 1fr))` }}
                            >
                              {Array.from({ length: monthTimelineData.daysInMonth }, (_, i) => i + 1).map((d) => {
                                const dt = new Date(monthTimelineData.year, monthTimelineData.month, d);
                                const dMs = dt.getTime();
                                const inReq = dMs >= sObj.getTime() && dMs <= eObj.getTime();
                                const inExtended =
                                  !inReq &&
                                  dMs >= analysis.extendedStart.getTime() &&
                                  dMs <= analysis.extendedEnd.getTime();
                                const hol = isHoliday(dt, holidays);
                                const we = isWeekend(dt, holidays);

                                return (
                                  <div
                                    key={`tl-self-${d}`}
                                    className={`h-8 border-r border-slate-100 last:border-r-0 relative flex items-center justify-center ${
                                      hol ? 'bg-red-50/50' : we ? 'bg-slate-50' : ''
                                    }`}
                                    title={
                                      inReq
                                        ? hol
                                          ? `${d}.${monthTimelineData.month + 1}: праздник внутри заявки (не списывается)`
                                          : `${d}.${monthTimelineData.month + 1}: запрошенный отпуск`
                                        : inExtended
                                          ? `${d}.${monthTimelineData.month + 1}: примыкающий выходной/праздник («мостик»)`
                                          : undefined
                                    }
                                  >
                                    {inReq && (
                                      <div
                                        className={`w-full h-5 mx-0.5 rounded-sm ${
                                          hol
                                            ? 'bg-red-400/80 border border-red-600'
                                            : 'bg-blue-600'
                                        }`}
                                      />
                                    )}
                                    {inExtended && (
                                      <div className="w-full h-5 mx-0.5 rounded-sm border border-dashed border-amber-500 bg-amber-100/70" />
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {/* Colleagues in the Same Month */}
                          {monthTimelineData.colleaguesInMonth.length === 0 ? (
                            <div className="px-4 py-4 text-xs text-slate-400 text-center">
                              Других отпусков {calendarScope === 'dept' ? 'в отделе' : 'по компании'} в этом месяце нет.
                            </div>
                          ) : (
                            monthTimelineData.colleaguesInMonth.map(({ vacation: cv, user: cu }: any) => {
                              const cs = parseDateLocal(cv.startDate);
                              const ce = parseDateLocal(cv.endDate);
                              const isOverlapping = cs <= eObj.getTime() && ce >= sObj.getTime();
                              return (
                                <div
                                  key={`tl-col-${cv._docId || cv.id}`}
                                  className="flex border-b border-slate-100 last:border-b-0 hover:bg-slate-50/70"
                                >
                                  <div
                                    className="w-44 shrink-0 px-3 py-2 text-xs text-slate-700 border-r border-slate-200 truncate flex items-center justify-between gap-1"
                                    title={`${formatShortName(cu?.name)} (${cu?.department})`}
                                  >
                                    <span className="truncate">
                                      {formatShortName(cu?.name)}
                                      {cv.userId === selectedItem.replacementId ? ' (Зам.)' : ''}
                                    </span>
                                    {isOverlapping && (
                                      <span className="text-[10px] font-bold text-red-600 shrink-0">!</span>
                                    )}
                                  </div>
                                  <div
                                    className="flex-1 grid"
                                    style={{
                                      gridTemplateColumns: `repeat(${monthTimelineData.daysInMonth}, minmax(20px, 1fr))`
                                    }}
                                  >
                                    {Array.from({ length: monthTimelineData.daysInMonth }, (_, i) => i + 1).map((d) => {
                                      const dt = new Date(monthTimelineData.year, monthTimelineData.month, d);
                                      const dMs = dt.getTime();
                                      const inCol = dMs >= cs && dMs <= ce;
                                      const bothOff = inCol && dMs >= sObj.getTime() && dMs <= eObj.getTime();
                                      const we = isWeekend(dt, holidays);

                                      return (
                                        <div
                                          key={`tl-c-${cv.id}-${d}`}
                                          className={`h-7 border-r border-slate-100 last:border-r-0 flex items-center justify-center ${
                                            we ? 'bg-slate-50/70' : ''
                                          }`}
                                          title={
                                            inCol
                                              ? `${formatShortName(cu?.name)}: ${parseDateLocalObj(cv.startDate).toLocaleDateString(
                                                  'ru-RU'
                                                )} — ${parseDateLocalObj(cv.endDate).toLocaleDateString('ru-RU')} (${getStatusLabel(
                                                  cv.status
                                                )})`
                                              : undefined
                                          }
                                        >
                                          {inCol && (
                                            <div
                                              className={`w-full h-4 mx-0.5 rounded-sm ${
                                                bothOff
                                                  ? 'bg-red-500'
                                                  : cv.status === 'approved'
                                                    ? 'bg-emerald-500'
                                                    : cv.status === 'pending'
                                                      ? 'bg-amber-400'
                                                      : 'bg-slate-300 border border-dashed border-slate-500'
                                              }`}
                                            />
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 4. Overlaps & Same-Month Breakdown */}
                  <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Direct Overlaps */}
                    <div className="space-y-2.5">
                      <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center justify-between">
                        <span>Пересечения по датам ({analysis.directOverlaps.length})</span>
                        <span className="text-[11px] font-normal normal-case text-slate-500 tabular-nums">
                          Пик в отделе: {analysis.deptPeakAbsence.count}/{analysis.deptPeakAbsence.totalDept} ({analysis.deptPeakAbsence.percent}%)
                        </span>
                      </h4>
                      {analysis.directOverlaps.length === 0 ? (
                        <p className="text-xs text-slate-500 py-2">
                          В выбранные даты никто из коллег не находится в отпуске.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                          {analysis.directOverlaps.map((ov: any) => (
                            <div key={`ov-${ov.vacation._docId || ov.vacation.id}`} className="px-3 py-2.5 text-xs flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-800 truncate">
                                  {formatShortName(ov.user.name)}
                                  {ov.isReplacement && (
                                    <span className="text-red-600 ml-1">· Заместитель</span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {ov.user.department} · {parseDateLocalObj(ov.vacation.startDate).toLocaleDateString('ru-RU')} —{' '}
                                  {parseDateLocalObj(ov.vacation.endDate).toLocaleDateString('ru-RU')}
                                </div>
                              </div>
                              <div className="text-right shrink-0 tabular-nums">
                                <div className="font-bold text-red-700">{ov.overlapDays} дн. совп.</div>
                                <div className="text-[10px] text-slate-500">{getStatusLabel(ov.vacation.status)}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Same Month Without Direct Overlap */}
                    <div className="space-y-2.5">
                      <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                        Другие отпуска в этом месяце ({analysis.sameMonthVacations.length})
                      </h4>
                      {analysis.sameMonthVacations.length === 0 ? (
                        <p className="text-xs text-slate-500 py-2">
                          Других отпусков в этом месяце без пересечения дат нет.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                          {analysis.sameMonthVacations.map((sm: any) => (
                            <div key={`sm-${sm.vacation._docId || sm.vacation.id}`} className="px-3 py-2.5 text-xs flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-800 truncate">{formatShortName(sm.user.name)}</div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {sm.user.department}
                                  {sm.isSameDept ? ' (тот же отдел)' : ''}
                                </div>
                              </div>
                              <div className="text-right shrink-0 tabular-nums">
                                <div className="font-medium text-slate-800">
                                  {parseDateLocalObj(sm.vacation.startDate).toLocaleDateString('ru-RU')} —{' '}
                                  {parseDateLocalObj(sm.vacation.endDate).toLocaleDateString('ru-RU')}
                                </div>
                                <div className="text-[10px] text-slate-500">{getStatusLabel(sm.vacation.status)}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 5. Employee 12-Month Pattern Strip */}
                  <div className="p-6 space-y-3 bg-slate-50/40">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                        Распределение отпусков сотрудника по месяцам ({sObj.getFullYear()} г.)
                      </h4>
                      <span className="text-[11px] text-slate-500">
                        Помогает увидеть частые отпуска подряд или дробление
                      </span>
                    </div>
                    <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5">
                      {analysis.employeeMonthlyPresence.map((m: any) => {
                        const isActive = m.billableDays > 0;
                        return (
                          <div
                            key={`emp-m-${m.monthIndex}`}
                            className={`rounded-md border p-2 text-center tabular-nums ${
                              m.hasCurrent
                                ? 'border-blue-600 bg-blue-50 text-blue-900'
                                : isActive
                                  ? 'border-slate-300 bg-white text-slate-900'
                                  : 'border-slate-200 bg-slate-50 text-slate-400'
                            }`}
                          >
                            <div className="text-[10px] font-semibold">{MONTHS_SHORT[m.monthIndex]}</div>
                            <div className="text-xs font-bold mt-0.5">
                              {isActive ? `${m.billableDays} дн.` : '—'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })()
          )}
        </div>
      </div>

      {/* Approve With Risk Warning Confirmation Modal */}
      <ViewportModal
        isOpen={!!approveConfirm}
        onClose={() => setApproveConfirm(null)}
        anchorY={modalAnchorY}
      >
        {approveConfirm && (
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 border border-slate-200">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-bold text-slate-900">Подтвердите согласование</h4>
                <p className="text-xs text-slate-500">{formatShortName(approveConfirm.vac.emp?.name)}</p>
              </div>
            </div>
            <p className="text-xs text-slate-600 mb-3">
              По этой заявке обнаружены следующие факторы риска:
            </p>
            <ul className="space-y-1.5 mb-5 max-h-48 overflow-y-auto">
              {approveConfirm.analysis.risks
                .filter((r: VacationRiskFlag) => r.severity === 'high' || r.severity === 'medium')
                .map((r: VacationRiskFlag) => (
                  <li key={r.id} className="text-xs bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-amber-900">
                    <b>{r.title}</b> — {r.evidence || r.description}
                  </li>
                ))}
            </ul>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setApproveConfirm(null)}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => executeApprove(approveConfirm.vac)}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                Всё равно согласовать
              </button>
            </div>
          </div>
        )}
      </ViewportModal>

      {/* Reject Confirmation Modal */}
      <ViewportModal
        isOpen={!!rejectModal}
        onClose={() => setRejectModal(null)}
        anchorY={modalAnchorY}
      >
        {rejectModal && (
          <div className="bg-white rounded-xl shadow-xl max-w-sm w-full p-6 border border-slate-200 text-center">
            <div className="w-11 h-11 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto mb-3">
              <X className="w-5 h-5" />
            </div>
            <h4 className="font-bold text-slate-900 mb-1.5">Отклонить заявку?</h4>
            <p className="text-xs text-slate-600 mb-5">
              Заявка сотрудника <b>{formatShortName(rejectModal.emp?.name)}</b> на{' '}
              {parseDateLocalObj(rejectModal.startDate).toLocaleDateString('ru-RU')} —{' '}
              {parseDateLocalObj(rejectModal.endDate).toLocaleDateString('ru-RU')} будет отклонена, а сотруднику отправится письмо.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                className="flex-1 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
              >
                Назад
              </button>
              <button
                type="button"
                onClick={executeReject}
                className="flex-1 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
              >
                Отклонить
              </button>
            </div>
          </div>
        )}
      </ViewportModal>

      {/* Cancel Approved Vacation Modal */}
      <ViewportModal
        isOpen={!!cancelModal}
        onClose={() => {
          setCancelModal(null);
          setCancelReason('');
        }}
        anchorY={modalAnchorY}
      >
        {cancelModal && (
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 border border-slate-200">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                <Ban className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-bold text-slate-900">Отмена согласованного отпуска</h4>
                <p className="text-xs text-slate-500">{formatShortName(cancelModal.emp?.name)}</p>
              </div>
            </div>
            <p className="text-xs text-slate-600 mb-4">
              Отпуск с <b>{parseDateLocalObj(cancelModal.startDate).toLocaleDateString('ru-RU')}</b> по{' '}
              <b>{parseDateLocalObj(cancelModal.endDate).toLocaleDateString('ru-RU')}</b> (
              {countBillableDays(cancelModal.startDate, cancelModal.endDate, holidays)} дн.) будет отменён, а дни вернутся на баланс сотрудника.
            </p>
            <div className="mb-4">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Причина отмены (необязательно)
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Например: перенос по производственным причинам"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs outline-none focus:border-red-500"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setCancelModal(null);
                  setCancelReason('');
                }}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700"
              >
                Назад
              </button>
              <button
                type="button"
                onClick={executeCancel}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-700 text-white"
              >
                Отменить отпуск
              </button>
            </div>
          </div>
        )}
      </ViewportModal>
      {/* Revoke Approval Modal (keep request, return to pending) */}
      <ViewportModal
        isOpen={!!unapproveModal}
        onClose={() => setUnapproveModal(null)}
        anchorY={modalAnchorY}
      >
        {unapproveModal && (
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 border border-slate-200">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <RotateCcw className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-bold text-slate-900">Отменить согласование?</h4>
                <p className="text-xs text-slate-500">{formatShortName(unapproveModal.emp?.name)}</p>
              </div>
            </div>
            <p className="text-xs text-slate-600 mb-5 leading-relaxed">
              Согласование отпуска с{' '}
              <b>{parseDateLocalObj(unapproveModal.startDate).toLocaleDateString('ru-RU')}</b> по{' '}
              <b>{parseDateLocalObj(unapproveModal.endDate).toLocaleDateString('ru-RU')}</b> (
              {countBillableDays(unapproveModal.startDate, unapproveModal.endDate, holidays)} дн.) будет снято.
              Заявка не удалится и перейдёт в статус <b>«На согласовании»</b>.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUnapproveModal(null)}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700"
              >
                Назад
              </button>
              <button
                type="button"
                onClick={executeUnapprove}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white"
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
