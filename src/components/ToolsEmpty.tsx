import React from 'react';
import { Wrench, Clock } from 'lucide-react';

export default function ToolsEmpty() {
  return (
    <div className="max-w-3xl mx-auto">
      <div className="bg-[#0C0D13] border border-dashed border-slate-800/50 rounded-2xl p-10 text-center">
        <div className="w-14 h-14 rounded-2xl bg-slate-900 border border-slate-800/50 flex items-center justify-center mx-auto mb-4">
          <Wrench className="w-7 h-7 text-slate-600" />
        </div>
        <h2 className="text-sm font-bold text-slate-200 uppercase tracking-wider">Halaman belum tersedia</h2>
        <p className="text-xs text-slate-500 mt-2 max-w-sm mx-auto leading-relaxed">
          Subtab ini belum punya konten. Pakai menu Tools yang tersedia.
        </p>
        <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] text-amber-400/90 bg-amber-500/5 border border-amber-500/20 rounded-lg px-3 py-1.5">
          <Clock className="w-3.5 h-3.5" />
          Menunggu data berikutnya
        </div>
      </div>
    </div>
  );
}
