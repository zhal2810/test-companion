// src/components/CountryFlag.tsx
import React, { useState, useEffect } from 'react';

export function getCountryFlag(countryId: string | null | undefined): string {
  if (!countryId) return '';
  const cleanId = countryId.trim().toUpperCase();
  const knownFlags: Record<string, string> = {
    'INDONESIA': '🇮🇩',
    'ID': '🇮🇩',
    'VIETNAM': '🇻🇳',
    'VN': '🇻🇳',
    'LAOS': '🇱🇦',
    'LA': '🇱🇦',
    'RUSSIA': '🇷🇺',
    'RU': '🇷🇺',
    'GUATEMALA': '🇬🇹',
    'GT': '🇬🇹',
    'AUSTRALIA': '🇦🇺',
    'AU': '🇦🇺',
    'TASMANIA': '🇦🇺',
    'USA': '🇺🇸',
    'US': '🇺🇸',
    'MALAYSIA': '🇲🇾',
    'MY': '🇲🇾',
    'PHILIPPINES': '🇵🇭',
    'PH': '🇵🇭',
    'SINGAPORE': '🇸🇬',
    'SG': '🇸🇬',
    'THAILAND': '🇹🇭',
    'TH': '🇹🇭',
    'CAMBODIA': '🇰🇭',
    'KH': '🇰🇭',
    'MYANMAR': '🇲🇲',
    'MM': '🇲🇲',
    'CHINA': '🇨🇳',
    'CN': '🇨🇳',
    'FRANCE': '🇫🇷',
    'FR': '🇫🇷',
    'GERMANY': '🇩🇪',
    'DE': '🇩🇪',
    'UNITED KINGDOM': '🇬🇧',
    'GB': '🇬🇧',
    'UK': '🇬🇧',
  };
  
  if (knownFlags[cleanId]) return knownFlags[cleanId];
  
  if (cleanId.length === 2) {
    const codePoints = cleanId
      .split('')
      .map(char => 127397 + char.charCodeAt(0));
    try {
      return String.fromCodePoint(...codePoints);
    } catch {
      return '🏳️';
    }
  }

  for (const [key, value] of Object.entries(knownFlags)) {
    if (cleanId.includes(key)) return value;
  }

  return '🏳️';
}

export function getCountryFlagUrl(countryIdOrCodeOrName: string | null | undefined): string {
  if (!countryIdOrCodeOrName) return '';
  const clean = countryIdOrCodeOrName.trim().toLowerCase();
  
  const mapping: Record<string, string> = {
    'indonesia': 'id',
    'id': 'id',
    'vietnam': 'vn',
    'vn': 'vn',
    'laos': 'la',
    'la': 'la',
    'russia': 'ru',
    'ru': 'ru',
    'guatemala': 'gt',
    'gt': 'gt',
    'australia': 'au',
    'au': 'au',
    'tasmania': 'au',
    'usa': 'us',
    'us': 'us',
    'malaysia': 'my',
    'my': 'my',
    'philippines': 'ph',
    'ph': 'ph',
    'singapore': 'sg',
    'sg': 'sg',
    'thailand': 'th',
    'th': 'th',
    'cambodia': 'kh',
    'kh': 'kh',
    'myanmar': 'mm',
    'mm': 'mm',
    'china': 'cn',
    'cn': 'cn',
    'france': 'fr',
    'fr': 'fr',
    'germany': 'de',
    'de': 'de',
    'united kingdom': 'gb',
    'gb': 'gb',
    'uk': 'gb',
  };

  const code = mapping[clean] || (clean.length === 2 ? clean : '');
  if (!code) return '';
  return `https://flagcdn.com/24x18/${code}.png`;
}

interface CountryFlagProps {
  countryIdOrCode: string | null | undefined;
  className?: string;
}

export function CountryFlag({
  countryIdOrCode,
  className = "w-4.5 h-3.5 object-cover rounded shadow-sm border border-slate-800/50 inline-block align-middle mr-1",
}: CountryFlagProps) {
  const url = getCountryFlagUrl(countryIdOrCode);
  const fallbackEmoji = getCountryFlag(countryIdOrCode);
  const [error, setError] = useState(!url);

  useEffect(() => {
    setError(!url);
  }, [countryIdOrCode, url]);

  if (error || !url) {
    return <span className="inline-block align-middle leading-none mr-1">{fallbackEmoji || '🏳️'}</span>;
  }

  return (
    <img
      src={url}
      alt={countryIdOrCode || 'flag'}
      loading="lazy"
      decoding="async"
      className={className}
      onError={() => setError(true)}
      referrerPolicy="no-referrer"
    />
  );
}
