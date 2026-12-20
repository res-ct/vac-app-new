import React, { useEffect, useRef, useState } from 'react';
import {
  Palette,
  Building2,
  FileText,
  Upload,
  Trash2,
  RotateCcw,
  Save,
  Download,
  Calendar,
  Eye
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import {
  BRANDING_COLOR_PRESETS,
  BrandingSettings as BrandingSettingsType,
  DEFAULT_BRANDING_SETTINGS,
  convertLogoFileToDataUrl,
  getContrastTextColor,
  mergeBrandingSettings
} from '../lib/branding';
import { generateVacationDocument } from '../lib/documentGenerator';

const DOCX_VARIABLES = [
  '{{day}}',
  '{{month}}',
  '{{year}}',
  '{{days}}',
  '{{startDate}}',
  '{{endDate}}',
  '{{name}}',
  '{{company}}'
];

const buildPreviewBody = (template: string, companyName: string) => {
  const sampleStart = new Date();
  sampleStart.setDate(sampleStart.getDate() + 14);
  const sampleEnd = new Date(sampleStart);
  sampleEnd.setDate(sampleEnd.getDate() + 13);

  const months = [
    'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
  ];

  return (template || DEFAULT_BRANDING_SETTINGS.docxBodyTemplate)
    .replace(/\{\{day\}\}/g, String(sampleStart.getDate()))
    .replace(/\{\{month\}\}/g, months[sampleStart.getMonth()])
    .replace(/\{\{year\}\}/g, String(sampleStart.getFullYear()))
    .replace(/\{\{days\}\}/g, '14')
    .replace(/\{\{startDate\}\}/g, sampleStart.toLocaleDateString('ru-RU'))
    .replace(/\{\{endDate\}\}/g, sampleEnd.toLocaleDateString('ru-RU'))
    .replace(/\{\{name\}\}/g, 'Иванов И.И.')
    .replace(/\{\{company\}\}/g, companyName || DEFAULT_BRANDING_SETTINGS.companyName);
};

export const BrandingSettings = () => {
  const { brandingSettings, updateBrandingSettings, logAction } = useAppContext();
  const [form, setForm] = useState<BrandingSettingsType>(() => mergeBrandingSettings(brandingSettings));
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [isGeneratingSample, setIsGeneratingSample] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [hexDraft, setHexDraft] = useState<string>(() => mergeBrandingSettings(brandingSettings).accentColor);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const merged = mergeBrandingSettings(brandingSettings);
    setForm(merged);
    setHexDraft(merged.accentColor);
  }, [brandingSettings]);

  const setField = <K extends keyof BrandingSettingsType>(key: K, value: BrandingSettingsType[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleAccentChange = (hex: string) => {
    setHexDraft(hex);
    if (/^#[0-9a-fA-F]{6}$/.test(hex.trim())) {
      setField('accentColor', hex.trim().toLowerCase());
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLogoError(null);
    setIsUploadingLogo(true);
    try {
      const dataUrl = await convertLogoFileToDataUrl(file, 256);
      setField('logoDataUrl', dataUrl);
    } catch (err: any) {
      setLogoError(err?.message || 'Не удалось загрузить логотип.');
    } finally {
      setIsUploadingLogo(false);
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const normalized = mergeBrandingSettings(form);
      await updateBrandingSettings(normalized);
      setForm(normalized);
      setHexDraft(normalized.accentColor);
      logAction(
        'UPDATE_BRANDING_SETTINGS',
        `Обновлены настройки брендинга и реквизитов .docx (${normalized.companyName})`
      );
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Брендинг сохранён',
            message: 'Название, цвет, логотип и реквизиты заявлений .docx обновлены.',
            type: 'success'
          }
        })
      );
    } catch (err: any) {
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Ошибка сохранения',
            message: err?.message || 'Не удалось сохранить настройки брендинга.',
            type: 'error'
          }
        })
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = () => {
    setLogoError(null);
    setForm(DEFAULT_BRANDING_SETTINGS);
    setHexDraft(DEFAULT_BRANDING_SETTINGS.accentColor);
  };

  const handleDownloadSampleDocx = async () => {
    setIsGeneratingSample(true);
    try {
      const start = new Date();
      start.setDate(start.getDate() + 14);
      const end = new Date(start);
      end.setDate(end.getDate() + 13);
      const toIsoDate = (d: Date) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      await generateVacationDocument(
        { name: 'Иванов Иван Иванович', department: 'Отдел разработки', position: 'Ведущий разработчик' },
        toIsoDate(start),
        toIsoDate(end),
        14,
        mergeBrandingSettings(form)
      );
    } catch (err: any) {
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: {
            title: 'Ошибка генерации .docx',
            message: err?.message || 'Не удалось сформировать тестовый документ.',
            type: 'error'
          }
        })
      );
    } finally {
      setIsGeneratingSample(false);
    }
  };

  const previewTextColor = getContrastTextColor(form.accentColor);
  const previewBody = buildPreviewBody(form.docxBodyTemplate, form.companyName);

  return (
    <div className="md:col-span-2 bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
      <div className="px-6 py-4 border-b border-gray-100 bg-gray-50/70 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs"
            style={{ backgroundColor: form.accentColor, color: previewTextColor }}
          >
            {form.logoDataUrl ? (
              <img
                src={form.logoDataUrl}
                alt="Логотип"
                className="w-7 h-7 object-contain rounded"
              />
            ) : (
              <Palette className="w-5 h-5" />
            )}
          </div>
          <div>
            <h3 className="font-bold text-gray-800 text-base">Брендинг и реквизиты .docx</h3>
            <p className="text-xs text-gray-500">
              Название сервиса, логотип, акцентный цвет и данные для генерации Word-заявлений
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 text-xs font-semibold transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Сбросить к стандартным
          </button>
          <button
            type="button"
            onClick={handleDownloadSampleDocx}
            disabled={isGeneratingSample}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-semibold transition-colors disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            {isGeneratingSample ? 'Генерация...' : 'Тестовое .docx'}
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: form.accentColor, color: previewTextColor }}
          >
            <Save className="w-3.5 h-3.5" />
            {isSaving ? 'Сохранение...' : 'Сохранить'}
          </button>
        </div>
      </div>

      <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Brand Identity */}
        <div className="lg:col-span-6 space-y-5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-gray-500">
            <Palette className="w-3.5 h-3.5" />
            Оформление сервиса
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Название сервиса
              </label>
              <input
                type="text"
                value={form.appName}
                onChange={(e) => setField('appName', e.target.value)}
                placeholder={DEFAULT_BRANDING_SETTINGS.appName}
                className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Название админ-панели
              </label>
              <input
                type="text"
                value={form.adminPanelName}
                onChange={(e) => setField('adminPanelName', e.target.value)}
                placeholder={DEFAULT_BRANDING_SETTINGS.adminPanelName}
                className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {/* Logo Upload */}
          <div className="p-4 rounded-xl border border-gray-200 bg-gray-50/60 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0 overflow-hidden shadow-xs border border-white/60"
                  style={{ backgroundColor: form.logoDataUrl ? '#ffffff' : form.accentColor, color: previewTextColor }}
                >
                  {form.logoDataUrl ? (
                    <img
                      src={form.logoDataUrl}
                      alt="Предпросмотр логотипа"
                      className="w-full h-full object-contain p-1"
                    />
                  ) : (
                    <Calendar className="w-6 h-6" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-gray-800">Логотип компании</div>
                  <div className="text-xs text-gray-500">
                    PNG, JPG, WebP или SVG (автоматически сжимается до 256 px)
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploadingLogo}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {isUploadingLogo ? 'Обработка...' : 'Загрузить'}
                </button>
                {form.logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setField('logoDataUrl', '');
                      setLogoError(null);
                    }}
                    className="p-1.5 rounded-lg bg-white border border-red-200 text-red-600 hover:bg-red-50 transition-colors"
                    title="Удалить логотип"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
              onChange={handleLogoUpload}
              className="hidden"
            />
            {logoError && (
              <div className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">
                {logoError}
              </div>
            )}
          </div>

          {/* Accent Color */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-gray-700">
              Акцентный цвет бренда
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {BRANDING_COLOR_PRESETS.map((preset) => {
                const isSelected = form.accentColor.toLowerCase() === preset.value.toLowerCase();
                return (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => handleAccentChange(preset.value)}
                    title={preset.label}
                    className={`w-8 h-8 rounded-lg transition-transform hover:scale-105 ${
                      isSelected ? 'ring-2 ring-offset-2 ring-gray-800 scale-105' : 'border border-black/10'
                    }`}
                    style={{ backgroundColor: preset.value }}
                  />
                );
              })}

              <div className="flex items-center gap-2 pl-2 border-l border-gray-200">
                <input
                  type="color"
                  value={form.accentColor}
                  onChange={(e) => handleAccentChange(e.target.value)}
                  aria-label="Выбрать произвольный цвет"
                  className="w-8 h-8 rounded cursor-pointer border border-gray-200 bg-white p-0.5"
                />
                <input
                  type="text"
                  value={hexDraft}
                  onChange={(e) => handleAccentChange(e.target.value)}
                  maxLength={7}
                  className="w-24 px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs font-mono uppercase text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="#2563EB"
                />
              </div>
            </div>
          </div>

          {/* Company & CEO requisites */}
          <div className="pt-2 border-t border-gray-100 space-y-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-gray-500">
              <Building2 className="w-3.5 h-3.5" />
              Реквизиты организации для .docx
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Название компании
              </label>
              <input
                type="text"
                value={form.companyName}
                onChange={(e) => setField('companyName', e.target.value)}
                placeholder={DEFAULT_BRANDING_SETTINGS.companyName}
                className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Должность руководителя (в дат. падеже)
                </label>
                <input
                  type="text"
                  value={form.ceoPosition}
                  onChange={(e) => setField('ceoPosition', e.target.value)}
                  placeholder={DEFAULT_BRANDING_SETTINGS.ceoPosition}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  ФИО руководителя (в дат. падеже)
                </label>
                <input
                  type="text"
                  value={form.ceoName}
                  onChange={(e) => setField('ceoName', e.target.value)}
                  placeholder={DEFAULT_BRANDING_SETTINGS.ceoName}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right: DOCX Template + Live Preview */}
        <div className="lg:col-span-6 space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-gray-500">
            <FileText className="w-3.5 h-3.5" />
            Шаблон текста заявления .docx
          </div>

          <div>
            <textarea
              rows={4}
              value={form.docxBodyTemplate}
              onChange={(e) => setField('docxBodyTemplate', e.target.value)}
              placeholder={DEFAULT_BRANDING_SETTINGS.docxBodyTemplate}
              className="w-full px-3 py-2.5 rounded-lg border border-gray-200 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {DOCX_VARIABLES.map((token) => (
                <button
                  key={token}
                  type="button"
                  onClick={() =>
                    setField('docxBodyTemplate', `${form.docxBodyTemplate}${form.docxBodyTemplate.endsWith(' ') || !form.docxBodyTemplate ? '' : ' '}${token}`)
                  }
                  className="px-2 py-0.5 rounded bg-gray-100 hover:bg-gray-200 text-gray-700 text-[11px] font-mono transition-colors"
                  title="Нажмите, чтобы вставить переменную"
                >
                  {token}
                </button>
              ))}
            </div>
          </div>

          {/* Live Document Preview */}
          <div className="rounded-xl border border-gray-200 bg-gray-50/80 p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-semibold text-gray-500">
              <span className="inline-flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5" />
                Предпросмотр заявления
              </span>
              <span className="text-[11px] font-normal">пример данных</span>
            </div>

            <div className="bg-white border border-gray-200 rounded-lg p-5 shadow-2xs text-gray-900 font-serif text-[13px] leading-relaxed space-y-5">
              <div className="flex justify-end">
                <div className="w-3/5 text-left space-y-0.5">
                  <div>{form.ceoPosition || DEFAULT_BRANDING_SETTINGS.ceoPosition}</div>
                  <div>{form.companyName || DEFAULT_BRANDING_SETTINGS.companyName}</div>
                  <div>{form.ceoName || DEFAULT_BRANDING_SETTINGS.ceoName}</div>
                  <div className="pt-1.5 text-gray-700">от Отдел разработки</div>
                  <div className="text-gray-700">Иванов Иван Иванович</div>
                </div>
              </div>

              <div className="text-center font-bold tracking-wide text-sm pt-1">
                ЗАЯВЛЕНИЕ
              </div>

              <p className="indent-6 text-justify">{previewBody}</p>

              <div className="pt-2 flex items-center justify-between text-xs text-gray-600">
                <span>{new Date().toLocaleDateString('ru-RU')}</span>
                <span>________________ / Иванов И.И. /</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
