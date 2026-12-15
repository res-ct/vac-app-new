import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';
import { countBillableDays, parseDateLocal, parseDateLocalObj } from './utils';

const formatDateDDMMYYYY = (dateStr: string): string => {
    const d = parseDateLocalObj(dateStr);
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}.${month}.${year}`;
};

export interface ExportVacationsExcelOptions {
    users: any[];
    vacations: any[];
    holidays: any;
    year: number;
    department?: string;
}

export const exportVacationsTableToExcel = ({
    users,
    vacations,
    holidays,
    year,
    department = 'all',
}: ExportVacationsExcelOptions) => {
    const filteredUsers = users
        .filter((u: any) => {
            if (u.role === 'admin') return false;
            if (department && department !== 'all' && u.department !== department) return false;
            return true;
        })
        .sort((a: any, b: any) =>
            (a.name || '').trim().localeCompare((b.name || '').trim(), 'ru', { sensitivity: 'base' })
        );

    const headers = [
        'Сотрудник (ФИО)',
        'Отдел',
        'Дата начала',
        'Количество дней',
        'Дата окончания',
        'Комментарий',
    ];

    const rows: (string | number)[][] = [headers];

    filteredUsers.forEach((user: any) => {
        const userVacations = vacations
            .filter((v: any) => {
                if (v.userId !== user.id || v.status !== 'approved') return false;
                const startYear = parseDateLocalObj(v.startDate).getFullYear();
                const endYear = parseDateLocalObj(v.endDate).getFullYear();
                return startYear === year || endYear === year;
            })
            .sort((a: any, b: any) => parseDateLocal(a.startDate) - parseDateLocal(b.startDate));

        userVacations.forEach((v: any, idx: number) => {
            const days = countBillableDays(v.startDate, v.endDate, holidays);
            rows.push([
                user.name || '',
                user.department || '',
                formatDateDDMMYYYY(v.startDate),
                days,
                formatDateDDMMYYYY(v.endDate),
                `${idx + 1}-я часть отпуска`,
            ]);
        });
    });

    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [
        { wch: 30 },
        { wch: 20 },
        { wch: 15 },
        { wch: 18 },
        { wch: 16 },
        { wch: 24 },
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `Отпуска ${year}`);

    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([wbout], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const deptSuffix = department && department !== 'all' ? `_${department.replace(/\s+/g, '_')}` : '';
    saveAs(blob, `Отпуска_сотрудников${deptSuffix}_${year}.xlsx`);
};
