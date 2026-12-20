import React, { useState, useMemo } from 'react';
import { Settings, Users, Briefcase, Calendar, Shield, Mail, ArrowLeft, ClipboardCheck, Send } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { AdminStats } from './AdminStats';
import { UserManagement } from './UserManagement';
import { DepartmentManagement } from './DepartmentManagement';
import { HolidayManagement } from './HolidayManagement';
import { AuthSettingsManagement } from './AuthSettingsManagement';
import { DatabaseBackup } from './DatabaseBackup';
import { AuditLogViewer } from './AuditLogViewer';
import { EmailSettings } from './EmailSettings';
import { TelegramSettings } from './TelegramSettings';
import { VacationRequestsTab } from './VacationRequestsTab';
import { StatusBoardEmbedCard } from './StatusBoardEmbedCard';
import { BrandingSettings } from './BrandingSettings';

export const AdminDashboard = ({
    onBackToCeo,
    onUpdateVacation
}: {
    onBackToCeo?: () => void;
    onUpdateVacation?: (vacation: any) => Promise<void> | void;
}) => {
    const [activeTab, setActiveTab] = useState('users');
    const { deptDocs, vacations } = useAppContext();

    const pendingCount = useMemo(
        () => vacations.filter((v: any) => v.status === 'pending').length,
        [vacations]
    );

    return (
        <div className="space-y-6 animate-fadeIn">
            {onBackToCeo && (
                <div className="flex items-center justify-between bg-purple-50 border border-purple-200 px-4 py-3 rounded-xl">
                    <div className="text-sm text-purple-900 font-medium">
                        Вы вошли в панель администратора с правами СЕО
                    </div>
                    <button
                        onClick={onBackToCeo}
                        className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-white text-purple-700 border border-purple-200 hover:bg-purple-100 transition-colors shadow-2xs"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        Вернуться в кабинет СЕО
                    </button>
                </div>
            )}
            <AdminStats />
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                <div className="flex border-b border-gray-200 overflow-x-auto">
                    <button onClick={() => setActiveTab('users')} className={`px-6 py-4 text-sm font-medium flex items-center gap-2 whitespace-nowrap transition-colors ${activeTab === 'users' ? 'border-b-2 border-blue-600 text-blue-600 bg-blue-50/50' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'}`}><Users className="w-4 h-4" /> Сотрудники</button>
                    <button onClick={() => setActiveTab('requests')} className={`px-6 py-4 text-sm font-medium flex items-center gap-2 whitespace-nowrap transition-colors tabular-nums ${activeTab === 'requests' ? 'border-b-2 border-blue-600 text-blue-600 bg-blue-50/50' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'}`}><ClipboardCheck className="w-4 h-4" /> Заявки на отпуск{pendingCount > 0 ? ` (${pendingCount})` : ''}</button>
                    <button onClick={() => setActiveTab('depts')} className={`px-6 py-4 text-sm font-medium flex items-center gap-2 whitespace-nowrap transition-colors ${activeTab === 'depts' ? 'border-b-2 border-blue-600 text-blue-600 bg-blue-50/50' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'}`}><Briefcase className="w-4 h-4" /> Отделы</button>
                    <button onClick={() => setActiveTab('holidays')} className={`px-6 py-4 text-sm font-medium flex items-center gap-2 whitespace-nowrap transition-colors ${activeTab === 'holidays' ? 'border-b-2 border-blue-600 text-blue-600 bg-blue-50/50' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'}`}><Calendar className="w-4 h-4" /> Праздники</button>
                    <button onClick={() => setActiveTab('email')} className={`px-6 py-4 text-sm font-medium flex items-center gap-2 whitespace-nowrap transition-colors ${activeTab === 'email' ? 'border-b-2 border-blue-600 text-blue-600 bg-blue-50/50' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'}`}><Mail className="w-4 h-4" /> Шаблоны писем</button>
                    <button onClick={() => setActiveTab('telegram')} className={`px-6 py-4 text-sm font-medium flex items-center gap-2 whitespace-nowrap transition-colors ${activeTab === 'telegram' ? 'border-b-2 border-sky-600 text-sky-600 bg-sky-50/50' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'}`}><Send className="w-4 h-4" /> Telegram</button>
                    <button onClick={() => setActiveTab('settings')} className={`px-6 py-4 text-sm font-medium flex items-center gap-2 whitespace-nowrap transition-colors ${activeTab === 'settings' ? 'border-b-2 border-blue-600 text-blue-600 bg-blue-50/50' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'}`}><Settings className="w-4 h-4" /> Настройки</button>
                    <button onClick={() => setActiveTab('audit')} className={`px-6 py-4 text-sm font-medium flex items-center gap-2 whitespace-nowrap transition-colors ${activeTab === 'audit' ? 'border-b-2 border-blue-600 text-blue-600 bg-blue-50/50' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'}`}><Shield className="w-4 h-4" /> Аудит</button>
                </div>
                <div className="p-6 bg-gray-50/50 min-h-[320px]">
                    {activeTab === 'users' && <UserManagement />}
                    {activeTab === 'requests' && onUpdateVacation && <VacationRequestsTab onUpdateVacation={onUpdateVacation} />}
                    {activeTab === 'depts' && <DepartmentManagement deptDocs={deptDocs} />}
                    {activeTab === 'holidays' && <HolidayManagement />}
                    {activeTab === 'email' && <EmailSettings />}
                    {activeTab === 'telegram' && <TelegramSettings />}
                    {activeTab === 'settings' && (<div className="grid grid-cols-1 md:grid-cols-2 gap-6"><BrandingSettings /><AuthSettingsManagement /><DatabaseBackup /><StatusBoardEmbedCard /></div>)}
                    {activeTab === 'audit' && <AuditLogViewer />}
                </div>
            </div>
        </div>
    );
};
