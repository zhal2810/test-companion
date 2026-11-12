import React, { useState } from 'react';

export default function Avatar({ url, name }: { url?: string; name: string }) {
  const [err, setErr] = useState(false);

  if (url && !err) {
    return (
      <img
        src={url}
        alt={name}
        loading="lazy"
        decoding="async"
        onError={() => setErr(true)}
        className="w-5 h-5 rounded-full object-cover shrink-0 bg-slate-800"
      />
    );
  }

  return (
    <span className="w-5 h-5 rounded-full bg-slate-700 text-slate-300 flex items-center justify-center text-[9px] font-bold shrink-0">
      {(name || '?').slice(0, 1).toUpperCase()}
    </span>
  );
}
