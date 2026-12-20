import React, { useMemo, useState } from 'react';
import { Monitor, Copy, Check, ExternalLink } from 'lucide-react';
import { useAppContext } from '../context/AppContext';

export const StatusBoardEmbedCard: React.FC = () => {
  const { departments } = useAppContext();
  const [selectedDept, setSelectedDept] = useState<string>('ALL');
  const [darkTheme, setDarkTheme] = useState<boolean>(false);
  const [copiedType, setCopiedType] = useState<'link' | 'iframe' | null>(null);

  const directUrl = useMemo(() => {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('view', 'status');
    if (selectedDept !== 'ALL') url.searchParams.set('dept', selectedDept);
    if (darkTheme) url.searchParams.set('theme', 'dark');
    return url.toString();
  }, [selectedDept, darkTheme]);

  const iframeCode = `<iframe src="${directUrl}" width="100%" height="760" style="border:0;border-radius:12px;overflow:hidden;" loading="lazy"></iframe>`;

  const copyText = async (text: string, type: 'link' | 'iframe') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      window.setTimeout(() => setCopiedType(null), 2000);
    } catch {
      // ignore clipboard errors in restricted iframes
    }
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 space-y-4 md:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
            <Monitor className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-gray-800">Табло «Статус команды» (для ТВ и вики)</h3>
            <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
              Открытый read-only экран без входа и личных данных: показывает только кто сегодня в отпуске, кто на замене и дату выхода.
            </p>
          </div>
        </div>

        <a
          href={directUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors shrink-0"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Открыть табло
        </a>
      </div>

      <div className="flex flex-wrap items-end gap-4 pt-2 border-t border-gray-100">
        <div className="min-w-[200px]">
          <label className="block text-xs font-medium text-gray-600 mb-1">Показать отдел</label>
          <select
            value={selectedDept}
            onChange={(e) => setSelectedDept(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs bg-white outline-none focus:border-blue-500"
          >
            <option value="ALL">Все отделы</option>
            {(departments || []).map((d: string) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-center gap-2 text-xs font-medium text-gray-700 cursor-pointer pb-2">
          <input
            type="checkbox"
            checked={darkTheme}
            onChange={(e) => setDarkTheme(e.target.checked)}
            className="w-4 h-4 rounded border-gray-300 text-blue-600"
          />
          Тёмная тема (для офисного ТВ)
        </label>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-gray-700">Прямая ссылка</div>
          <div className="flex gap-2">
            <input
              type="text"
              readOnly
              value={directUrl}
              className="flex-1 px-3 py-2 border border-gray-200 bg-gray-50 rounded-lg text-xs font-mono text-gray-700 outline-none"
            />
            <button
              type="button"
              onClick={() => copyText(directUrl, 'link')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shrink-0"
            >
              {copiedType === 'link' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedType === 'link' ? 'Готово' : 'Копировать'}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-gray-700">Код встраивания (iframe для вики)</div>
          <div className="flex gap-2">
            <input
              type="text"
              readOnly
              value={iframeCode}
              className="flex-1 px-3 py-2 border border-gray-200 bg-gray-50 rounded-lg text-xs font-mono text-gray-700 outline-none"
            />
            <button
              type="button"
              onClick={() => copyText(iframeCode, 'iframe')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shrink-0"
            >
              {copiedType === 'iframe' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedType === 'iframe' ? 'Готово' : 'Копировать'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
