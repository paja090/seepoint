'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Eye, EyeOff } from 'lucide-react';

interface CollapsibleOfferPreviewProps {
  title?: string;
  subtitle?: string;
  publicHref?: string | null;
  defaultOpen?: boolean;
  children: ReactNode;
}

export function CollapsibleOfferPreview({
  title = 'Náhled klientské nabídky',
  subtitle = 'Ve výchozím stavu sbaleno, aby nepřekáželo při správě nabídky.',
  publicHref,
  defaultOpen = false,
  children,
}: CollapsibleOfferPreviewProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-start gap-3 min-w-0">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700 border border-sky-200">
            {open ? <Eye size={18} /> : <EyeOff size={18} />}
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900">{title}</h2>
            <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {publicHref && (
            <a
              href={publicHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-950 transition"
            >
              <ExternalLink size={14} />
              <span>Otevřít hotovou nabídku</span>
            </a>
          )}

          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition cursor-pointer ${
              open
                ? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                : 'bg-sky-600 text-white hover:bg-sky-700 shadow-xs'
            }`}
          >
            {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            <span>{open ? 'Skrýt náhled' : 'Zobrazit náhled'}</span>
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-slate-200 bg-slate-50/50 p-4 sm:p-6 min-w-0 w-full">
          {children}
        </div>
      )}
    </section>
  );
}
