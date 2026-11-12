import React, { useState } from 'react';
import { isoForCountry } from '../../utils/countryFlag';

interface CountryFlagProps {
  code: string | null | undefined;
  name?: string;
  className?: string;
}

export default function CountryFlag({ code, name, className = 'w-4.5 h-3.5' }: CountryFlagProps) {
  const clean = String(code || '').trim().toLowerCase();
  // API resmi sering kirim `code: null` (mis. Iceland). Turunkan ISO dari nama.
  const fallback = clean.length === 2 ? clean : isoForCountry(code, name);
  const iso = fallback === 'uk' ? 'gb' : fallback;
  const [error, setError] = useState(false);

  if (!iso || iso.length !== 2 || error) {
    const emoji = iso.length === 2
      ? String.fromCodePoint(
          0x1f1e6 + iso.toUpperCase().charCodeAt(0) - 65,
          0x1f1e6 + iso.toUpperCase().charCodeAt(1) - 65
        )
      : '🏳';
    return <span className="text-[11px] leading-none" title={name || ''}>{emoji}</span>;
  }

  return (
    <img
      src={`https://flagcdn.com/w40/${iso}.png`}
      alt={name || iso}
      title={name || ''}
      loading="lazy"
      decoding="async"
      onError={() => setError(true)}
      className={`${className} object-cover rounded shadow-sm border border-slate-800/50 inline-block align-middle shrink-0`}
    />
  );
}
