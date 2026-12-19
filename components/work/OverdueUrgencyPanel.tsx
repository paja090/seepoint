'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BellRing, CheckCircle2, Mail, Send, UserX } from 'lucide-react';
import type { WorkOrderData } from '../WorkPlanListView';
import { formatOverdueDaysLabel, getWorkOrderOverdueInfo } from '@/lib/work/overdue';

type UrgencyApiWorker = {
  recipientName: string;
  recipientEmail: string;
  taskCount: number;
  criticalCount: number;
  maxOverdueDays: number;
  lastUrgencySentAt: string | null;
};

export function OverdueUrgencyPanel({
  orders,
  canManage,
  selectedWorkerFilter,
  onSelectWorkerFilter,
  onActivateOverdueFilter,
}: {
  orders: WorkOrderData[];
  canManage: boolean;
  selectedWorkerFilter: string | null;
  onSelectWorkerFilter: (workerName: string | null) => void;
  onActivateOverdueFilter: () => void;
}) {
  const [apiWorkers, setApiWorkers] = useState<UrgencyApiWorker[]>([]);
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const now = useMemo(() => new Date(), []);

  const overdueBreakdown = useMemo(() => {
    const byWorker = new Map<
      string,
      { label: string; count: number; maxDays: number; criticalCount: number }
    >();
    let unassignedCount = 0;
    let totalOverdue = 0;
    let maxGlobalDays = 0;

    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const threeDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 3);
    const floorDate =
      now.getDate() <= 3 && threeDaysAgo.getTime() < monthStart.getTime()
        ? threeDaysAgo
        : monthStart;

    for (const order of orders) {
      if (order.status === 'DONE' || order.status === 'CANCELLED') continue;
      const schedDate = new Date(order.scheduledAt);
      if (Number.isNaN(schedDate.getTime()) || schedDate.getTime() < floorDate.getTime()) {
        continue;
      }
      const info = getWorkOrderOverdueInfo(order, now);
      if (!info.isOverdue) continue;
      totalOverdue++;
      if (info.overdueDays > maxGlobalDays) maxGlobalDays = info.overdueDays;

      const names = (order.assignments || [])
        .map((a) => a.workerName.trim())
        .filter(Boolean);
      if (names.length === 0) {
        unassignedCount++;
        continue;
      }
      for (const name of names) {
        const key = name.toLowerCase();
        const prev = byWorker.get(key) || {
          label: name,
          count: 0,
          maxDays: 0,
          criticalCount: 0,
        };
        prev.count++;
        prev.maxDays = Math.max(prev.maxDays, info.overdueDays);
        if (info.overdueDays >= 3) prev.criticalCount++;
        byWorker.set(key, prev);
      }
    }

    const workers = [...byWorker.values()].sort(
      (a, b) => b.count - a.count || b.maxDays - a.maxDays || a.label.localeCompare(b.label, 'cs')
    );

    return { totalOverdue, maxGlobalDays, workers, unassignedCount };
  }, [orders, now]);

  useEffect(() => {
    if (!canManage || overdueBreakdown.totalOverdue === 0) return;
    let cancelled = false;
    fetch('/api/work/overdue-urgency')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.ok && Array.isArray(data.workers)) {
          setApiWorkers(data.workers);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canManage, overdueBreakdown.totalOverdue]);

  if (overdueBreakdown.totalOverdue === 0) return null;

  const findDeliverableRecipient = (workerLabel: string): UrgencyApiWorker | undefined => {
    const norm = workerLabel
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    const firstTok = norm.split(/\s+/)[0];
    return (
      apiWorkers.find((w) => {
        const wNorm = w.recipientName
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim();
        return wNorm === norm || wNorm.split(/\s+/)[0] === firstTok;
      }) ||
      (norm === 'vladka'
        ? apiWorkers.find((w) => w.recipientName.toLowerCase().includes('vladim'))
        : norm === 'mirek' || norm === 'mm'
        ? apiWorkers.find((w) => w.recipientName.toLowerCase().includes('miroslav'))
        : norm === 'sonik'
        ? apiWorkers.find((w) => w.recipientName.toLowerCase().includes('slapnicka') || w.recipientName.toLowerCase().includes('šlapnička'))
        : undefined)
    );
  };

  async function handleSendUrgency(mode: 'all' | 'worker', recipientEmail?: string, recipientLabel?: string) {
    const key = mode === 'all' ? 'ALL' : recipientEmail || '';
    setSendingKey(key);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch('/api/work/overdue-urgency', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, recipientEmail }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Urgenci se nepodařilo odeslat.');
      }
      const sentCount = data.summary?.sentCount ?? 0;
      if (mode === 'worker') {
        setNotice(
          sentCount > 0
            ? `✓ Urgence odeslána na e-mail (${recipientLabel || recipientEmail}) – pracovník může úkoly jedním kliknutím označit jako HOTOVÉ (zazelenají se i v Google tabulce).`
            : `Upozornění pro ${recipientLabel || recipientEmail}: e-mail nebyl odeslán (zkontrolujte konfiguraci SMTP/Gmail).`
        );
      } else {
        setNotice(
          `✓ Urgence neoznačených úkolů odeslána ${sentCount} pracovníkům (${data.summary?.totalOverdueOrders ?? overdueBreakdown.totalOverdue} úkolů po termínu). Kliknutím na „Hotovo“ v e-mailu se úkoly uzavřou a zazelenají v Google tabulce.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Odeslání urgence selhalo.');
    } finally {
      setSendingKey(null);
    }
  }

  const latestUrgencyIso = apiWorkers
    .map((w) => w.lastUrgencySentAt)
    .filter((v): v is string => Boolean(v))
    .sort()
    .pop();

  const formattedLatestUrgency = latestUrgencyIso
    ? new Date(latestUrgencyIso).toLocaleString('cs-CZ', {
        day: 'numeric',
        month: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Prague',
      })
    : null;

  return (
    <section className="rounded-3xl border border-rose-300/90 bg-gradient-to-r from-rose-50 via-amber-50/60 to-rose-50/70 p-4 sm:p-5 shadow-sm">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-rose-600 text-white shadow-sm">
            <BellRing size={19} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-black text-rose-950">
                🚨 Urgence neoznačených úkolů po termínu ({overdueBreakdown.totalOverdue})
              </h2>
              <span className="rounded-full bg-rose-600 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
                Nejstarší {formatOverdueDaysLabel(overdueBreakdown.maxGlobalDays)}
              </span>
              {formattedLatestUrgency && (
                <span suppressHydrationWarning className="text-[11px] font-bold text-rose-800/80">
                  · Naposledy urgováno: {formattedLatestUrgency}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs font-medium text-rose-900/85">
              Tyto úkoly nejsou v systému ani v Google tabulce Plán práce označené zeleně jako hotové. Klikněte na jméno pro vyfiltrování nebo pošlete e-mailovou urgenci s tlačítkem <strong>„✅ Hotovo (zazelenat)“</strong> (automatická ranní urgence chodí v 8:00 Po–Pá).
            </p>
          </div>
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={sendingKey !== null}
              onClick={() => handleSendUrgency('all')}
              className="inline-flex items-center gap-2 rounded-2xl bg-rose-600 px-4 py-2.5 text-xs font-black text-white shadow-sm hover:bg-rose-700 transition disabled:opacity-60 cursor-pointer"
            >
              <Send size={14} />
              <span>
                {sendingKey === 'ALL'
                  ? 'Odesílám urgence...'
                  : `Urgovat všechny e-mailem (${apiWorkers.length || overdueBreakdown.workers.length})`}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Per-worker pills with quick filter + individual 1-click nudge */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        {overdueBreakdown.workers.map((w) => {
          const isSelected =
            selectedWorkerFilter !== null &&
            selectedWorkerFilter.toLowerCase() === w.label.toLowerCase();
          const deliverable = findDeliverableRecipient(w.label);
          const isSendingThis =
            Boolean(deliverable) && sendingKey === deliverable?.recipientEmail;

          return (
            <div
              key={w.label}
              className={`inline-flex items-center rounded-xl border text-xs font-bold shadow-2xs transition ${
                isSelected
                  ? 'border-rose-600 bg-rose-600 text-white'
                  : w.criticalCount > 0
                  ? 'border-rose-200 bg-white text-slate-900 hover:border-rose-400'
                  : 'border-amber-200 bg-white text-slate-800 hover:border-amber-400'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  onActivateOverdueFilter();
                  onSelectWorkerFilter(isSelected ? null : w.label);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 cursor-pointer"
                title={`Zobrazit ${w.count} neoznačených úkolů po termínu pro: ${w.label}`}
              >
                <span>{w.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10.5px] font-black ${
                    isSelected
                      ? 'bg-white/20 text-white'
                      : w.criticalCount > 0
                      ? 'bg-rose-100 text-rose-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {w.count}
                </span>
              </button>
              {canManage && deliverable && (
                <button
                  type="button"
                  disabled={sendingKey !== null}
                  onClick={() =>
                    handleSendUrgency('worker', deliverable.recipientEmail, deliverable.recipientName)
                  }
                  title={`Poslat urgenci e-mailem přímo pracovníkovi ${deliverable.recipientName} (${deliverable.recipientEmail})`}
                  className={`border-l px-2 py-1.5 transition cursor-pointer disabled:opacity-50 ${
                    isSelected
                      ? 'border-rose-400/50 text-white hover:bg-rose-700 rounded-r-xl'
                      : 'border-slate-200 text-rose-700 hover:bg-rose-50 rounded-r-xl'
                  }`}
                >
                  {isSendingThis ? '...' : <Mail size={13} />}
                </button>
              )}
            </div>
          );
        })}

        {overdueBreakdown.unassignedCount > 0 && (
          <button
            type="button"
            onClick={() => {
              onActivateOverdueFilter();
              onSelectWorkerFilter(
                selectedWorkerFilter === '__UNASSIGNED__' ? null : '__UNASSIGNED__'
              );
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold shadow-2xs transition cursor-pointer ${
              selectedWorkerFilter === '__UNASSIGNED__'
                ? 'border-slate-800 bg-slate-800 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
            }`}
          >
            <UserX size={13} />
            <span>Nepřiřazeno</span>
            <span className="rounded-full bg-slate-200 px-1.5 text-[10.5px] font-black text-slate-800">
              {overdueBreakdown.unassignedCount}
            </span>
          </button>
        )}

        {selectedWorkerFilter && (
          <button
            type="button"
            onClick={() => onSelectWorkerFilter(null)}
            className="text-[11px] font-extrabold text-rose-800 underline hover:text-rose-950 ml-1 cursor-pointer"
          >
            Zrušit filtr osoby
          </button>
        )}
      </div>

      {notice && (
        <div className="mt-3 flex items-center gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-900">
          <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="mt-3 flex items-center gap-2 rounded-2xl border border-rose-300 bg-white px-3.5 py-2.5 text-xs font-bold text-rose-800">
          <AlertTriangle size={16} className="text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </section>
  );
}
