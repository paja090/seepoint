'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Brain,
  CalendarClock,
  CheckCircle2,
  Inbox,
  Mail,
  RefreshCw,
  Send,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import type {
  SalesCoachFrequency,
  SalesCoachFreshnessInfo,
  SalesPlaybookMemory,
  SalespersonActionPlan,
  SalespersonCoachSettings,
} from '@/lib/sales/salesperson-coach';
import { primaryButton, secondaryButton } from './styles';

function formatTimeShort(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
}

export function SalespersonCoachModal({
  open,
  initialSalespersonCode,
  onClose,
  onNotice,
  onReload,
}: {
  open: boolean;
  initialSalespersonCode?: string | null;
  onClose: () => void;
  onNotice?: (message: string) => void;
  onReload?: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [syncingLiveOnly, setSyncingLiveOnly] = useState(false);
  const [refreshingAi, setRefreshingAi] = useState(false);
  const [sendingSingle, setSendingSingle] = useState(false);
  const [sendingBatch, setSendingBatch] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const [plans, setPlans] = useState<SalespersonActionPlan[]>([]);
  const [memory, setMemory] = useState<SalesPlaybookMemory | null>(null);
  const [freshness, setFreshness] = useState<SalesCoachFreshnessInfo | null>(null);
  const [activeCode, setActiveCode] = useState<string>(initialSalespersonCode || 'MM');

  // Schedule & email recipient states
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [frequency, setFrequency] = useState<SalesCoachFrequency>('MONDAYS_THURS');
  const [sendHourLocal, setSendHourLocal] = useState(8);
  const [recipientMap, setRecipientMap] = useState<Record<string, string>>({});

  function applyApiPayload(payload: {
    plans?: SalespersonActionPlan[];
    playbookMemory?: SalesPlaybookMemory;
    settings?: SalespersonCoachSettings;
    freshness?: SalesCoachFreshnessInfo;
  }) {
    if (Array.isArray(payload.plans)) {
      setPlans(payload.plans);
      const nextRecipients: Record<string, string> = {};
      for (const p of payload.plans) {
        nextRecipients[p.salespersonCode] =
          payload.settings?.recipientOverrides?.[p.salespersonCode] || p.recipientEmail || '';
      }
      setRecipientMap((prev) => ({ ...nextRecipients, ...prev }));
    }
    if (payload.playbookMemory) {
      setMemory(payload.playbookMemory);
    }
    if (payload.freshness) {
      setFreshness(payload.freshness);
      if (payload.freshness.syncedSheetNow) {
        onReload?.();
      }
    }
    if (payload.settings) {
      setAutoEnabled(payload.settings.enabled);
      setFrequency(payload.settings.frequency);
      setSendHourLocal(payload.settings.sendHourLocal);
    }
  }

  useEffect(() => {
    if (initialSalespersonCode) {
      setActiveCode(initialSalespersonCode);
    }
  }, [initialSalespersonCode]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    async function loadInitial() {
      setLoading(true);
      setError('');
      setFeedback('');
      try {
        const res = await fetch('/api/sales/coach?useAi=false&ensureFresh=true', {
          cache: 'no-store',
        });
        const json = await res.json();
        if (!res.ok || json.ok === false) {
          throw new Error(json.error || 'Nepodařilo se načíst akční plány obchodníků.');
        }
        if (cancelled) return;
        applyApiPayload(json);
        if (!initialSalespersonCode && Array.isArray(json.plans) && json.plans.length > 0) {
          setActiveCode(json.plans[0].salespersonCode);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Chyba při načítání akčních plánů.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadInitial();

    // Background live refresh every 2 minutes while modal stays open
    const intervalId = window.setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const res = await fetch('/api/sales/coach?useAi=false&ensureFresh=true', {
          cache: 'no-store',
        });
        const json = await res.json();
        if (!cancelled && res.ok && json.ok !== false) {
          applyApiPayload(json);
        }
      } catch {
        // silent background check
      }
    }, 120_000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [open, initialSalespersonCode]);

  if (!open) return null;

  const activePlan = plans.find((p) => p.salespersonCode === activeCode) || plans[0] || null;
  const activeEmail = activePlan ? recipientMap[activePlan.salespersonCode] ?? activePlan.recipientEmail ?? '' : '';

  async function handleForceLiveSync() {
    setSyncingLiveOnly(true);
    setError('');
    setFeedback('');
    try {
      const res = await fetch('/api/sales/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'refresh_ai',
          syncSheet: true,
          useAi: false,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'Živá synchronizace selhala.');
      }
      applyApiPayload(json);
      setFeedback('Data z Google Tabulky obchodníků, Plánu práce i schránky info@seepoint.cz jsou právě teď 100% aktuální.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Živá synchronizace selhala.');
    } finally {
      setSyncingLiveOnly(false);
    }
  }

  async function handleRefreshWithAi() {
    setRefreshingAi(true);
    setError('');
    setFeedback('');
    try {
      const res = await fetch('/api/sales/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'refresh_ai',
          syncSheet: true,
          useAi: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'AI generování strategie selhalo.');
      }
      applyApiPayload(json);
      setFeedback(json.message || 'AI strategie a tipy k zakázkám byly přegenerovány nad nejnovějšími daty.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI generování selhalo.');
    } finally {
      setRefreshingAi(false);
    }
  }

  async function handleSendSingle() {
    if (!activePlan) return;
    const targetEmail = activeEmail.trim();
    if (!targetEmail || !targetEmail.includes('@')) {
      setError('Zadejte platnou e-mailovou adresu příjemce.');
      return;
    }
    setSendingSingle(true);
    setError('');
    setFeedback('');
    try {
      const res = await fetch('/api/sales/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_email',
          salespersonCode: activePlan.salespersonCode,
          overrideEmail: targetEmail,
          useAi: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'Odeslání e-mailu selhalo.');
      }
      const msg = json.message || `Akční plán odeslán na ${targetEmail}.`;
      setFeedback(msg);
      onNotice?.(msg);
      onReload?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Odeslání e-mailu selhalo.');
    } finally {
      setSendingSingle(false);
    }
  }

  async function handleSendBatchToAll() {
    setSendingBatch(true);
    setError('');
    setFeedback('');
    try {
      // Save any edited recipient overrides first so batch send uses them
      await fetch('/api/sales/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_settings',
          settings: {
            enabled: autoEnabled,
            frequency,
            sendHourLocal,
            recipientOverrides: recipientMap,
          },
        }),
      }).catch(() => {});

      const res = await fetch('/api/sales/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_email',
          salespersonCode: null,
          useAi: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'Hromadné rozeslání plánů selhalo.');
      }
      const msg = json.message || 'Osobní akční plány byly rozeslány obchodníkům.';
      setFeedback(msg);
      onNotice?.(msg);
      onReload?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hromadné rozeslání selhalo.');
    } finally {
      setSendingBatch(false);
    }
  }

  async function handleSaveScheduleAndEmails() {
    setSavingSettings(true);
    setError('');
    setFeedback('');
    try {
      const res = await fetch('/api/sales/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_settings',
          settings: {
            enabled: autoEnabled,
            frequency,
            sendHourLocal,
            recipientOverrides: recipientMap,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'Uložení rozvrhu selhalo.');
      }
      const msg = json.message || 'Nastavení automatického rozesílání bylo uloženo.';
      setFeedback(msg);
      onNotice?.(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení rozvrhu selhalo.');
    } finally {
      setSavingSettings(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-5 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        {/* MODAL HEADER */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-500 text-slate-950 shadow-sm">
              <Brain className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base sm:text-lg font-black">
                  AI Strategie &amp; Osobní akční plány obchodníků
                </h3>
                <span className="rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-300">
                  Tabulka + Plán práce + Nabídky + info@seepoint.cz
                </span>
              </div>
              <p className="text-xs text-slate-300">
                Automaticky udržuje živá data ze všech listů tabulky i info@ (každých 15 min + živý sync při otevření a před každým e-mailem).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncingLiveOnly || refreshingAi || loading}
              onClick={handleForceLiveSync}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-extrabold text-white hover:bg-white/20 disabled:opacity-50"
              title="Okamžitě stáhnout nejnovější změny z Google Tabulky obchodníků, Plánu práce a schránky info@seepoint.cz"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-emerald-300 ${syncingLiveOnly ? 'animate-spin' : ''}`} />
              <span>{syncingLiveOnly ? 'Stahuji živá data…' : '↻ Živý sync teď'}</span>
            </button>
            <button
              type="button"
              disabled={refreshingAi || syncingLiveOnly || loading}
              onClick={handleRefreshWithAi}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-black text-slate-950 hover:bg-amber-400 disabled:opacity-50 shadow-sm"
            >
              <Sparkles className={`h-3.5 w-3.5 ${refreshingAi ? 'animate-spin' : ''}`} />
              <span>{refreshingAi ? 'Generuji AI strategii…' : '✨ Přegenerovat s AI (+ živý sync)'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-2 text-slate-300 hover:bg-white/10 hover:text-white"
              aria-label="Zavřít"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* LIVE FRESHNESS STATUS STRIP */}
        {freshness && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200/70 bg-emerald-50/75 px-5 py-2 text-[11px] font-bold text-emerald-950">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5 font-black text-emerald-800">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                Živá synchronizace aktivní
              </span>
              <span>
                Tabulka obchodníků: <strong>{formatTimeShort(freshness.salesSheetSyncAt)}</strong>
              </span>
              <span>
                Plán práce: <strong>{formatTimeShort(freshness.workPlanSyncAt)}</strong>
              </span>
              <span>
                info@seepoint.cz: <strong>{formatTimeShort(freshness.inboxLastCheckedAt || freshness.verifiedAt)}</strong>
              </span>
            </div>
            <span className="text-[10.5px] font-semibold text-emerald-800">
              Auto-kontrola každé 2 min + vždy těsně před odesláním e-mailu
            </span>
          </div>
        )}

        {/* SALESPERSON TABS */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-5 py-3">
          {plans.map((p) => {
            const isSelected = activePlan?.salespersonCode === p.salespersonCode;
            const openTotal = p.stats.openOrdersCount + p.stats.openLeadsCount;
            return (
              <button
                key={p.salespersonCode}
                type="button"
                onClick={() => {
                  setActiveCode(p.salespersonCode);
                  setFeedback('');
                  setError('');
                }}
                className={`inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-extrabold transition ${
                  isSelected
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'border border-slate-200 bg-white text-slate-700 hover:border-amber-300 hover:bg-amber-50/50'
                }`}
              >
                <span>{p.salespersonName}</span>
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-black ${
                    isSelected ? 'bg-amber-400 text-slate-950' : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {p.displayCode}
                </span>
                <span className="text-[10px] opacity-80">({openTotal})</span>
                {p.stats.inboxSignalsCount > 0 && (
                  <span
                    className="rounded-full bg-indigo-600 px-1.5 py-0.5 text-[9px] font-black text-white"
                    title="Nové e-maily z info@seepoint.cz"
                  >
                    📩 {p.stats.inboxSignalsCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* BODY */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
              {error}
            </div>
          )}
          {feedback && (
            <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-900">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>{feedback}</span>
            </div>
          )}

          {loading ? (
            <div className="flex flex-col items-center justify-center py-16 text-slate-500">
              <RefreshCw className="h-7 w-7 animate-spin text-amber-500" />
              <p className="mt-3 text-sm font-bold text-slate-700">
                Analyzuji zakázky, leady, CRM a příchozí poštu z info@seepoint.cz…
              </p>
            </div>
          ) : activePlan ? (
            <>
              {/* STRATEGY BANNER FOR SELECTED SALESPERSON */}
              <section className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50/90 via-white to-orange-50/40 p-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Target className="h-4 w-4 text-amber-600" />
                    <span className="text-[11px] font-black uppercase tracking-wider text-amber-900">
                      Osobní strategie pro {activePlan.salespersonName} ({activePlan.displayCode})
                    </span>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-black ${
                      activePlan.usedAi
                        ? 'bg-indigo-100 text-indigo-900'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {activePlan.usedAi ? '✨ Syntetizováno pomocí Gemini AI' : '⚡ Chytrý systémový playbook'}
                  </span>
                </div>

                <h4 className="mt-2 text-base font-black text-slate-950">
                  {activePlan.strategyHeadline}
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-slate-700">
                  {activePlan.strategySummary}
                </p>

                {/* KPI PILLS */}
                <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-extrabold">
                  <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-slate-800">
                    Rozpracované zakázky: <strong>{activePlan.stats.openOrdersCount}</strong>
                  </span>
                  <span className="rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-violet-900">
                    Leady: <strong>{activePlan.stats.openLeadsCount}</strong>
                  </span>
                  <span className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-900">
                    Urgentní tahy: <strong>{activePlan.stats.urgentCount}</strong>
                  </span>
                  <span className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-sky-900">
                    Čeká výroba / tisk: <strong>{activePlan.stats.waitingForProductionCount}</strong>
                  </span>
                  <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-900">
                    FTD / Fakturace: <strong>{activePlan.stats.waitingForInvoiceCount}</strong>
                  </span>
                </div>

                {/* TOP PRIORITIES */}
                {activePlan.topPriorities.length > 0 && (
                  <div className="mt-3 rounded-xl border border-amber-200/80 bg-white p-3">
                    <p className="text-[11px] font-black uppercase tracking-wider text-amber-900">
                      🎯 Top priority – na co se zaměřit jako první
                    </p>
                    <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-xs font-semibold text-slate-800">
                      {activePlan.topPriorities.map((prio, idx) => (
                        <li key={idx}>{prio}</li>
                      ))}
                    </ol>
                  </div>
                )}
              </section>

              {/* AI INBOX SIGNALS (info@seepoint.cz) */}
              {activePlan.inboxSignals.length > 0 && (
                <section className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4">
                  <div className="flex items-center gap-2">
                    <Inbox className="h-4 w-4 text-indigo-700" />
                    <h4 className="text-xs font-black uppercase tracking-wider text-indigo-950">
                      📩 Signály z AI Inboxu (info@seepoint.cz) spárované s klienty obchodníka (
                      {activePlan.inboxSignals.length})
                    </h4>
                  </div>
                  <div className="mt-2.5 grid gap-2.5 md:grid-cols-2">
                    {activePlan.inboxSignals.map((sig) => (
                      <div
                        key={sig.id}
                        className="rounded-xl border border-indigo-200/90 bg-white p-3 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="rounded-md bg-indigo-100 px-2 py-0.5 text-[10px] font-black text-indigo-900">
                            {sig.classificationLabel} · {sig.receivedDateStr}
                          </span>
                          {!sig.hasOpenSheetOrder && (
                            <span className="rounded-md bg-rose-100 px-2 py-0.5 text-[10px] font-black text-rose-800">
                              Chybí v tabulce ZAKÁZKY!
                            </span>
                          )}
                        </div>
                        <p className="mt-1.5 text-xs font-black text-slate-950">
                          {sig.matchedClientName || sig.fromName || sig.fromEmail} — {sig.subject}
                        </p>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                          {sig.summary}
                        </p>
                        <p className="mt-1.5 text-[11px] font-extrabold text-indigo-800">
                          → {sig.recommendedAction}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* STEP-BY-STEP DEAL ACTION ITEMS */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">
                    📋 Krok za krokem po zakázkách – co chybí a co zajistit ({activePlan.deals.length})
                  </h4>
                </div>

                {activePlan.deals.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs font-semibold text-slate-500">
                    Tento obchodník nemá v tabulce žádné neuzavřené zakázky ani leady.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {activePlan.deals.map((deal) => (
                      <div
                        key={deal.orderId}
                        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs hover:border-amber-300 transition"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {deal.isLead && (
                                <span className="rounded-md bg-violet-600 px-1.5 py-0.5 text-[9px] font-black uppercase text-white">
                                  Lead
                                </span>
                              )}
                              <Link
                                href={deal.href}
                                className="text-sm font-black text-slate-950 hover:text-amber-700 hover:underline"
                              >
                                {deal.clientName}
                              </Link>
                              <span className="rounded-md bg-slate-900 px-2 py-0.5 text-[10px] font-black text-white">
                                {deal.carrierLabel}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] font-semibold text-slate-600">
                              Fáze: <strong className="text-slate-900">{deal.currentStageLabel}</strong> ({deal.progressPct} %) · Období:{' '}
                              {deal.periodLabel}
                              {deal.dateRangeLabel ? ` (${deal.dateRangeLabel})` : ''}
                              {deal.nextActionDateStr ? ` · ⏰ Termín kroku: ${deal.nextActionDateStr}` : ''}
                            </p>
                          </div>

                          <span
                            className={`rounded-full px-2.5 py-1 text-[10px] font-black ${
                              deal.priorityBucket === 'URGENT_FOLLOWUP'
                                ? 'bg-rose-100 text-rose-900'
                                : deal.priorityBucket === 'CLOSE_OR_INVOICE'
                                ? 'bg-emerald-100 text-emerald-900'
                                : deal.priorityBucket === 'PRODUCTION_BLOCKER'
                                ? 'bg-amber-100 text-amber-950'
                                : 'bg-violet-100 text-violet-900'
                            }`}
                          >
                            {deal.priorityBadgeLabel}
                          </span>
                        </div>

                        {/* WHAT IS MISSING */}
                        {deal.missingItems.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-black uppercase tracking-wider text-rose-800">
                              Chybí zajistit:
                            </span>
                            {deal.missingItems.map((m, idx) => (
                              <span
                                key={idx}
                                className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-extrabold text-rose-800"
                              >
                                ✕ {m}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* CONCRETE NEXT STEPS */}
                        <div className="mt-2.5 rounded-xl bg-slate-50 p-3">
                          <p className="text-[10px] font-black uppercase tracking-wider text-slate-600">
                            Doporučený postup aby zakázka klapla:
                          </p>
                          <ol className="mt-1 list-decimal space-y-1 pl-4 text-xs font-semibold text-slate-800">
                            {deal.recommendedSteps.map((st, idx) => (
                              <li key={idx}>{st}</li>
                            ))}
                          </ol>
                        </div>

                        {deal.aiTacticalTip && (
                          <p className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-bold text-emerald-950">
                            💡 <strong>AI taktický tip:</strong> {deal.aiTacticalTip}
                          </p>
                        )}

                        {(deal.systemContextNote || deal.sheetNotes) && (
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                            <span>
                              {deal.systemContextNote ? `📊 Data v SeePoint OS: ${deal.systemContextNote}` : ''}
                              {deal.systemContextNote && deal.sheetNotes ? ' · ' : ''}
                              {deal.sheetNotes ? `💬 Poznámka z tabulky: ${deal.sheetNotes}` : ''}
                            </span>
                            <Link
                              href={deal.clientHref}
                              className="font-extrabold text-amber-800 hover:underline shrink-0"
                            >
                              Karta klienta →
                            </Link>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* SEASONAL CRM RADAR */}
              {activePlan.seasonalOpportunities.length > 0 && (
                <section className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="h-4 w-4 text-emerald-700" />
                    <h4 className="text-xs font-black uppercase tracking-wider text-emerald-950">
                      📅 Sezónní příležitosti z listu CRM k oslovení právě teď ({activePlan.seasonalOpportunities.length})
                    </h4>
                  </div>
                  <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                    {activePlan.seasonalOpportunities.map((opp) => (
                      <div
                        key={opp.clientId}
                        className="rounded-xl border border-emerald-200/80 bg-white p-3 text-xs"
                      >
                        <Link
                          href={opp.href}
                          className="font-black text-slate-950 hover:text-emerald-800 hover:underline"
                        >
                          {opp.clientName}
                        </Link>
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          {[
                            opp.outreachTiming ? `Oslovení: ${opp.outreachTiming}` : null,
                            opp.lastBudgetLabel ? `Posl. budget: ${opp.lastBudgetLabel}` : null,
                            opp.pricingAgreement ? opp.pricingAgreement : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        <p className="mt-1 text-[11px] font-bold text-emerald-800">
                          → {opp.recommendedAction}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* SELF-LEARNING SYSTEM PLAYBOOK MEMORY */}
              {memory && memory.learnedPatterns.length > 0 && (
                <section className="rounded-2xl border border-slate-200 bg-slate-900 p-4 text-white">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-amber-400" />
                      <h4 className="text-xs font-black uppercase tracking-wider text-amber-300">
                        🧠 Samoučící paměť SeePoint OS (naučeno z {memory.runsCount}. běhu nad reálnými daty)
                      </h4>
                    </div>
                  </div>
                  <p className="mt-2 text-xs font-bold text-emerald-300">
                    Osobní poznatek pro {activePlan.salespersonName}: {activePlan.learnedTipForSalesperson}
                  </p>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] text-slate-300">
                    {memory.learnedPatterns.map((pat, idx) => (
                      <li key={idx}>{pat}</li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          ) : null}
        </div>

        {/* FOOTER: INDIVIDUAL / BATCH EMAIL SEND + AUTOMATED SCHEDULE */}
        <div className="border-t border-slate-200 bg-slate-50 px-5 py-4 space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex-1 min-w-[240px]">
              <label className="block text-[11px] font-black uppercase tracking-wider text-slate-700">
                E-mail pro {activePlan?.salespersonName || 'vybraného obchodníka'} ({activePlan?.displayCode})
              </label>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <input
                  type="email"
                  value={activeEmail}
                  onChange={(e) => {
                    if (!activePlan) return;
                    const val = e.target.value;
                    setRecipientMap((prev) => ({
                      ...prev,
                      [activePlan.salespersonCode]: val,
                    }));
                  }}
                  placeholder="jmeno@seepoint.cz"
                  className="w-full max-w-xs rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  disabled={sendingSingle || !activePlan}
                  onClick={handleSendSingle}
                  className={primaryButton}
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>
                    {sendingSingle
                      ? 'Odesílám…'
                      : `Odeslat plán pouze: ${activePlan?.salespersonName || 'obchodníkovi'}`}
                  </span>
                </button>
              </div>
            </div>

            <button
              type="button"
              disabled={sendingBatch || loading}
              onClick={handleSendBatchToAll}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 bg-indigo-600 px-3.5 py-2 text-xs font-black text-white hover:bg-indigo-700 disabled:opacity-50 shadow-xs"
              title="Každému aktivnímu obchodníkovi odešle na jeho e-mail pouze jeho vlastní akční plán"
            >
              <Mail className="h-3.5 w-3.5" />
              <span>
                {sendingBatch ? 'Rozesílám všem…' : '📨 Rozeslat každému obchodníkovi jeho plán'}
              </span>
            </button>
          </div>

          {/* AUTOMATED CRON SCHEDULE ROW */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 cursor-pointer font-extrabold text-slate-800">
                <input
                  type="checkbox"
                  checked={autoEnabled}
                  onChange={(e) => setAutoEnabled(e.target.checked)}
                  className="h-4 w-4 rounded text-emerald-600"
                />
                <span>Pravidelné automatické rozesílání e-mailem</span>
              </label>

              <select
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as SalesCoachFrequency)}
                className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900"
              >
                <option value="MONDAYS_THURS">Pondělí a čtvrtek</option>
                <option value="MONDAYS">Každé pondělí</option>
                <option value="WEEKDAYS">Každý pracovní den (Po–Pá)</option>
              </select>

              <select
                value={sendHourLocal}
                onChange={(e) => setSendHourLocal(Number(e.target.value))}
                className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900"
              >
                {Array.from({ length: 15 }, (_, idx) => idx + 6).map((h) => (
                  <option key={h} value={h}>
                    v {String(h).padStart(2, '0')}:00
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={savingSettings}
                onClick={handleSaveScheduleAndEmails}
                className={secondaryButton}
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                <span>{savingSettings ? 'Ukládám…' : 'Uložit rozvrh a e-maily'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
