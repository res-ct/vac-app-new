import React, { useState, useMemo, useEffect } from 'react';
import { Clock, Check, X, AlertTriangle, Info, Ban, ChevronDown, ChevronRight, CheckCircle2 } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { countBillableDays, parseDateLocalObj, parseDateLocal, formatShortName } from '../lib/utils';
import { ConfirmModal } from './ConfirmModal';
import { ViewportModal } from './ViewportModal';
import emailjs from '@emailjs/browser';

export const ManagerApprovals = ({ onUpdateVacation }: any) => {
    const { currentUser, users, vacations, holidays, logAction, emailTemplates } = useAppContext();
    const [rejectModal, setRejectModal] = useState<any>(null);
    const [overlapModal, setOverlapModal] = useState<any>(null);
    const [newEmployeeModal, setNewEmployeeModal] = useState<any>(null);
    const [showApprovedList, setShowApprovedList] = useState<boolean>(false);
    const [cancelModal, setCancelModal] = useState<any>(null);
    const [cancelReason, setCancelReason] = useState<string>('');
    const [modalAnchorY, setModalAnchorY] = useState<number | null>(null);

    useEffect(() => {
        if (rejectModal || newEmployeeModal || overlapModal) {
            if ('parentIFrame' in window && (window as any).parentIFrame) {
                (window as any).parentIFrame.scrollToOffset(0, 0);
            } else {
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        }
    }, [rejectModal, newEmployeeModal, overlapModal]);

    const pendingRequests = useMemo(() => {
        return vacations.filter((v: any) => {
            const reqUser = users.find((u: any) => u.id === v.userId);
            if (v.status !== 'pending' || !reqUser || reqUser.id === currentUser.id) return false;
            if (currentUser.role === 'ceo') return reqUser.role === 'manager' || (reqUser.role === 'employee' && !users.some((u: any) => u.department === reqUser.department && u.role === 'manager'));
            if (currentUser.role === 'manager') return reqUser.department === currentUser.department && reqUser.role === 'employee';
            return false;
        }).map((v: any) => ({ ...v, user: users.find((u: any) => u.id === v.userId) }));
    }, [vacations, users, currentUser]);

    const approvedSubordinates = useMemo(() => {
        return vacations.filter((v: any) => {
            const reqUser = users.find((u: any) => u.id === v.userId);
            if (v.status !== 'approved' || !reqUser || reqUser.id === currentUser.id) return false;
            if (currentUser.role === 'ceo') return true;
            if (currentUser.role === 'manager') return reqUser.department === currentUser.department && reqUser.role === 'employee';
            return false;
        })
        .map((v: any) => ({ ...v, user: users.find((u: any) => u.id === v.userId) }))
        .sort((a: any, b: any) => parseDateLocal(a.startDate) - parseDateLocal(b.startDate));
    }, [vacations, users, currentUser]);

    const doApprove = (vacation: any) => {
        const { user: vacUser, ...cleanVac } = vacation;
        onUpdateVacation({ ...cleanVac, status: 'approved' });
        logAction('APPROVE_VACATION', `Согласован отпуск сотрудника ${formatShortName(vacUser.name)}`, cleanVac.id, cleanVac, { ...cleanVac, status: 'approved' });
        setOverlapModal(null);
        setNewEmployeeModal(null);
    };

    const checkOverlapAndApprove = (vacation: any) => {
        const overlappingUsers: string[] = [];
        vacations.forEach((v: any) => {
            if (v.status !== 'approved' || v.userId === vacation.userId) return;
            const otherUser = users.find((u: any) => u.id === v.userId);
            if (!otherUser || otherUser.department !== vacation.user.department) return;
            
            const s1 = new Date(vacation.startDate).getTime();
            const e1 = new Date(vacation.endDate).getTime();
            const s2 = new Date(v.startDate).getTime();
            const e2 = new Date(v.endDate).getTime();
            
            if (s1 <= e2 && e1 >= s2) {
                overlappingUsers.push(formatShortName(otherUser.name));
            }
        });

        if (overlappingUsers.length > 0) {
            setOverlapModal({ vacation, overlappingUsers: Array.from(new Set(overlappingUsers)) });
        } else {
            doApprove(vacation);
        }
    };

    const handleApproveClick = (vacation: any) => {
        if (vacation.user.hireDate) {
            const hireDate = new Date(vacation.user.hireDate);
            const sixMonthsAgo = new Date();
            sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
            if (hireDate > sixMonthsAgo) {
                setNewEmployeeModal(vacation);
                return;
            }
        }
        checkOverlapAndApprove(vacation);
    };

    const confirmReject = async () => { 
        if (rejectModal) { 
            const { user: vacUser, ...cleanVac } = rejectModal;
            onUpdateVacation({ ...cleanVac, status: 'rejected' }); 
            logAction('REJECT_VACATION', `Отклонен отпуск сотрудника ${formatShortName(vacUser?.name)}`, cleanVac.id, cleanVac, { ...cleanVac, status: 'rejected' }); 
            
            window.dispatchEvent(new CustomEvent('app-toast', { 
                detail: { 
                    title: 'Уведомление сотруднику', 
                    message: `Отправлено письмо об отклонении для ${formatShortName(vacUser?.name)}.`, 
                    type: 'email' 
                } 
            }));

            try {
                const subject = emailTemplates?.rejectionSubject || 'Заявка на отпуск отклонена';
                let message = emailTemplates?.rejectionMessage || 'Здравствуйте, {{name}}. Ваша заявка на отпуск с {{startDate}} по {{endDate}} была отклонена руководителем.';
                message = message.replace(/{{name}}/g, formatShortName(vacUser.name)).replace(/{{startDate}}/g, new Date(cleanVac.startDate).toLocaleDateString()).replace(/{{endDate}}/g, new Date(cleanVac.endDate).toLocaleDateString());

                await emailjs.send(
                    'service_0rphyiq', 
                    'template_ledfu5o', 
                    { 
                        to_email: vacUser.email,
                        to_name: formatShortName(vacUser.name),
                        cc_emails: emailTemplates?.rejectionCc || '',
                        subject: subject,
                        message: message
                    }, 
                    '5Q8hmgz0oZzkUr87Z'
                );
            } catch (e: any) {
                console.error("Error sending rejection email:", e);
                window.dispatchEvent(new CustomEvent('app-toast', { 
                    detail: { 
                        title: 'Ошибка отправки письма', 
                        message: `EmailJS: ${e.text || e.message || 'Проверьте Service ID и настройки.'}`, 
                        type: 'error' 
                    } 
                }));
            }

            setRejectModal(null); 
        } 
    };

    const confirmCancelApproved = async () => {
        if (!cancelModal) return;
        const { user: vacUser, ...cleanVac } = cancelModal;
        await onUpdateVacation({
            ...cleanVac,
            status: 'cancelled',
            cancelReason: cancelReason.trim() || null,
            cancelledAt: Date.now(),
            cancelledBy: currentUser.name
        });
        window.dispatchEvent(new CustomEvent('app-toast', {
            detail: {
                title: 'Отпуск отменён',
                message: `Согласованный отпуск сотрудника ${formatShortName(vacUser?.name) || ''} отменён, дни возвращены на баланс.`,
                type: 'self'
            }
        }));
        setCancelModal(null);
        setCancelReason('');
    };

    if (pendingRequests.length === 0 && approvedSubordinates.length === 0) return null;

    return (
        <div className="space-y-4 mb-6 animate-fadeIn">
            {pendingRequests.length > 0 && (
                <div className="bg-white rounded-xl shadow-sm border border-orange-200 overflow-hidden">
                    <div className="bg-orange-50 px-6 py-4 border-b border-orange-100 flex items-center justify-between">
                        <h3 className="font-bold text-orange-800 flex items-center gap-2">
                            <Clock className="w-5 h-5" /> Заявки на согласование ({pendingRequests.length})
                        </h3>
                    </div>
                    <div className="divide-y divide-gray-100">
                        {pendingRequests.map((req: any) => (
                            <div key={req._docId || req.id} className="p-4 flex items-center justify-between hover:bg-orange-50/30 transition-colors flex-wrap gap-3">
                                <div className="flex items-center gap-4">
                                    <div className="w-10 h-10 rounded-full bg-gray-200 flex items-center justify-center font-bold text-gray-600 text-sm">{req.user.avatar}</div>
                                    <div>
                                        <div className="font-semibold text-gray-800">{formatShortName(req.user.name)}</div>
                                        <div className="text-sm text-gray-500">
                                            {parseDateLocalObj(req.startDate).toLocaleDateString()} — {parseDateLocalObj(req.endDate).toLocaleDateString()}{' '}
                                            <span className="ml-1 font-medium text-indigo-600">({countBillableDays(req.startDate, req.endDate, holidays)} дн.)</span>
                                        </div>
                                    </div>
                                </div>
                                <div className="flex gap-2">
                                    <button onClick={() => handleApproveClick(req)} className="flex items-center gap-1 px-3 py-2 bg-green-100 text-green-700 rounded-lg hover:bg-green-200 text-sm"><Check className="w-4 h-4" /> Согласовать</button>
                                    <button onClick={() => setRejectModal(req)} className="flex items-center gap-1 px-3 py-2 bg-red-100 text-red-700 rounded-lg hover:bg-red-200 text-sm"><X className="w-4 h-4" /> Отклонить</button>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {approvedSubordinates.length > 0 && (
                <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                    <button
                        type="button"
                        onClick={() => setShowApprovedList((prev) => !prev)}
                        className="w-full px-6 py-3 bg-gray-50 hover:bg-gray-100/80 flex items-center justify-between text-left transition-colors"
                    >
                        <span className="text-sm font-semibold text-gray-700 flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            Согласованные отпуска сотрудников ({approvedSubordinates.length})
                            <span className="text-xs font-normal text-gray-400 hidden sm:inline">
                                — можно отменить при изменении обстоятельств
                            </span>
                        </span>
                        {showApprovedList ? <ChevronDown className="w-4 h-4 text-gray-500" /> : <ChevronRight className="w-4 h-4 text-gray-500" />}
                    </button>

                    {showApprovedList && (
                        <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
                            {approvedSubordinates.map((vac: any) => (
                                <div key={`appr-${vac._docId || vac.id}`} className="px-6 py-3 flex items-center justify-between hover:bg-gray-50 transition-colors flex-wrap gap-3">
                                    <div className="flex items-center gap-3">
                                        <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs">
                                            {vac.user.avatar}
                                        </div>
                                        <div>
                                            <div className="text-sm font-semibold text-gray-800">
                                                {formatShortName(vac.user.name)}{' '}
                                                <span className="text-xs font-normal text-gray-400">({vac.user.department})</span>
                                            </div>
                                            <div className="text-xs text-gray-500">
                                                {parseDateLocalObj(vac.startDate).toLocaleDateString()} — {parseDateLocalObj(vac.endDate).toLocaleDateString()}{' '}
                                                <span className="font-semibold text-blue-600">({countBillableDays(vac.startDate, vac.endDate, holidays)} дн.)</span>
                                            </div>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            setModalAnchorY(e.clientY);
                                            setCancelReason('');
                                            setCancelModal(vac);
                                        }}
                                        className="flex items-center gap-1.5 px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg text-xs font-medium transition-colors"
                                    >
                                        <Ban className="w-3.5 h-3.5" /> Отменить отпуск
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            <ConfirmModal isOpen={!!rejectModal} title="Отклонение" message={`Отклонить заявку сотрудника?`} confirmText="Отклонить" isDanger={true} onConfirm={confirmReject} onCancel={() => setRejectModal(null)} />
            
            <ViewportModal
                isOpen={!!cancelModal}
                onClose={() => {
                    setCancelModal(null);
                    setCancelReason('');
                }}
                anchorY={modalAnchorY}
            >
                {cancelModal && (
                    <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 border border-gray-200">
                        <div className="flex items-center gap-3 mb-3">
                            <div className="w-10 h-10 rounded-full bg-red-100 text-red-600 flex items-center justify-center flex-shrink-0">
                                <Ban className="w-5 h-5" />
                            </div>
                            <div>
                                <h4 className="font-bold text-gray-800 text-lg">Отмена согласованного отпуска</h4>
                                <p className="text-xs text-gray-500">{formatShortName(cancelModal.user?.name)}</p>
                            </div>
                        </div>
                        <p className="text-sm text-gray-600 mb-4">
                            Отпуск с <b>{parseDateLocalObj(cancelModal.startDate).toLocaleDateString()}</b> по{' '}
                            <b>{parseDateLocalObj(cancelModal.endDate).toLocaleDateString()}</b> (
                            {countBillableDays(cancelModal.startDate, cancelModal.endDate, holidays)} дн.) будет отменён, а дни вернутся на баланс сотрудника.
                        </p>
                        <div className="mb-5">
                            <label className="block text-xs font-medium text-gray-600 mb-1">
                                Причина отмены (необязательно)
                            </label>
                            <input
                                type="text"
                                value={cancelReason}
                                onChange={(e) => setCancelReason(e.target.value)}
                                placeholder="Например: изменились обстоятельства / перенос"
                                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm outline-none focus:border-red-500"
                            />
                        </div>
                        <div className="flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setCancelModal(null);
                                    setCancelReason('');
                                }}
                                className="px-4 py-2 bg-gray-100 text-gray-700 font-medium rounded-lg hover:bg-gray-200 transition-colors text-sm"
                            >
                                Назад
                            </button>
                            <button
                                type="button"
                                onClick={confirmCancelApproved}
                                className="px-4 py-2 bg-red-600 text-white font-medium rounded-lg hover:bg-red-700 transition-colors text-sm"
                            >
                                Отменить отпуск
                            </button>
                        </div>
                    </div>
                )}
            </ViewportModal>

            {newEmployeeModal && (
                <div className="fixed inset-0 bg-black/50 z-50 flex items-start justify-center pt-32 p-4 backdrop-blur-sm animate-fadeIn">
                    <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 border border-gray-200 text-center">
                        <div className="w-12 h-12 rounded-full bg-blue-100 flex items-center justify-center mx-auto mb-4">
                            <Info className="w-6 h-6 text-blue-600" />
                        </div>
                        <h4 className="font-bold text-gray-800 text-lg mb-2">Малый срок работы</h4>
                        <p className="text-sm text-gray-600 mb-6">
                            Сотрудник <strong>{formatShortName(newEmployeeModal.user.name)}</strong> работает в компании менее 6 месяцев (дата найма: {new Date(newEmployeeModal.user.hireDate).toLocaleDateString()}).
                            <br/><br/>
                            Вы уверены, что хотите продолжить согласование?
                        </p>
                        <div className="flex gap-3">
                            <button onClick={() => setNewEmployeeModal(null)} className="flex-1 py-2 bg-gray-100 text-gray-800 font-medium rounded-lg hover:bg-gray-200 transition-colors">
                                Отмена
                            </button>
                            <button onClick={() => { setRejectModal(newEmployeeModal); setNewEmployeeModal(null); }} className="flex-1 py-2 bg-red-100 text-red-700 font-medium rounded-lg hover:bg-red-200 transition-colors">
                                Отклонить
                            </button>
                            <button onClick={() => {
                                const vac = newEmployeeModal;
                                setNewEmployeeModal(null);
                                checkOverlapAndApprove(vac);
                            }} className="flex-1 py-2 bg-green-600 text-white font-medium rounded-lg hover:bg-green-700 transition-colors">
                                Согласовать
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {overlapModal && (
                <div className="fixed inset-0 bg-black/50 z-50 flex items-start justify-center pt-32 p-4 backdrop-blur-sm animate-fadeIn">
                    <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 border border-gray-200 text-center">
                        <div className="w-12 h-12 rounded-full bg-amber-100 flex items-center justify-center mx-auto mb-4">
                            <AlertTriangle className="w-6 h-6 text-amber-600" />
                        </div>
                        <h4 className="font-bold text-gray-800 text-lg mb-2">Пересечение отпусков</h4>
                        <p className="text-sm text-gray-600 mb-6">
                            Дни отпуска сотрудника <strong>{formatShortName(overlapModal.vacation.user.name)}</strong> пересекаются с отпусками следующих коллег из этого же отдела:
                            <br/><br/>
                            <span className="font-medium text-gray-800">{overlapModal.overlappingUsers.join(', ')}</span>
                            <br/><br/>
                            Вы уверены, что хотите согласовать этот отпуск?
                        </p>
                        <div className="flex gap-3">
                            <button onClick={() => setOverlapModal(null)} className="flex-1 py-2 bg-gray-100 text-gray-800 font-medium rounded-lg hover:bg-gray-200 transition-colors">
                                Отмена
                            </button>
                            <button onClick={() => { setRejectModal(overlapModal.vacation); setOverlapModal(null); }} className="flex-1 py-2 bg-red-100 text-red-700 font-medium rounded-lg hover:bg-red-200 transition-colors">
                                Отклонить
                            </button>
                            <button onClick={() => doApprove(overlapModal.vacation)} className="flex-1 py-2 bg-green-600 text-white font-medium rounded-lg hover:bg-green-700 transition-colors">
                                Согласовать
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
