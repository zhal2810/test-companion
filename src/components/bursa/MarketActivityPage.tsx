import { Users } from 'lucide-react';
import MarketActivityPanel from './MarketActivityPanel';

export default function MarketActivityPage() {
  return (
    <div className="max-w-7xl mx-auto w-full space-y-3">
      <div className="bg-[#10121A]/80 backdrop-blur-md border border-slate-800/50 rounded-xl p-3 md:p-4 text-slate-100 shadow-xl">
        <div className="flex items-center gap-2 border-b border-slate-800/25 pb-2.5">
          <Users className="w-4 h-4 text-sky-400" />
          <div>
            <h3 className="text-sm font-bold tracking-tight text-white uppercase">Aktivitas Pasar</h3>
            <p className="text-[10px] text-slate-500">
              Top buyer &amp; top seller global dari agregat turnover bursa (semua item).
            </p>
          </div>
        </div>
        <div className="mt-3">
          <MarketActivityPanel />
        </div>
      </div>
    </div>
  );
}
