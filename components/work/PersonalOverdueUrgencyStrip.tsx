'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowRight, X } from 'lucide-react';
import { formatOverdueDaysLabel } from '@/lib/work/overdue';

export function PersonalOverdueUrgencyStrip({
  overdueCount,
  maxOverdueDays,
  actionHref,
}: {
  overdueCount: number;
  maxOverdueDays: number;
  actionHref: string;
}) {
  const [dismissed, setDismissed] = useState(false);

  if (overdueCount <= 0 || dismissed) return null;

  const taskWord =
    overdueCount === 1
      ? '1 úkol po termínu neoznačený jako hotový'
      : overdueCount <= 4
      ? `${overdueCount} úkoly po termínu neoznačené jako hotové`
      : `${overdueCount} úkolů po termínu neoznačených jako hotové`;

  const isCritical = maxOverdueDays >= 3;

  return (
    <div
      role="alert"
      className={`mb-4 flex flex-col gap-2.5 rounded-2xl border px-4 py-3 shadow-sm sm:flex-row sm:items-center sm:justify-between ${
        isCritical
          ? 'border-rose-300 bg-gradient-to-r from-rose-50 via-red-50/90 to-amber-50/80 text-rose-950'
          : 'border-amber-300 bg-gradient-to-r from-amber-50 via-orange-50/80 to-yellow-50/80 text-amber-950'
      }`}
    >
      <div className="flex items-start gap-3">
        <span
          className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl text-white shadow-2xs ${
            isCritical ? 'bg-rose-600' : 'bg-amber-600'
          }`}
        >
          <AlertTriangle size={17} />
        </span>
        <div className="text-xs leading-relaxed">
          <div className="flex flex-wrap items-center gap-1.5 font-black">
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-white ${
                isCritical ? 'bg-rose-600' : 'bg-amber-600'
              }`}
            >
              Urgence
            </span>
            <span>Máte {taskWord}</span>
            <span className="text-[11px] font-bold opacity-80">
              (nejstarší {formatOverdueDaysLabel(maxOverdueDays)} po termínu)
            </span>
          </div>
          <p className="mt-0.5 text-[11.5px] font-medium opacity-85">
            Pokud už jsou hotové, označte je prosím jako dokončené – automaticky se podbarví zeleně i v Google tabulce Plán práce.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
        <Link
          href={actionHref}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black text-white shadow-2xs transition ${
            isCritical ? 'bg-rose-600 hover:bg-rose-700' : 'bg-amber-600 hover:bg-amber-700'
          }`}
        >
          <span>Označit hotové / Zobrazit</span>
          <ArrowRight size={14} />
        </Link>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          title="Skrýt upozornění pro toto sezení"
          className="rounded-lg p-1.5 opacity-60 hover:bg-black/5 hover:opacity-100 transition cursor-pointer"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}
