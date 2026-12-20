export interface BrandingSettings {
  appName: string;
  adminPanelName: string;
  companyName: string;
  ceoPosition: string;
  ceoName: string;
  logoDataUrl: string;
  accentColor: string;
  docxBodyTemplate: string;
}

export const DEFAULT_BRANDING_SETTINGS: BrandingSettings = {
  appName: 'График отпусков',
  adminPanelName: 'HR Панель',
  companyName: 'ООО «РЭС - Креативные технологии»',
  ceoPosition: 'Генеральному директору',
  ceoName: 'Староверову Е.А.',
  logoDataUrl: '',
  accentColor: '#2563eb',
  docxBodyTemplate:
    'Прошу предоставить мне ежегодный основной оплачиваемый отпуск с «{{day}}» {{month}} {{year}} года продолжительностью {{days}} календарных дней.'
};

export const BRANDING_COLOR_PRESETS = [
  { label: 'Синий', value: '#2563eb' },
  { label: 'Индиго', value: '#4f46e5' },
  { label: 'Изумрудный', value: '#059669' },
  { label: 'Бирюзовый', value: '#0d9488' },
  { label: 'Фиолетовый', value: '#7c3aed' },
  { label: 'Графит', value: '#334155' },
  { label: 'Янтарный', value: '#d97706' },
  { label: 'Рубиновый', value: '#dc2626' }
];

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

export const sanitizeAccentColor = (value?: string | null): string => {
  const cleaned = (value || '').trim();
  return HEX_COLOR_REGEX.test(cleaned) ? cleaned : DEFAULT_BRANDING_SETTINGS.accentColor;
};

export const sanitizeLogoDataUrl = (value?: string | null): string => {
  const cleaned = (value || '').trim();
  if (!cleaned) return '';
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(cleaned)) {
    return cleaned;
  }
  if (/^https:\/\/[^\s"'<>]+$/i.test(cleaned)) {
    return cleaned;
  }
  return '';
};

export const getContrastTextColor = (hex: string): string => {
  const safe = sanitizeAccentColor(hex).slice(1);
  const r = parseInt(safe.slice(0, 2), 16);
  const g = parseInt(safe.slice(2, 4), 16);
  const b = parseInt(safe.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#111827' : '#ffffff';
};

export const mergeBrandingSettings = (raw?: Partial<BrandingSettings> | null): BrandingSettings => ({
  appName: (raw?.appName || '').trim() || DEFAULT_BRANDING_SETTINGS.appName,
  adminPanelName: (raw?.adminPanelName || '').trim() || DEFAULT_BRANDING_SETTINGS.adminPanelName,
  companyName: (raw?.companyName || '').trim() || DEFAULT_BRANDING_SETTINGS.companyName,
  ceoPosition: (raw?.ceoPosition || '').trim() || DEFAULT_BRANDING_SETTINGS.ceoPosition,
  ceoName: (raw?.ceoName || '').trim() || DEFAULT_BRANDING_SETTINGS.ceoName,
  logoDataUrl: sanitizeLogoDataUrl(raw?.logoDataUrl),
  accentColor: sanitizeAccentColor(raw?.accentColor),
  docxBodyTemplate: (raw?.docxBodyTemplate || '').trim() || DEFAULT_BRANDING_SETTINGS.docxBodyTemplate
});

/**
 * Safely converts an uploaded logo image into a compact PNG Data URL (max 256px)
 * so it fits comfortably inside a single Firestore document and avoids active SVG scripts.
 */
export const convertLogoFileToDataUrl = (file: File, maxSize = 256): Promise<string> => {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Выберите файл изображения (PNG, JPG, WebP или SVG).'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      reject(new Error('Размер файла не должен превышать 5 МБ.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Не удалось прочитать файл изображения.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Не удалось обработать изображение.'));
      img.onload = () => {
        const w = img.naturalWidth || maxSize;
        const h = img.naturalHeight || maxSize;
        const scale = Math.min(1, maxSize / Math.max(w, h));
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Браузер не поддерживает обработку изображения.'));
          return;
        }
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const dataUrl = canvas.toDataURL('image/png', 0.92);
        if (dataUrl.length > 450_000) {
          reject(new Error('Логотип слишком большой даже после сжатия. Попробуйте файл меньшего размера.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
};
