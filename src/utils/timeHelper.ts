// src/utils/timeHelper.ts
// Format waktu otomatis: Server game WarEra memakai patokan UTC.
// Modul ini mengonversi UTC langsung ke jam lokal browser pengguna (WIB, WITA, WIT, atau zona waktu dunia).

export interface TimeFormatOptions {
  showSeconds?: boolean;
  showDate?: boolean;
  showTimezone?: boolean;
  includeUtcHint?: boolean;
  locale?: string; // 'id-ID' atau 'en-US'
}

/**
 * Mendapatkan timezone lokal pengguna (misal 'Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura', 'UTC')
 */
export function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * Singkatan timezone lokal (WIB, WITA, WIT, UTC, EST, dll.)
 */
export function getLocalTimeZoneAbbr(): string {
  try {
    const tz = getLocalTimeZone();
    if (tz.includes('Jakarta') || tz.includes('Pontianak')) return 'WIB';
    if (tz.includes('Makassar') || tz.includes('Ujung_Pandang') || tz.includes('Bali') || tz.includes('Denpasar')) return 'WITA';
    if (tz.includes('Jayapura')) return 'WIT';
    
    // Fallback format short
    const parts = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(new Date());
    const tzPart = parts.find(p => p.type === 'timeZoneName');
    return tzPart ? tzPart.value : tz;
  } catch {
    return 'Local';
  }
}

/**
 * Mengonversi timestamp (string ISO, number ms, atau Date) ke format jam lokal pengguna.
 */
export function formatLocalTime(
  time: string | number | Date | null | undefined,
  options: TimeFormatOptions = {}
): string {
  if (!time) return '-';
  const d = new Date(time);
  if (isNaN(d.getTime())) return '-';

  const locale = options.locale || (typeof window !== 'undefined' && localStorage.getItem('warera_lang') === 'en' ? 'en-US' : 'id-ID');
  const tzAbbr = getLocalTimeZoneAbbr();

  const timeOptions: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...(options.showSeconds ? { second: '2-digit' } : {}),
  };

  if (options.showDate) {
    timeOptions.day = '2-digit';
    timeOptions.month = 'short';
    timeOptions.year = d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined;
  }

  const formatted = d.toLocaleString(locale, timeOptions);
  const tzSuffix = options.showTimezone !== false ? ` ${tzAbbr}` : '';

  if (options.includeUtcHint) {
    const utcHours = String(d.getUTCHours()).padStart(2, '0');
    const utcMinutes = String(d.getUTCMinutes()).padStart(2, '0');
    return `${formatted}${tzSuffix} (${utcHours}:${utcMinutes} UTC)`;
  }

  return `${formatted}${tzSuffix}`;
}

/**
 * Format tanggal ringkas (misal: "08 Nov" atau "08 Nov 2026")
 */
export function formatLocalDate(
  time: string | number | Date | null | undefined,
  locale: string = 'id-ID'
): string {
  if (!time) return '-';
  const d = new Date(time);
  if (isNaN(d.getTime())) return '-';

  return d.toLocaleDateString(locale, {
    day: '2-digit',
    month: 'short',
    year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  });
}

/**
 * Format relative time (misal: "5 menit lalu", "2 jam lalu" / "5 min ago", "2h ago")
 */
export function formatRelativeTime(
  time: string | number | Date | null | undefined,
  lang: 'id' | 'en' = 'id'
): string {
  if (!time) return '-';
  const d = new Date(time);
  if (isNaN(d.getTime())) return '-';

  const diffMs = Date.now() - d.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) {
    return lang === 'en' ? 'just now' : 'baru saja';
  }
  if (diffMin < 60) {
    return lang === 'en' ? `${diffMin}m ago` : `${diffMin} menit lalu`;
  }
  if (diffHour < 24) {
    return lang === 'en' ? `${diffHour}h ago` : `${diffHour} jam lalu`;
  }
  if (diffDay < 30) {
    return lang === 'en' ? `${diffDay}d ago` : `${diffDay} hari lalu`;
  }
  return formatLocalDate(d, lang === 'en' ? 'en-US' : 'id-ID');
}

/**
 * Format rentang reset mingguan in-game (Senin 00:00 UTC) ke jam lokal.
 */
export function formatWeeklyResetLocal(weekStartUtcIso: string, lang: 'id' | 'en' = 'id'): string {
  const d = new Date(weekStartUtcIso);
  if (isNaN(d.getTime())) return '-';

  const tzAbbr = getLocalTimeZoneAbbr();
  const dayNames = lang === 'en' 
    ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    : ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

  const localDay = dayNames[d.getDay()];
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');

  return `${localDay} ${hh}:${mm} ${tzAbbr} (00:00 UTC)`;
}
