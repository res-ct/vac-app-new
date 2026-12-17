import {
  parseDateLocalObj,
  parseDateLocal,
  isWeekend,
  isHoliday,
  countBillableDays,
  calculateUserVacationStatsForYear
} from './utils';
import { FULL_MONTHS, GLOBAL_HOLIDAYS } from './constants';

export type RiskSeverity = 'high' | 'medium' | 'low';

export interface VacationRiskItem {
  id: string;
  severity: RiskSeverity;
  title: string;
  description: string;
  evidence?: string;
}

export interface ColleagueVacationOverlap {
  vacation: any;
  employee: any;
  isSameDepartment: boolean;
  isExactDateOverlap: boolean;
  billableDays: number;
}

export interface RequestAnalysisResult {
  billableDays: number;
  calendarSpanDays: number;
  totalContinuousDaysOff: number;
  extendedStartDate: Date;
  extendedEndDate: Date;
  holidaysTouchedCount: number;
  freeDaysGained: number;
  isWorkweekOnly: boolean;
  shortWorkweekCountInYear: number;
  consecutiveMonthsStreak: number;
  consecutiveMonthLabels: string[];
  deptSize: number;
  deptAbsentPeakCount: number;
  deptAbsentPeakPercent: number;
  exactDateOverlaps: ColleagueVacationOverlap[];
  sameMonthOtherVacations: ColleagueVacationOverlap[];
  replacementConflict: { replacement: any; vacation: any } | null;
  employeeYearVacations: any[];
  risks: VacationRiskItem[];
  highRiskCount: number;
  mediumRiskCount: number;
}

const addDays = (d: Date, delta: number) => {
  const res = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  res.setDate(res.getDate() + delta);
  return res;
};

const monthKey = (y: number, m: number) => y * 12 + m;

const formatMonthShortYear = (mk: number) => {
  const y = Math.floor(mk / 12);
  const m = mk % 12;
  return `${FULL_MONTHS[m]} ${y}`;
};

export const analyzeVacationRequest = (
  vacation: any,
  employee: any,
  allUsers: any[],
  allVacations: any[],
  holidays: any = GLOBAL_HOLIDAYS
): RequestAnalysisResult => {
  const sObj = parseDateLocalObj(vacation.startDate);
  const eObj = parseDateLocalObj(vacation.endDate);
  const sMs = sObj.getTime();
  const eMs = eObj.getTime();
  const reqYear = sObj.getFullYear();

  const billableDays = countBillableDays(sObj, eObj, holidays);
  const calendarSpanDays = Math.max(1, Math.round((eMs - sMs) / (1000 * 60 * 60 * 24)) + 1);

  // Expand contiguous weekends/holidays before startDate and after endDate
  let extStart = new Date(sObj.getFullYear(), sObj.getMonth(), sObj.getDate());
  for (let i = 0; i < 20; i++) {
    const prev = addDays(extStart, -1);
    if (isWeekend(prev, holidays)) extStart = prev;
    else break;
  }

  let extEnd = new Date(eObj.getFullYear(), eObj.getMonth(), eObj.getDate());
  for (let i = 0; i < 20; i++) {
    const next = addDays(extEnd, 1);
    if (isWeekend(next, holidays)) extEnd = next;
    else break;
  }

  const totalContinuousDaysOff = Math.max(
    calendarSpanDays,
    Math.round((extEnd.getTime() - extStart.getTime()) / (1000 * 60 * 60 * 24)) + 1
  );

  // Count official public holidays inside expanded absence window
  let holidaysTouchedCount = 0;
  let cursor = new Date(extStart.getTime());
  while (cursor <= extEnd) {
    if (isHoliday(cursor, holidays)) holidaysTouchedCount++;
    cursor = addDays(cursor, 1);
  }
  const freeDaysGained = Math.max(0, totalContinuousDaysOff - billableDays);

  // Check if request only covers Mon-Fri workdays (no Sat/Sun inside [sObj, eObj])
  let hasWeekendDayInside = false;
  let c2 = new Date(sObj.getTime());
  while (c2 <= eObj) {
    if (c2.getDay() === 0 || c2.getDay() === 6) {
      hasWeekendDayInside = true;
      break;
    }
    c2 = addDays(c2, 1);
  }
  const isWorkweekOnly = !hasWeekendDayInside && billableDays >= 1 && billableDays <= 5;

  // All non-rejected/non-cancelled vacations of this employee
  const activeEmployeeVacs = allVacations
    .filter(
      (v: any) =>
        v.userId === employee.id &&
        v.status !== 'rejected' &&
        v.status !== 'cancelled'
    )
    .sort((a: any, b: any) => parseDateLocal(a.startDate) - parseDateLocal(b.startDate));

  // Include current vacation if not already in activeEmployeeVacs (e.g. if inspecting a rejected/cancelled record)
  const employeeVacsForPatterns = activeEmployeeVacs.some(
    (v: any) => (v._docId || v.id) === (vacation._docId || vacation.id)
  )
    ? activeEmployeeVacs
    : [...activeEmployeeVacs, vacation];

  const employeeYearVacations = activeEmployeeVacs.filter((v: any) => {
    const y1 = parseDateLocalObj(v.startDate).getFullYear();
    const y2 = parseDateLocalObj(v.endDate).getFullYear();
    return y1 === reqYear || y2 === reqYear;
  });

  // Count how many short Mon-Fri workweek-only vacations this employee has in reqYear
  const shortWorkweekCountInYear = employeeVacsForPatterns.filter((v: any) => {
    const vs = parseDateLocalObj(v.startDate);
    const ve = parseDateLocalObj(v.endDate);
    if (vs.getFullYear() !== reqYear && ve.getFullYear() !== reqYear) return false;
    const bDays = countBillableDays(vs, ve, holidays);
    if (bDays < 1 || bDays > 5) return false;
    let wknd = false;
    let tmp = new Date(vs.getTime());
    while (tmp <= ve) {
      if (tmp.getDay() === 0 || tmp.getDay() === 6) {
        wknd = true;
        break;
      }
      tmp = addDays(tmp, 1);
    }
    return !wknd;
  }).length;

  // Count how many vacations in reqYear touch official holidays
  let holidayBridgeCountInYear = 0;
  employeeVacsForPatterns.forEach((v: any) => {
    const vs = parseDateLocalObj(v.startDate);
    const ve = parseDateLocalObj(v.endDate);
    if (vs.getFullYear() !== reqYear && ve.getFullYear() !== reqYear) return;
    let es = new Date(vs.getTime());
    for (let i = 0; i < 14; i++) {
      const p = addDays(es, -1);
      if (isWeekend(p, holidays)) es = p;
      else break;
    }
    let ee = new Date(ve.getTime());
    for (let i = 0; i < 14; i++) {
      const n = addDays(ee, 1);
      if (isWeekend(n, holidays)) ee = n;
      else break;
    }
    let cur = new Date(es.getTime());
    let touchesHol = false;
    while (cur <= ee) {
      if (isHoliday(cur, holidays)) {
        touchesHol = true;
        break;
      }
      cur = addDays(cur, 1);
    }
    if (touchesHol) holidayBridgeCountInYear++;
  });

  // Consecutive months streak analysis (approved + pending + current request)
  const activeMonthSet = new Set<number>();
  const requestMonthKeys = new Set<number>();
  {
    let curM = new Date(sObj.getFullYear(), sObj.getMonth(), 1);
    const endM = new Date(eObj.getFullYear(), eObj.getMonth(), 1);
    while (curM <= endM) {
      const mk = monthKey(curM.getFullYear(), curM.getMonth());
      requestMonthKeys.add(mk);
      activeMonthSet.add(mk);
      curM = new Date(curM.getFullYear(), curM.getMonth() + 1, 1);
    }
  }

  employeeVacsForPatterns.forEach((v: any) => {
    if (v.status === 'draft' && (v._docId || v.id) !== (vacation._docId || vacation.id)) return;
    let curM = new Date(parseDateLocalObj(v.startDate).getFullYear(), parseDateLocalObj(v.startDate).getMonth(), 1);
    const endM = new Date(parseDateLocalObj(v.endDate).getFullYear(), parseDateLocalObj(v.endDate).getMonth(), 1);
    while (curM <= endM) {
      activeMonthSet.add(monthKey(curM.getFullYear(), curM.getMonth()));
      curM = new Date(curM.getFullYear(), curM.getMonth() + 1, 1);
    }
  });

  const sortedMonths = Array.from(activeMonthSet).sort((a, b) => a - b);
  let longestMatchingStreak: number[] = [];
  let currentStreak: number[] = [];
  sortedMonths.forEach((mk, idx) => {
    if (idx === 0 || mk === sortedMonths[idx - 1] + 1) {
      currentStreak.push(mk);
    } else {
      if (currentStreak.some((m) => requestMonthKeys.has(m)) && currentStreak.length > longestMatchingStreak.length) {
        longestMatchingStreak = [...currentStreak];
      }
      currentStreak = [mk];
    }
  });
  if (currentStreak.some((m) => requestMonthKeys.has(m)) && currentStreak.length > longestMatchingStreak.length) {
    longestMatchingStreak = [...currentStreak];
  }
  const consecutiveMonthsStreak = longestMatchingStreak.length;
  const consecutiveMonthLabels = longestMatchingStreak.map(formatMonthShortYear);

  // Overlaps: exact dates & same month(s)
  const deptUsers = allUsers.filter(
    (u: any) => u.role !== 'admin' && u.department === employee.department
  );
  const deptSize = Math.max(1, deptUsers.length);

  // Spanned month bounds (from 1st of start month to last day of end month)
  const monthStartMs = new Date(sObj.getFullYear(), sObj.getMonth(), 1).getTime();
  const monthEndMs = new Date(eObj.getFullYear(), eObj.getMonth() + 1, 0).getTime();

  const exactDateOverlaps: ColleagueVacationOverlap[] = [];
  const sameMonthOtherVacations: ColleagueVacationOverlap[] = [];
  let replacementConflict: { replacement: any; vacation: any } | null = null;

  allVacations.forEach((v: any) => {
    if (v.userId === employee.id) return;
    if (v.status === 'rejected' || v.status === 'cancelled') return;
    const otherEmp = allUsers.find((u: any) => u.id === v.userId);
    if (!otherEmp || otherEmp.role === 'admin') return;

    const vsMs = parseDateLocal(v.startDate);
    const veMs = parseDateLocal(v.endDate);
    const isExact = vsMs <= eMs && veMs >= sMs;
    const isSameMonth = vsMs <= monthEndMs && veMs >= monthStartMs;

    if (vacation.replacementId && otherEmp.id === vacation.replacementId && isExact && !replacementConflict) {
      replacementConflict = { replacement: otherEmp, vacation: v };
    }

    const isSameDept = otherEmp.department === employee.department;
    if (!isExact && !isSameMonth) return;

    const item: ColleagueVacationOverlap = {
      vacation: v,
      employee: otherEmp,
      isSameDepartment: isSameDept,
      isExactDateOverlap: isExact,
      billableDays: countBillableDays(v.startDate, v.endDate, holidays)
    };

    if (isExact) exactDateOverlaps.push(item);
    else sameMonthOtherVacations.push(item);
  });

  // Sort same-department first, then approved > pending > draft, then startDate
  const statusWeight = (st: string) => (st === 'approved' ? 0 : st === 'pending' ? 1 : 2);
  const sortOverlaps = (a: ColleagueVacationOverlap, b: ColleagueVacationOverlap) => {
    if (a.isSameDepartment !== b.isSameDepartment) return a.isSameDepartment ? -1 : 1;
    if (statusWeight(a.vacation.status) !== statusWeight(b.vacation.status)) {
      return statusWeight(a.vacation.status) - statusWeight(b.vacation.status);
    }
    return parseDateLocal(a.vacation.startDate) - parseDateLocal(b.vacation.startDate);
  };
  exactDateOverlaps.sort(sortOverlaps);
  sameMonthOtherVacations.sort(sortOverlaps);

  // Peak department absence during [sObj, eObj]
  let deptAbsentPeakCount = 1; // at least the requesting employee
  const sameDeptActiveVacs = exactDateOverlaps.filter(
    (o) => o.isSameDepartment && (o.vacation.status === 'approved' || o.vacation.status === 'pending')
  );
  let dayCur = new Date(sObj.getTime());
  while (dayCur <= eObj) {
    const dMs = dayCur.getTime();
    const absentUserIds = new Set<number>([employee.id]);
    sameDeptActiveVacs.forEach((o) => {
      if (dMs >= parseDateLocal(o.vacation.startDate) && dMs <= parseDateLocal(o.vacation.endDate)) {
        absentUserIds.add(o.employee.id);
      }
    });
    if (absentUserIds.size > deptAbsentPeakCount) {
      deptAbsentPeakCount = absentUserIds.size;
    }
    dayCur = addDays(dayCur, 1);
  }
  const deptAbsentPeakPercent = Math.round((deptAbsentPeakCount / deptSize) * 100);

  // Build risks list
  const risks: VacationRiskItem[] = [];

  // 1. Replacement conflict (High)
  if (replacementConflict) {
    const rc = replacementConflict as { replacement: any; vacation: any };
    const rStart = parseDateLocalObj(rc.vacation.startDate).toLocaleDateString('ru-RU');
    const rEnd = parseDateLocalObj(rc.vacation.endDate).toLocaleDateString('ru-RU');
    risks.push({
      id: 'replacement-conflict',
      severity: 'high',
      title: 'Заместитель сам в отпуске в эти даты',
      description: `Указанный заместитель (${rc.replacement.name}) отсутствует с ${rStart} по ${rEnd}. При согласовании сотрудник останется без замещения.`
    });
  } else if (!vacation.replacementId && billableDays >= 3) {
    risks.push({
      id: 'missing-replacement',
      severity: 'low',
      title: 'Не выбран заместитель',
      description: `На период отсутствия (${billableDays} дн.) сотрудник не указал замещающего коллегу.`
    });
  }

  // 2. Same-department overlap risk
  const sameDeptApprovedOrPendingExact = exactDateOverlaps.filter(
    (o) => o.isSameDepartment && o.vacation.status !== 'draft'
  );
  if (sameDeptApprovedOrPendingExact.length > 0) {
    const highOverlap = deptAbsentPeakPercent >= 40 || sameDeptApprovedOrPendingExact.length >= 2;
    risks.push({
      id: 'dept-overlap',
      severity: highOverlap ? 'high' : 'medium',
      title: `Пересечение отпусков в отделе (${sameDeptApprovedOrPendingExact.length} колл.)`,
      description: `В период заявки одновременно будет отсутствовать до ${deptAbsentPeakCount} из ${deptSize} чел. отдела «${employee.department}» (${deptAbsentPeakPercent}%).`,
      evidence: sameDeptApprovedOrPendingExact.map((o) => o.employee.name).join(', ')
    });
  }

  // 3. Consecutive months streak (>= 3 months in a row)
  if (consecutiveMonthsStreak >= 3) {
    risks.push({
      id: 'consecutive-months',
      severity: consecutiveMonthsStreak >= 4 ? 'high' : 'medium',
      title: `Отпуск ${consecutiveMonthsStreak} месяца подряд`,
      description:
        'Регулярные отпуска каждый месяц подряд дробят рабочие циклы и могут снижать вовлечённость и результативность сотрудника.',
      evidence: consecutiveMonthLabels.join(' → ')
    });
  }

  // 4. Holiday-stretching / Bridge days exploitation
  if (holidaysTouchedCount > 0 && (freeDaysGained >= 3 || (billableDays <= 10 && totalContinuousDaysOff >= billableDays * 1.6))) {
    const isStrongBridge = freeDaysGained >= 5 || totalContinuousDaysOff >= billableDays * 2;
    risks.push({
      id: 'holiday-bridge',
      severity: isStrongBridge ? 'medium' : 'low',
      title: 'Присоединение отпуска к праздникам',
      description: `Списывается ${billableDays} дн. отпуска, а фактическое отсутствие составит ${totalContinuousDaysOff} календ. дн. подряд (+${freeDaysGained} дн. за счёт ${holidaysTouchedCount} праздничных и выходных дней).`,
      evidence: `Отсутствие: ${extStart.toLocaleDateString('ru-RU')} — ${extEnd.toLocaleDateString('ru-RU')}${
        holidayBridgeCountInYear >= 2 ? ` · За ${reqYear} год таких периодов: ${holidayBridgeCountInYear}` : ''
      }`
    });
  } else if (holidayBridgeCountInYear >= 3) {
    risks.push({
      id: 'holiday-pattern-year',
      severity: 'medium',
      title: `Систематическое использование праздников (${holidayBridgeCountInYear} раза за ${reqYear} г.)`,
      description: `Сотрудник уже ${holidayBridgeCountInYear} раза за год привязывал отпуск к государственным праздникам для продления отдыха.`
    });
  }

  // 5. Mon-Fri workweek-only splitting (skipping weekends)
  if ((isWorkweekOnly && freeDaysGained >= 4) || shortWorkweekCountInYear >= 3) {
    risks.push({
      id: 'workweek-splitting',
      severity: shortWorkweekCountInYear >= 3 ? 'medium' : 'low',
      title: 'Отпуск только на рабочие дни (без выходных)',
      description:
        shortWorkweekCountInYear >= 3
          ? `Сотрудник ${shortWorkweekCountInYear} раза за ${reqYear} год брал короткие отпуска строго в будни (${billableDays} дн. → ${totalContinuousDaysOff} дн. отдыха с выходными), экономя календарные дни.`
          : `Запрос оформлен только на рабочие дни (${billableDays} дн. отпуска дают ${totalContinuousDaysOff} дн. отдыха подряд с учётом выходных).`
    });
  }

  // 6. Frequent fragmentation & missing 14-day block
  const nonDraftYearVacs = employeeVacsForPatterns.filter((v: any) => {
    if (v.status === 'draft' && (v._docId || v.id) !== (vacation._docId || vacation.id)) return false;
    const y1 = parseDateLocalObj(v.startDate).getFullYear();
    const y2 = parseDateLocalObj(v.endDate).getFullYear();
    return y1 === reqYear || y2 === reqYear;
  });

  if (nonDraftYearVacs.length >= 5) {
    risks.push({
      id: 'frequent-fragments',
      severity: 'medium',
      title: `Частое дробление отпуска (${nonDraftYearVacs.length} раз за ${reqYear} г.)`,
      description: 'Большое число отдельных отпусков в течение года усложняет планирование загрузки и замещений.'
    });
  }

  const has14DayBlock = nonDraftYearVacs.some((v: any) => {
    const d1 = parseDateLocalObj(v.startDate).getTime();
    const d2 = parseDateLocalObj(v.endDate).getTime();
    const calLen = Math.round((d2 - d1) / (1000 * 60 * 60 * 24)) + 1;
    return calLen >= 14;
  });
  const stats = calculateUserVacationStatsForYear(employee, allVacations, holidays, reqYear);
  // Calculate remaining days if this request is approved
  const billableInYear = countBillableDays(
    sObj.getFullYear() === reqYear ? sObj : new Date(reqYear, 0, 1),
    eObj.getFullYear() === reqYear ? eObj : new Date(reqYear, 11, 31),
    holidays
  );
  const projectedAvailable =
    vacation.status === 'pending'
      ? stats.availableWithoutDrafts
      : stats.availableWithoutDrafts - billableInYear;

  if (vacation.status === 'pending' && stats.availableWithoutDrafts < 0) {
    risks.push({
      id: 'negative-balance',
      severity: 'high',
      title: 'Превышение доступной квоты',
      description: `У сотрудника недостаточно дней на ${reqYear} год (перерасход ${Math.abs(stats.availableWithoutDrafts)} дн.).`
    });
  } else if (!has14DayBlock && projectedAvailable < 14 && nonDraftYearVacs.length >= 2) {
    risks.push({
      id: 'no-14-day-block',
      severity: 'medium',
      title: 'Нет обязательной части ≥ 14 дней',
      description: `После этого отпуска останется ${Math.max(0, projectedAvailable)} дн., а ни одна из частей отпуска в ${reqYear} году не достигает 14 календарных дней (ст. 125 ТК РФ).`
    });
  }

  // 7. New employee < 6 months
  if (employee.hireDate) {
    const hireDate = parseDateLocalObj(employee.hireDate);
    const sixMonthsAfterHire = new Date(hireDate.getFullYear(), hireDate.getMonth() + 6, hireDate.getDate());
    if (sObj < sixMonthsAfterHire) {
      risks.push({
        id: 'under-6-months',
        severity: 'medium',
        title: 'Менее 6 месяцев с даты найма',
        description: `Дата приёма: ${hireDate.toLocaleDateString('ru-RU')}. Отпуск начинается раньше 6 месяцев работы в компании.`
      });
    }
  }

  const severityOrder: Record<RiskSeverity, number> = { high: 0, medium: 1, low: 2 };
  risks.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  return {
    billableDays,
    calendarSpanDays,
    totalContinuousDaysOff,
    extendedStartDate: extStart,
    extendedEndDate: extEnd,
    holidaysTouchedCount,
    freeDaysGained,
    isWorkweekOnly,
    shortWorkweekCountInYear,
    consecutiveMonthsStreak,
    consecutiveMonthLabels,
    deptSize,
    deptAbsentPeakCount,
    deptAbsentPeakPercent,
    exactDateOverlaps,
    sameMonthOtherVacations,
    replacementConflict,
    employeeYearVacations,
    risks,
    highRiskCount: risks.filter((r) => r.severity === 'high').length,
    mediumRiskCount: risks.filter((r) => r.severity === 'medium').length
  };
};
