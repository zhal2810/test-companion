import React from 'react';
import { UserRound, Wrench } from 'lucide-react';
import type { EmployeeStatus, PlanEmployee } from '../../services/optimizer/laborOptimizer';

const STATUS_ORDER: EmployeeStatus[] = ['Bad', 'Mediocre', 'Good', 'Excellent'];

const STATUS_STYLE: Record<EmployeeStatus, string> = {
  Bad: 'bg-rose-500/10 text-rose-300 border-rose-500/20',
  Mediocre: 'bg-slate-500/10 text-slate-300 border-slate-500/20',
  Good: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20',
  Excellent: 'bg-yellow-400/15 text-yellow-300 border-yellow-500/25',
};

interface PlanEmployeesProps {
  employees: PlanEmployee[];
}

export default function PlanEmployees({ employees }: PlanEmployeesProps) {
  if (employees.length === 0) {
    return (
      <div className="bg-[#10121A] border border-slate-800/50 rounded-xl p-8 text-center text-xs text-slate-500">
        Roster karyawan belum terbaca. Pastikan token API milik akun ini.
      </div>
    );
  }

  const groups = STATUS_ORDER.map((status) => ({
    status,
    employees: employees
      .filter((e) => e.status === status)
      .sort((a, b) => b.netProfitPerDay - a.netProfitPerDay),
  })).filter((g) => g.employees.length > 0);

  return (
    <div className="bg-[#10121A] border border-slate-800/50 rounded-xl overflow-hidden">
      <div className="flex items-center justify-between p-3 border-b border-slate-800/25">
        <span className="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
          <UserRound className="w-4 h-4 text-sky-400" />
          Employees
        </span>
        <span className="text-[10px] text-slate-500 font-mono tabular-nums">{employees.length}</span>
      </div>

      <div className="max-h-[36rem] overflow-y-auto">
        {groups.map((group) => (
          <div key={group.status}>
            <div className={`flex items-center gap-2 border-y border-slate-800/25 px-4 py-1.5 text-[10px] font-bold uppercase tracking-wide ${STATUS_STYLE[group.status]}`}>
              {group.status}
              <span className="font-normal opacity-70 tabular-nums">{group.employees.length}</span>
            </div>
            <ul className="divide-y divide-slate-900/70 px-4">
              {group.employees.map((emp) => (
                <li key={emp.wareraId || emp.name} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="truncate text-[13px] font-medium text-slate-100">{emp.name}</span>
                      {emp.toolCode && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-400 shrink-0">
                          <Wrench className="w-3 h-3" />
                          {emp.toolCode}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-400">
                      <span className="text-slate-300 font-medium">{emp.company}</span>
                      {emp.companyDisabled ? (
                        <span className="text-slate-500">
                          · paused, potensi {emp.potentialProductionPerDay.toFixed(1)} pp/day
                        </span>
                      ) : (
                        <>
                          <span className="text-slate-600">·</span>
                          <span className="tabular-nums">{emp.productionPerDay.toFixed(1)} pp/day</span>
                        </>
                      )}
                      <span className="text-slate-600">·</span>
                      <span className="tabular-nums text-rose-400/80">−{emp.wagePerDay.toFixed(2)}/day</span>
                      {emp.trainingsLeft !== null && (
                        <span className="text-slate-500">
                          · {emp.trainingsLeft} training{emp.trainingsLeft === 1 ? '' : 's'} left
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="w-16 shrink-0 text-right">
                    <div className="text-[13px] font-semibold text-slate-200 tabular-nums">
                      {emp.baseProductionPerDay.toFixed(0)}
                    </div>
                    <div className="text-[10px] text-slate-500">base pp</div>
                  </div>

                  <div className="w-20 shrink-0 text-right">
                    <div className={`text-[13px] font-semibold tabular-nums ${emp.netProfitPerDay < 0 ? 'text-rose-400' : 'text-slate-200'}`}>
                      {emp.netProfitPerDay.toFixed(2)}
                    </div>
                    <div className="text-[10px] text-slate-500">net / day</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
