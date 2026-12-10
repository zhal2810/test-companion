// src/utils/countryFlag.ts
// Bendera negara dari countryId: {id, code} diambil sekali dari
// /api/tracker/countries (di-cache modul), lalu code -> emoji.

export interface CountryInfo {
  code: string;
  name: string;
}

let infoMap: Record<string, CountryInfo> | null = null;
let infoInflight: Promise<Record<string, CountryInfo>> | null = null;

// countryId -> { code, name } (sekali, cache modul).
export async function getCountryMap(): Promise<Record<string, CountryInfo>> {
  if (infoMap) return infoMap;
  if (!infoInflight) {
    infoInflight = (async () => {
      try {
        const r = await fetch('/api/tracker/countries');
        const j: any = await r.json().catch(() => null);
        const list = Array.isArray(j?.data?.countries) ? j.data.countries : [];
        const m: Record<string, CountryInfo> = {};
        for (const c of list) {
          if (c?.id) m[String(c.id)] = { code: String(c.code || ''), name: String(c.name || '') };
        }
        infoMap = m;
      } catch {
        infoMap = {};
      }
      return infoMap as Record<string, CountryInfo>;
    })();
  }
  return infoInflight;
}

export function flagEmoji(code: string | null | undefined): string {
  const clean = String(code || '').trim().toLowerCase();
  if (!clean || clean.length !== 2) return '';
  const iso = clean === 'uk' ? 'gb' : clean;
  try {
    return String.fromCodePoint(
      0x1f1e6 + iso.toUpperCase().charCodeAt(0) - 65,
      0x1f1e6 + iso.toUpperCase().charCodeAt(1) - 65,
    );
  } catch {
    return '';
  }
}

// Kode game (as/ex/UN/...) BUKAN ISO — jangan dipakai buat emoji.
// Peta NAMA (huruf kapital) -> ISO. '🏳️' = tidak ada bendera yang tepat.
const FLAG_BY_NAME: Record<string, string> = {
  AFGHANISTAN: 'AF', ALBANIA: 'AL', ALGERIA: 'DZ', ANDORRA: 'AD', ANGOLA: 'AO',
  ARGENTINA: 'AR', ARMENIA: 'AM', AUSTRALIA: 'AU', AUSTRIA: 'AT', AZERBAIJAN: 'AZ',
  BAHAMAS: 'BS', BAHRAIN: 'BH', BANGLADESH: 'BD', BELARUS: 'BY', BELGIUM: 'BE',
  BELIZE: 'BZ', BENIN: 'BJ', BHUTAN: 'BT', BOLIVIA: 'BO', BOSNIA: 'BA',
  BOTSWANA: 'BW', BRAZIL: 'BR', BRUNEI: 'BN', BULGARIA: 'BG', 'BURKINA FASO': 'BF',
  BURUNDI: 'BI', CAMBODIA: 'KH', CAMEROON: 'CM', CANADA: 'CA', 'CAPE VERDE': 'CV',
  'CENTRAL AFRICA': 'CF', CHAD: 'TD', CHILE: 'CL', CHINA: 'CN', COLOMBIA: 'CO',
  COMOROS: 'KM', CONGO: 'CG', 'COSTA RICA': 'CR', CROATIA: 'HR', CUBA: 'CU',
  CYPRUS: 'CY', CZECHIA: 'CZ', DENMARK: 'DK', DJIBOUTI: 'DJ', 'DOMINICAN REPUBLIC': 'DO',
  'DR CONGO': 'CD', 'EAST TIMOR': 'TL', ECUADOR: 'EC', EGYPT: 'EG', 'EL SALVADOR': 'SV',
  'EQUATORIAL GUINEA': 'GQ', ERITREA: 'ER', ESTONIA: 'EE', ESWATINI: 'SZ', ETHIOPIA: 'ET',
  FIJI: 'FJ', FINLAND: 'FI', FRANCE: 'FR', GABON: 'GA', GAMBIA: 'GM', GEORGIA: 'GE',
  GERMANY: 'DE', GHANA: 'GH', GREECE: 'GR', GREENLAND: 'GL', GUATEMALA: 'GT',
  GUINEA: 'GN', 'GUINEA-BISSAU': 'GW', GUYANA: 'GY', HAITI: 'HT', HONDURAS: 'HN',
  HUNGARY: 'HU', ICELAND: 'IS', INDIA: 'IN', INDONESIA: 'ID', IRAN: 'IR', IRAQ: 'IQ',
  IRELAND: 'IE', ISRAEL: 'IL', ITALY: 'IT', 'IVORY COAST': 'CI', JAMAICA: 'JM',
  JAPAN: 'JP', JORDAN: 'JO', KAZAKHSTAN: 'KZ', KENYA: 'KE', KOSOVO: '🇽🇰',
  KUWAIT: 'KW', KYRGYZSTAN: 'KG', LAOS: 'LA', LATVIA: 'LV', LEBANON: 'LB',
  LESOTHO: 'LS', LIBERIA: 'LR', LIBYA: 'LY', LIECHTENSTEIN: 'LI', LITHUANIA: 'LT',
  LUXEMBOURG: 'LU',MALDIVES:'MV', MADAGASCAR: 'MG', MALAWI: 'MW', MALAYSIA: 'MY', MALI: 'ML',
  MALTA: 'MT', MAURITANIA: 'MR', MAURITIUS: 'MU', MEXICO: 'MX', MOLDOVA: 'MD',
  MONGOLIA: 'MN', MONTENEGRO: 'ME', MOROCCO: 'MA', MOZAMBIQUE: 'MZ', MYANMAR: 'MM',
  NAMIBIA: 'NA', NEPAL: 'NP', NETHERLANDS: 'NL', 'NEW ZEALAND': 'NZ', NICARAGUA: 'NI',
  NIGER: 'NE', NIGERIA: 'NG', 'NORTH MACEDONIA': 'MK', NORWAY: 'NO', OMAN: 'OM',
  PAKISTAN: 'PK', PALESTINE: 'PS', PANAMA: 'PA', 'PAPUA NEW GUINEA': 'PG', PARAGUAY: 'PY',
  PERU: 'PE', PHILIPPINES: 'PH', POLAND: 'PL', PORTUGAL: 'PT', 'PUERTO RICO': 'PR',
  QATAR: 'QA', ROMANIA: 'RO', RUSSIA: 'RU', RWANDA: 'RW', 'SÃO TOMÉ AND PRÍNCIPE': 'ST',
  'SAUDI ARABIA': 'SA', SENEGAL: 'SN', SERBIA: 'RS', 'SIERRA LEONE': 'SL', SINGAPORE: 'SG',
  SLOVAKIA: 'SK', SLOVENIA: 'SI', 'SOLOMON ISLANDS': 'SB', SOMALIA: 'SO', 'SOUTH AFRICA': 'ZA',
  'SOUTH KOREA': 'KR', 'SOUTH SUDAN': 'SS', SPAIN: 'ES', 'SRI LANKA': 'LK', SUDAN: 'SD',
  SURINAME: 'SR', SWEDEN: 'SE', SWITZERLAND: 'CH', SYRIA: 'SY', TAIWAN: 'TW',
  TAJIKISTAN: 'TJ', TANZANIA: 'TZ', THAILAND: 'TH', TOGO: 'TG', 'TRINIDAD AND TOBAGO': 'TT',
  TUNISIA: 'TN', TURKIYE: 'TR', TURKMENISTAN: 'TM', UGANDA: 'UG', UKRAINE: 'UA',
  'UNITED ARAB EMIRATES': 'AE', 'UNITED KINGDOM': 'GB', 'UNITED KOREA': 'KP', 'UNITED STATES': 'US',
  URUGUAY: 'UY', UZBEKISTAN: 'UZ', VANUATU: 'VU', VATICAN: 'VA', VENEZUELA: 'VE',
  VIETNAM: 'VN', YEMEN: 'YE', ZAMBIA: 'ZM', ZIMBABWE: 'ZW',
};

// Kode ISO dari {code, name} negara game ('' bila tidak ada yang tepat).
export function isoForCountry(code: string | null | undefined, name: string | null | undefined): string {
  const n = String(name || '').trim().toUpperCase();
  if (n && FLAG_BY_NAME[n]) {
    const iso = FLAG_BY_NAME[n];
    if (iso === '🏳️') return '';
    return iso.toLowerCase();
  }
  if (n) {
    for (const [key, iso] of Object.entries(FLAG_BY_NAME)) {
      if (iso !== '🏳️' && (n.includes(key) || key.includes(n))) return iso.toLowerCase();
    }
  }
  return '';
}

// URL gambar bendera (flagcdn, 20px). Windows tidak render emoji bendera
// (tampil huruf "KE" dsb), jadi pakai <img> ini.
export function flagImgUrl(iso: string | null | undefined): string {
  const clean = String(iso || '').trim().toLowerCase();
  if (!clean || clean.length !== 2) return '';
  return `https://flagcdn.com/w20/${clean === 'uk' ? 'gb' : clean}.png`;
}
