import {
  parseDateLocalObj,
  parseDateLocal,
  isHoliday,
  isWeekend,
  countBillableDays,
  calculateUserVacationStatsForYear,
  formatShortName
} from './utils';
import { FULL_MONTHS } from './constants';

export type RiskSeverity = 'high' | 'medium' | 'low';
export type RiskCategory = 'abuse' | 'coverage' | 'policy';

export interface VacationRiskFlag {
  id: string;
  severity: RiskSeverity;
  category: RiskCategory;
  title: string;
  description: string;
  evidence?: string;
}

export interface ColleagueOverlapInfo {
  vacation: any;
  user: any;
  overlapDays: number;
  isSameDept: boolean;
  isReplacement: boolean;
}

export interface EmployeeMonthSummary {
  monthIndex: number;
  billableDays: number;
  hasApproved: boolean;
  hasPending: boolean;
  hasCurrent: boolean;
}

export interface VacationAnalysisResult {
  billableDays: number;
  calendarDays: number;
  holidayDaysInside: number;
  weekendDaysInside: number;
  adjacentNonWorkingDays: number;
  extendedSpanDays: number;
  extendedStart: Date;
  extendedEnd: Date;
  directOverlaps: ColleagueOverlapInfo[];
  sameDeptOverlaps: ColleagueOverlapInfo[];
  otherDeptOverlaps: ColleagueOverlapInfo[];
  sameMonthVacations: Array<{ vacation: any; user: any; isSameDept: boolean }>;
  deptPeakAbsence: {
    count: number;
    totalDept: number;
    percent: number;
    peakDate: Date | null;
  };
  employeeMonthlyPresence: EmployeeMonthSummary[];
  risks: VacationRiskFlag[];
  highestSeverity: RiskSeverity | 'none';
  yearStats: ReturnType<typeof calculateUserVacationStatsForYear>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const formatShortRu = (d: Date) =>
  `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;

export const analyzeVacationRequest = (
  vacation: any,
  employee: any,
  allUsers: any[],
  allVacations: any[],
  holidays: any
): VacationAnalysisResult => {
  const startObj = parseDateLocalObj(vacation.startDate);
  const endObj = parseDateLocalObj(vacation.endDate);
  const startMs = startObj.getTime();
  const endMs = endObj.getTime();
  const targetYear = startObj.getFullYear();

  const billableDays = countBillableDays(startObj, endObj, holidays);
  const calendarDays = Math.max(1, Math.round((endMs - startMs) / DAY_MS) + 1);

  let holidayDaysInside = 0;
  let weekendDaysInside = 0;
  const cur = new Date(startObj);
  while (cur <= endObj) {
    if (isHoliday(cur, holidays)) holidayDaysInside++;
    else if (cur.getDay() === 0 || cur.getDay() === 6) weekendDaysInside++;
    cur.setDate(cur.getDate() + 1);
  }

  // Walk backwards and forwards across contiguous weekends/holidays ("holiday bridging / мостик")
  const extendedStart = new Date(startObj);
  let adjacentBefore = 0;
  let adjacentHolidayBefore = 0;
  while (adjacentBefore < 14) {
    const prev = new Date(extendedStart);
    prev.setDate(prev.getDate() - 1);
    if (isWeekend(prev, holidays)) {
      extendedStart.setTime(prev.getTime());
      adjacentBefore++;
      if (isHoliday(prev, holidays)) adjacentHolidayBefore++;
    } else {
      break;
    }
  }

  const extendedEnd = new Date(endObj);
  let adjacentAfter = 0;
  let adjacentHolidayAfter = 0;
  while (adjacentAfter < 14) {
    const next = new Date(extendedEnd);
    next.setDate(next.getDate() + 1);
    if (isWeekend(next, holidays)) {
      extendedEnd.setTime(next.getTime());
      adjacentAfter++;
      if (isHoliday(next, holidays)) adjacentHolidayAfter++;
    } else {
      break;
    }
  }

  const adjacentNonWorkingDays = adjacentBefore + adjacentAfter;
  const adjacentHolidayDays = adjacentHolidayBefore + adjacentHolidayAfter;
  const extendedSpanDays = calendarDays + adjacentNonWorkingDays;

  // Direct overlaps with other employees (approved, pending, draft)
  const directOverlaps: ColleagueOverlapInfo[] = [];
  const sameMonthVacations: Array<{ vacation: any; user: any; isSameDept: boolean }> = [];

  // Months touched by this request
  const touchedMonths = new Set<string>();
  const mCursor = new Date(startObj.getFullYear(), startObj.getMonth(), 1);
  const mEnd = new Date(endObj.getFullYear(), endObj.getMonth(), 1);
  while (mCursor <= mEnd) {
    touchedMonths.add(`${mCursor.getFullYear()}-${mCursor.getMonth()}`);
    mCursor.setMonth(mCursor.getMonth() + 1);
  }

  allVacations.forEach((v: any) => {
    if (v.userId === vacation.userId) return;
    if (v.status === 'rejected' || v.status === 'cancelled') return;
    const otherUser = allUsers.find((u: any) => u.id === v.userId);
    if (!otherUser || otherUser.role === 'admin') return;

    const vStartMs = parseDateLocal(v.startDate);
    const vEndMs = parseDateLocal(v.endDate);
    const isSameDept = otherUser.department === employee?.department;

    // Check direct date overlap
    const overlapStart = Math.max(startMs, vStartMs);
    const overlapEnd = Math.min(endMs, vEndMs);
    if (overlapStart <= overlapEnd) {
      const overlapDays = Math.round((overlapEnd - overlapStart) / DAY_MS) + 1;
      directOverlaps.push({
        vacation: v,
        user: otherUser,
        overlapDays,
        isSameDept,
        isReplacement: vacation.replacementId === otherUser.id
      });
    } else {
      // Check if in same month(s) without direct overlap
      const os = parseDateLocalObj(v.startDate);
      const oe = parseDateLocalObj(v.endDate);
      const oc = new Date(os.getFullYear(), os.getMonth(), 1);
      const oEnd = new Date(oe.getFullYear(), oe.getMonth(), 1);
      let sharesMonth = false;
      while (oc <= oEnd) {
        if (touchedMonths.has(`${oc.getFullYear()}-${oc.getMonth()}`)) {
          sharesMonth = true;
          break;
        }
        oc.setMonth(oc.getMonth() + 1);
      }
      if (sharesMonth) {
        sameMonthVacations.push({ vacation: v, user: otherUser, isSameDept });
      }
    }
  });

  directOverlaps.sort((a, b) => {
    if (a.isReplacement !== b.isReplacement) return a.isReplacement ? -1 : 1;
    if (a.isSameDept !== b.isSameDept) return a.isSameDept ? -1 : 1;
    return b.overlapDays - a.overlapDays;
  });

  sameMonthVacations.sort((a, b) => {
    if (a.isSameDept !== b.isSameDept) return a.isSameDept ? -1 : 1;
    return parseDateLocal(a.vacation.startDate) - parseDateLocal(b.vacation.startDate);
  });

  const sameDeptOverlaps = directOverlaps.filter((o) => o.isSameDept);
  const otherDeptOverlaps = directOverlaps.filter((o) => !o.isSameDept);

  // Peak simultaneous absence in the employee's department during requested dates
  const deptEmployees = allUsers.filter(
    (u: any) => u.role !== 'admin' && u.department === employee?.department
  );
  const totalDept = Math.max(1, deptEmployees.length);
  let peakCount = 1;
  let peakDate: Date | null = startObj;

  const dayScan = new Date(startObj);
  while (dayScan <= endObj) {
    const dMs = dayScan.getTime();
    let countOnDay = 1; // the requesting employee
    sameDeptOverlaps.forEach((o) => {
      if (o.vacation.status === 'approved' || o.vacation.status === 'pending') {
        const os = parseDateLocal(o.vacation.startDate);
        const oe = parseDateLocal(o.vacation.endDate);
        if (dMs >= os && dMs <= oe) countOnDay++;
      }
    });
    if (countOnDay > peakCount) {
      peakCount = countOnDay;
      peakDate = new Date(dayScan);
    }
    dayScan.setDate(dayScan.getDate() + 1);
  }
  const deptPeakAbsence = {
    count: peakCount,
    totalDept,
    percent: Math.round((peakCount / totalDept) * 100),
    peakDate
  };

  // Employee's 12-month vacation presence for targetYear
  const employeeActiveVacs = allVacations.filter(
    (v: any) =>
      v.userId === vacation.userId &&
      v.status !== 'rejected' &&
      v.status !== 'cancelled' &&
      v.status !== 'draft'
  );

  // Ensure current inspected vacation is accounted for in pattern checks even if draft/rejected
  const vacKey = vacation._docId || vacation.id;
  const activeWithCurrent = employeeActiveVacs.some((v: any) => (v._docId || v.id) === vacKey)
    ? employeeActiveVacs
    : [...employeeActiveVacs, vacation];

  const employeeMonthlyPresence: EmployeeMonthSummary[] = Array.from({ length: 12 }, (_, mIdx) => {
    const mStart = new Date(targetYear, mIdx, 1);
    const mEndObj = new Date(targetYear, mIdx + 1, 0);
    let mBillable = 0;
    let hasApproved = false;
    let hasPending = false;
    let hasCurrent = false;

    activeWithCurrent.forEach((v: any) => {
      const vs = parseDateLocalObj(v.startDate);
      const ve = parseDateLocalObj(v.endDate);
      if (vs <= mEndObj && ve >= mStart) {
        const cs = vs > mStart ? vs : mStart;
        const ce = ve < mEndObj ? ve : mEndObj;
        mBillable += countBillableDays(cs, ce, holidays);
        if ((v._docId || v.id) === vacKey) hasCurrent = true;
        if (v.status === 'approved') hasApproved = true;
        else if (v.status === 'pending') hasPending = true;
      }
    });

    return {
      monthIndex: mIdx,
      billableDays: mBillable,
      hasApproved,
      hasPending,
      hasCurrent
    };
  });

  // --- RISK & ABUSE ENGINE ---
  const risks: VacationRiskFlag[] = [];

  // 1. Consecutive months check (across year boundaries using absolute month index = y*12 + m)
  const absMonthToStatus = new Map<number, Set<string>>();
  activeWithCurrent.forEach((v: any) => {
    const vs = parseDateLocalObj(v.startDate);
    const ve = parseDateLocalObj(v.endDate);
    const c = new Date(vs.getFullYear(), vs.getMonth(), 1);
    const endM = new Date(ve.getFullYear(), ve.getMonth(), 1);
    while (c <= endM) {
      const absM = c.getFullYear() * 12 + c.getMonth();
      if (!absMonthToStatus.has(absM)) absMonthToStatus.set(absM, new Set());
      absMonthToStatus.get(absM)!.add(v.status);
      c.setMonth(c.getMonth() + 1);
    }
  });

  const reqStartAbs = startObj.getFullYear() * 12 + startObj.getMonth();
  const reqEndAbs = endObj.getFullYear() * 12 + endObj.getMonth();
  let streakStart = reqStartAbs;
  while (absMonthToStatus.has(streakStart - 1)) streakStart--;
  let streakEnd = reqEndAbs;
  while (absMonthToStatus.has(streakEnd + 1)) streakEnd++;

  const consecutiveMonthsCount = streakEnd - streakStart + 1;
  if (consecutiveMonthsCount >= 3) {
    const monthLabels: string[] = [];
    for (let m = streakStart; m <= streakEnd; m++) {
      const yy = Math.floor(m / 12);
      const mm = m % 12;
      monthLabels.push(`${FULL_MONTHS[mm]} ${yy}`);
    }
    risks.push({
      id: 'consecutive-months-3',
      severity: 'high',
      category: 'abuse',
      title: `Отпуска ${consecutiveMonthsCount} месяца подряд`,
      description:
        'Регулярный уход в отпуск несколько месяцев подряд прерывает рабочий ритм и может снижать результативность сотрудника.',
      evidence: `Серия: ${monthLabels.join(' → ')}`
    });
  } else if (consecutiveMonthsCount === 2) {
    const monthLabels: string[] = [];
    for (let m = streakStart; m <= streakEnd; m++) {
      const yy = Math.floor(m / 12);
      const mm = m % 12;
      monthLabels.push(`${FULL_MONTHS[mm]} ${yy}`);
    }
    risks.push({
      id: 'consecutive-months-2',
      severity: 'low',
      category: 'abuse',
      title: 'Отпуска 2 месяца подряд',
      description: 'У сотрудника уже есть запланированный отпуск в соседнем месяце.',
      evidence: `Месяцы: ${monthLabels.join(' → ')}`
    });
  }

  // 2. Holiday bridging / maximizing absence via public holidays & adjacent weekends
  const totalNonWorkingBoost = holidayDaysInside + adjacentHolidayDays + adjacentNonWorkingDays;
  const leverageRatio = billableDays > 0 ? extendedSpanDays / billableDays : extendedSpanDays;

  // Also count how many times across the year the employee attaches vacations to holidays
  const holidayBridgedCountInYear = activeWithCurrent.filter((v: any) => {
    const vs = parseDateLocalObj(v.startDate);
    const ve = parseDateLocalObj(v.endDate);
    if (vs.getFullYear() !== targetYear && ve.getFullYear() !== targetYear) return false;
    const c = new Date(vs);
    while (c <= ve) {
      if (isHoliday(c, holidays)) return true;
      c.setDate(c.getDate() + 1);
    }
    const prev = new Date(vs);
    prev.setDate(prev.getDate() - 1);
    const next = new Date(ve);
    next.setDate(next.getDate() + 1);
    return isHoliday(prev, holidays) || isHoliday(next, holidays);
  }).length;

  if (holidayDaysInside > 0 || adjacentHolidayDays > 0) {
    const isRepeated = holidayBridgedCountInYear >= 2;
    risks.push({
      id: 'holiday-bridging',
      severity: isRepeated || holidayDaysInside >= 2 ? 'medium' : 'low',
      category: 'abuse',
      title: isRepeated
        ? `Систематическое использование праздников (${holidayBridgedCountInYear} раз за ${targetYear} г.)`
        : 'Использование праздников для удлинения отдыха',
      description:
        'Праздничные дни не списываются из квоты отпуска. Сотрудник присоединяет заявку к праздникам/выходным, увеличивая общее время отсутствия.',
      evidence: `Списано ${billableDays} дн. отпуска · Фактически вне работы: ${extendedSpanDays} календ. дн. (${formatShortRu(
        extendedStart
      )}–${formatShortRu(extendedEnd)}), из них ${holidayDaysInside + adjacentHolidayDays} праздничн. и ${
        weekendDaysInside + (adjacentNonWorkingDays - adjacentHolidayDays)
      } вых.`
    });
  } else if (billableDays <= 5 && adjacentNonWorkingDays >= 4 && leverageRatio >= 1.8) {
    risks.push({
      id: 'weekend-bridging',
      severity: 'low',
      category: 'abuse',
      title: 'Присоединение выходных с обеих сторон («мостик»)',
      description:
        'Заявка охватывает рабочие дни между двумя парами выходных — сотрудник отсутствует существенно дольше списанных дней.',
      evidence: `Списано ${billableDays} дн. · Общий период отсутствия: ${extendedSpanDays} дн. (${formatShortRu(
        extendedStart
      )}–${formatShortRu(extendedEnd)})`
    });
  }

  // 3. Fragmentation / "long weekend" pattern (multiple short 1-3 day vacations without 14-day block)
  const yearVacsForEmp = activeWithCurrent.filter(
    (v: any) =>
      parseDateLocalObj(v.startDate).getFullYear() === targetYear ||
      parseDateLocalObj(v.endDate).getFullYear() === targetYear
  );
  const shortVacsCount = yearVacsForEmp.filter(
    (v: any) => countBillableDays(v.startDate, v.endDate, holidays) <= 3
  ).length;
  const maxBlockDays = yearVacsForEmp.reduce(
    (max, v: any) => Math.max(max, countBillableDays(v.startDate, v.endDate, holidays)),
    0
  );

  if (shortVacsCount >= 3) {
    risks.push({
      id: 'short-fragmentation',
      severity: maxBlockDays < 14 && yearVacsForEmp.length >= 4 ? 'medium' : 'low',
      category: 'abuse',
      title: `Дробление отпуска на короткие отрезки (${shortVacsCount} заявки по 1–3 дн.)`,
      description:
        maxBlockDays < 14
          ? 'Сотрудник часто берет микро-отпуска по 1–3 дня и пока не запланировал обязательный непрерывный отпуск от 14 дней (ст. 125 ТК РФ).'
          : 'Частые короткие отпуска по 1–3 дня увеличивают число согласований и могут использоваться для удлинения выходных.',
      evidence: `Макс. непрерывный блок за ${targetYear} г.: ${maxBlockDays} дн.`
    });
  }

  // 4. Replacement conflict or missing replacement
  const replacementConflict = directOverlaps.find((o) => o.isReplacement);
  if (replacementConflict) {
    risks.push({
      id: 'replacement-conflict',
      severity: 'high',
      category: 'coverage',
      title: `Заместитель (${formatShortName(replacementConflict.user.name)}) тоже в отпуске`,
      description:
        'Назначенный заместитель отсутствует в те же даты — задачи сотрудника останутся без прикрытия.',
      evidence: `Пересечение ${replacementConflict.overlapDays} дн. (${formatShortRu(
        parseDateLocalObj(replacementConflict.vacation.startDate)
      )}–${formatShortRu(parseDateLocalObj(replacementConflict.vacation.endDate))})`
    });
  } else if (!vacation.replacementId && billableDays >= 5) {
    risks.push({
      id: 'missing-replacement',
      severity: 'medium',
      category: 'coverage',
      title: 'Не назначен заместитель',
      description: `Отпуск длительностью ${billableDays} дн. оформлен без указания замещающего сотрудника.`,
      evidence: 'Рекомендуется уточнить, кто подменит на время отсутствия'
    });
  }

  // 5. Department overlap / workload risk
  if (sameDeptOverlaps.length > 0) {
    const approvedSameDept = sameDeptOverlaps.filter((o) => o.vacation.status === 'approved');
    const isCriticalLoad = deptPeakAbsence.percent >= 35 || deptPeakAbsence.count >= 3;
    risks.push({
      id: 'dept-overlap',
      severity: isCriticalLoad || approvedSameDept.length >= 2 ? 'high' : 'medium',
      category: 'coverage',
      title: `Пересечение в отделе: еще ${sameDeptOverlaps.length} сотр.`,
      description:
        isCriticalLoad
          ? `На пике в отделе будут отсутствовать ${deptPeakAbsence.count} из ${deptPeakAbsence.totalDept} чел. (${deptPeakAbsence.percent}%).`
          : 'В отделе «' + (employee?.department || '') + '» уже есть пересекающиеся отпуска на эти даты.',
      evidence: sameDeptOverlaps
        .slice(0, 3)
        .map((o) => `${formatShortName(o.user.name)} (${o.overlapDays} дн.)`)
        .join(', ')
    });
  }

  // 6. Tenure < 6 months
  if (employee?.hireDate) {
    const hireDate = parseDateLocalObj(employee.hireDate);
    const sixMonthsAfterHire = new Date(hireDate);
    sixMonthsAfterHire.setMonth(sixMonthsAfterHire.getMonth() + 6);
    if (startObj < sixMonthsAfterHire) {
      risks.push({
        id: 'tenure-under-6m',
        severity: 'medium',
        category: 'policy',
        title: 'Стаж работы менее 6 месяцев к началу отпуска',
        description:
          'По ст. 122 ТК РФ право на первый отпуск возникает после 6 месяцев работы (ранее — только по соглашению сторон).',
        evidence: `Дата найма: ${hireDate.toLocaleDateString('ru-RU')}`
      });
    }
  }

  // 7. Balance check
  const yearStats = calculateUserVacationStatsForYear(employee, allVacations, holidays, targetYear);
  const effectiveAvailableIfPending =
    vacation.status === 'pending'
      ? yearStats.availableWithoutDrafts + billableDays
      : yearStats.availableWithoutDrafts;

  if (vacation.status !== 'approved' && billableDays > effectiveAvailableIfPending) {
    risks.push({
      id: 'balance-exceeded',
      severity: 'high',
      category: 'policy',
      title: 'Превышение доступного баланса дней',
      description: `Запрошено ${billableDays} дн., при этом доступный остаток на ${targetYear} г. составляет ${Math.max(
        0,
        effectiveAvailableIfPending
      )} дн.`,
      evidence: `Квота ${yearStats.yearlyQuota} + перенос ${yearStats.carryOverDays} − использовано ${yearStats.usedDays}`
    });
  }

  // 8. Short notice check for pending requests
  if (vacation.status === 'pending') {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const daysUntilStart = Math.ceil((startMs - today.getTime()) / DAY_MS);
    if (daysUntilStart >= 0 && daysUntilStart < 7) {
      risks.push({
        id: 'short-notice',
        severity: 'low',
        category: 'policy',
        title: `Короткий срок предупреждения (до отпуска ${daysUntilStart} дн.)`,
        description: 'Заявка подана менее чем за неделю до начала отпуска — мало времени на передачу дел.',
        evidence: `Начало отпуска: ${startObj.toLocaleDateString('ru-RU')}`
      });
    }
  }

  // Determine highest severity
  let highestSeverity: RiskSeverity | 'none' = 'none';
  if (risks.some((r) => r.severity === 'high')) highestSeverity = 'high';
  else if (risks.some((r) => r.severity === 'medium')) highestSeverity = 'medium';
  else if (risks.length > 0) highestSeverity = 'low';

  // Keep unused variable check clean
  void totalNonWorkingBoost;

  return {
    billableDays,
    calendarDays,
    holidayDaysInside,
    weekendDaysInside,
    adjacentNonWorkingDays,
    extendedSpanDays,
    extendedStart,
    extendedEnd,
    directOverlaps,
    sameDeptOverlaps,
    otherDeptOverlaps,
    sameMonthVacations,
    deptPeakAbsence,
    employeeMonthlyPresence,
    risks,
    highestSeverity,
    yearStats
  };
};
