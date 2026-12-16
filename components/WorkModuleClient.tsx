'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Plus,
  Calendar,
  List,
  Route,
  Clock,
  CalendarRange,
  AlertCircle,
  FileCheck,
  X,
  CheckCircle2,
  Briefcase,
  History,
  Car,
  ArrowRight,
  RefreshCw,
  Mail,
} from 'lucide-react';
import { WorkDayView } from './WorkDayView';
import { WorkWeekView } from './WorkWeekView';
import { WorkPlanListView, type WorkOrderData } from './WorkPlanListView';
import { WorkInvoicingView } from './WorkInvoicingView';
import { RescheduleOrderModal } from './RescheduleOrderModal';
import { WorkOrderForm } from './WorkOrderForm';
import { OverdueUrgencyPanel } from './work/OverdueUrgencyPanel';
import type { WorkOrderStatus, WorkPriority, WorkType } from '@prisma/client';
import type { WorkCategory } from '@/lib/work-categories';
import type { TodayCrewRouteSummary } from '@/lib/field-planning/order-route-mapper';
import { isOrderDoneWithoutFtdFlag, isOrderReadyForInvoicing } from '@/lib/work';
import { isWorkOrderOverdue } from '@/lib/work/overdue';

type Option = { id: string; label: string };
type CarrierOption = Option & { code: string };
type EmployeeOption = { id: string; name: string };
type WorkQuickFilter = 'open' | 'overdue' | 'today' | 'week' | 'urgent' | 'invoicing' | 'history' | 'all';

export type WorkModuleClientProps = {
  orders: WorkOrderData[];
  todayRoutes?: TodayCrewRouteSummary[];
  clients: Option[];
  carriers: CarrierOption[];
  employees: EmployeeOption[];
  currentUserName: string;
  initialCarrierCode?: string;
  initialClientName?: string;
  initialCampaignDateFrom?: string;
  initialCampaignDateTo?: string;
  initialFilter?: WorkQuickFilter;
  canCreateWorkOrder: boolean;
  categories?: WorkCategory[];
  isSeePointOrg?: boolean;
  lastSheetSyncAt?: string | null;
  googleSheetWritebackReady?: boolean;
  googleOAuthResult?: string | null;
};

export function WorkModuleClient({
  orders,
  todayRoutes = [],
  clients,
  carriers,
  employees,
  currentUserName,
  initialCarrierCode = '',
  initialClientName = '',
  initialCampaignDateFrom = '',
  initialCampaignDateTo = '',
  initialFilter,
  canCreateWorkOrder,
  categories,
  isSeePointOrg = false,
  lastSheetSyncAt = null,
  googleSheetWritebackReady = false,
  googleOAuthResult = null,
}: WorkModuleClientProps) {
  const router = useRouter();
  // Open create modal automatically if redirected with initial carrier or client
  const autoOpenModal = Boolean(initialCarrierCode || initialClientName || initialCampaignDateFrom);
  const [createModalOpen, setCreateModalOpen] = useState(autoOpenModal);
  const [createTargetDate, setCreateTargetDate] = useState<string>('');
  const [rescheduleOrder, setRescheduleOrder] = useState<WorkOrderData | null>(null);
  const [activeTab, setActiveTab] = useState<'day' | 'calendar' | 'list' | 'invoicing'>(
    initialFilter === 'overdue' || initialFilter === 'urgent' || initialFilter === 'history'
      ? 'list'
      : initialFilter === 'invoicing'
      ? 'invoicing'
      : 'day'
  );
  const [ordersList, setOrdersList] = useState<WorkOrderData[]>(orders);
  const [selectedFilter, setSelectedFilter] = useState<WorkQuickFilter>(initialFilter || 'open');
  const [urgencyWorkerFilter, setUrgencyWorkerFilter] = useState<string | null>(null);
  const [scopeFilter, setScopeFilter] = useState<'ALL' | 'WORKSHOP' | 'FIELD' | 'ROUTED' | 'UNROUTED'>('ALL');
  const [syncingGoogle, setSyncingGoogle] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [latestSyncAt, setLatestSyncAt] = useState<string | null>(lastSheetSyncAt);
  const lastRefreshRef = useRef<number>(Date.now());

  useEffect(() => {
    setOrdersList(orders);
  }, [orders]);

  useEffect(() => {
    if (lastSheetSyncAt) {
      setLatestSyncAt(lastSheetSyncAt);
    }
  }, [lastSheetSyncAt]);

  // Keep KPI bubbles and task list synchronized automatically when cron runs in background or tab regains focus
  useEffect(() => {
    const refreshIfStale = (minAgeMs: number) => {
      if (document.visibilityState !== 'visible') return;
      const nowMs = Date.now();
      if (nowMs - lastRefreshRef.current < minAgeMs) return;
      lastRefreshRef.current = nowMs;
      router.refresh();
    };

    const handleVisibility = () => refreshIfStale(45_000);
    const interval = window.setInterval(() => refreshIfStale(180_000), 180_000);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleVisibility);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleVisibility);
    };
  }, [router]);

  const handleOrderUpdated = (orderId: string, patch: Partial<WorkOrderData>) => {
    setOrdersList((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, ...patch } : o))
    );
  };

  const handleOrderDeleted = (orderId: string) => {
    setOrdersList((prev) => prev.filter((o) => o.id !== orderId));
  };

  const handleSyncGoogleSheet = async () => {
    setSyncingGoogle(true);
    setSyncNotice(null);
    setSyncError(null);
    try {
      const res = await fetch('/api/work/google-sheets-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Synchronizace selhala.');
      }
      if (typeof data.lastSyncAt === 'string') {
        setLatestSyncAt(data.lastSyncAt);
      } else {
        setLatestSyncAt(new Date().toISOString());
      }
      const cleanedInfo = data.cleanedCount > 0 ? `, ${data.cleanedCount} osiřelých vyčištěno` : '';
      const flushedCount =
        (data.writebackFlush?.flushedCompletedCount || 0) +
        (data.writebackFlush?.flushedRescheduledCount || 0);
      const flushedInfo = flushedCount > 0 ? `, ${flushedCount} zapsáno zpět do tabulky` : '';
      setSyncNotice(`✓ Synchronizace dokončena: ${data.createdCount} nových, ${data.updatedCount} aktualizováno${flushedInfo}${cleanedInfo} (z ${data.totalParsed} řádků).`);
      if (Array.isArray(data.writebackFlush?.errors) && data.writebackFlush.errors.length > 0) {
        setSyncError(`Upozornění při zápisu do Google Tabulky: ${data.writebackFlush.errors[0]}`);
      }
      lastRefreshRef.current = Date.now();
      router.refresh();
    } catch (err: unknown) {
      setSyncError(err instanceof Error ? err.message : 'Chyba při synchronizaci plánu práce.');
    } finally {
      setSyncingGoogle(false);
    }
  };

  const isWorkshopOrder = (o: WorkOrderData) => {
    return Boolean(
      o.locationNote?.toLowerCase().includes('dílna') ||
      o.mediaLabel?.toLowerCase().includes('dílna') ||
      o.mediaLabel?.toLowerCase().includes('tisk') ||
      o.mediaLabel?.toLowerCase().includes('grafika') ||
      (!o.carrierCode && !o.locationNote)
    );
  };

  const isFieldOrder = (o: WorkOrderData) => !isWorkshopOrder(o);
  const isRoutedOrder = (o: WorkOrderData) => Boolean(o.routeInfo);
  const isUnroutedOrder = (o: WorkOrderData) => isFieldOrder(o) && !o.routeInfo;

  // Dates & Stats Calculation
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(dayStart);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const weekEnd = new Date(dayStart);
  weekEnd.setDate(weekEnd.getDate() + 7);

  const allOpenOrders = ordersList.filter((o) => !['DONE', 'CANCELLED'].includes(o.status));
  const workshopCount = ordersList.filter(isWorkshopOrder).length;
  const fieldCount = ordersList.filter(isFieldOrder).length;
  const routedCount = allOpenOrders.filter(isRoutedOrder).length;
  const unroutedCount = allOpenOrders.filter(isUnroutedOrder).length;

  const scopeFilteredOrders = ordersList.filter((o) => {
    if (scopeFilter === 'WORKSHOP' && !isWorkshopOrder(o)) return false;
    if (scopeFilter === 'FIELD' && !isFieldOrder(o)) return false;
    if (scopeFilter === 'ROUTED' && !isRoutedOrder(o)) return false;
    if (scopeFilter === 'UNROUTED' && !isUnroutedOrder(o)) return false;
    return true;
  });

  // Compute all KPI bubbles on the active scope so bubble counts always match the list 1:1
  const openOrders = scopeFilteredOrders.filter((o) => !['DONE', 'CANCELLED'].includes(o.status));
  const completedOrders = scopeFilteredOrders.filter((o) => ['DONE', 'CANCELLED'].includes(o.status));

  const openCount = openOrders.length;
  const historyCount = completedOrders.length;

  const todayCount = openOrders.filter((o) => {
    const d = new Date(o.scheduledAt);
    return d >= dayStart && d < tomorrow;
  }).length;

  const overdueOpenCount = openOrders.filter((o) => isWorkOrderOverdue(o, now)).length;

  const weekCount = openOrders.filter((o) => {
    const d = new Date(o.scheduledAt);
    return d >= dayStart && d < weekEnd;
  }).length;

  const urgentCount = openOrders.filter((o) => ['URGENT', 'HIGH'].includes(o.priority)).length;
  const invoicingCount = scopeFilteredOrders.filter((o) => isOrderReadyForInvoicing(o)).length;
  const doneWithFtdLinkCount = scopeFilteredOrders.filter(
    (o) => isOrderDoneWithoutFtdFlag(o) && Boolean(o.ftdUrl)
  ).length;

  const formattedLastSync = latestSyncAt
    ? new Date(latestSyncAt).toLocaleString('cs-CZ', {
        day: 'numeric',
        month: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Prague',
      })
    : null;

  // Filter orders based on active stat tile selection, scope filter, and urgency worker filter
  const filteredOrders = scopeFilteredOrders.filter((o) => {
    const d = new Date(o.scheduledAt);
    const isCompleted = ['DONE', 'CANCELLED'].includes(o.status);
    const overdue = isWorkOrderOverdue(o, now);

    if (urgencyWorkerFilter) {
      if (!overdue) return false;
      const names = (o.assignments || []).map((a) => a.workerName.trim()).filter(Boolean);
      if (urgencyWorkerFilter === '__UNASSIGNED__') {
        return names.length === 0;
      }
      return names.some((n) => n.toLowerCase() === urgencyWorkerFilter.toLowerCase());
    }

    if (selectedFilter === 'open') return !isCompleted;
    if (selectedFilter === 'overdue') return overdue;
    // Keep unrescheduled overdue tasks visible in "Dnes (+X po termínu)" and "Příštích 7 dní"
    if (selectedFilter === 'today') return !isCompleted && ((d >= dayStart && d < tomorrow) || overdue);
    if (selectedFilter === 'week') return !isCompleted && ((d >= dayStart && d < weekEnd) || overdue);
    if (selectedFilter === 'urgent') return !isCompleted && ['URGENT', 'HIGH'].includes(o.priority);
    if (selectedFilter === 'invoicing') return isOrderReadyForInvoicing(o);
    if (selectedFilter === 'history') return isCompleted;
    return true;
  }).sort((a, b) => {
    const aDate = new Date(a.scheduledAt);
    const bDate = new Date(b.scheduledAt);

    // 1. Nepřeplánované úkoly po termínu mají nejvyšší prioritu zobrazení
    const aOverdue = isWorkOrderOverdue(a, now) ? 1 : 0;
    const bOverdue = isWorkOrderOverdue(b, now) ? 1 : 0;
    if (aOverdue !== bOverdue) return bOverdue - aOverdue;

    const aIsToday = aDate >= dayStart && aDate < tomorrow ? 1 : 0;
    const bIsToday = bDate >= dayStart && bDate < tomorrow ? 1 : 0;

    // 2. Dnešní úkoly hned za nimi
    if (aIsToday !== bIsToday) return bIsToday - aIsToday;

    // 3. Urgentní / vysoká priorita má přednost
    const aUrgent = a.priority === 'URGENT' || a.priority === 'HIGH' ? 1 : 0;
    const bUrgent = b.priority === 'URGENT' || b.priority === 'HIGH' ? 1 : 0;
    if (aUrgent !== bUrgent) return bUrgent - aUrgent;

    // 4. Probíhající práce před plánovanými
    if (a.status === 'IN_PROGRESS' && b.status !== 'IN_PROGRESS') return -1;
    if (a.status !== 'IN_PROGRESS' && b.status === 'IN_PROGRESS') return 1;

    // 5. Zařazené ve výjezdu podle pořadí zastávky
    if (a.routeInfo?.routeOrder && b.routeInfo?.routeOrder) {
      return a.routeInfo.routeOrder - b.routeInfo.routeOrder;
    }
    if (a.routeInfo?.routeOrder) return -1;
    if (b.routeInfo?.routeOrder) return 1;

    // 6. Podle termínu ASC
    const diff = aDate.getTime() - bDate.getTime();
    if (diff !== 0) return diff;

    // 7. Abecedně podle klienta
    return a.clientName.localeCompare(b.clientName, 'cs');
  });

  return (
    <div className="space-y-6">
      {/* PAGE HEADER & PRIMARY ACTION BUTTONS */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-md bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-800">
              <Briefcase size={12} /> Firemní provoz
            </span>
          </div>
          <h1 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight mt-1">
            Plán práce & Zakázky
          </h1>
          <p className="text-xs md:text-sm font-medium text-slate-500 mt-0.5">
            Přehled aktivních úkolů k řešení, plánování výjezdů a historie hotových zakázek.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              if (selectedFilter === 'history') {
                setSelectedFilter('open');
                setActiveTab('day');
              } else {
                setSelectedFilter('history');
                setActiveTab('list');
              }
            }}
            className={`flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-xs font-extrabold shadow-sm transition ${
              selectedFilter === 'history'
                ? 'border-purple-600 bg-purple-600 text-white shadow-md ring-2 ring-purple-400/30'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <History size={16} className={selectedFilter === 'history' ? 'text-white' : 'text-purple-600'} />
            <span>📜 Historie ({historyCount})</span>
          </button>

          {isSeePointOrg && (
            <div className="flex flex-col items-start gap-0.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSyncGoogleSheet}
                  disabled={syncingGoogle}
                  className="flex items-center gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-black text-emerald-900 shadow-sm hover:bg-emerald-100 transition disabled:opacity-60 cursor-pointer"
                  title="Synchronizuje Google Tabulku okamžitě (jinak běží automaticky každých 15 min, včetně obousměrného zápisu nových, přeplánovaných a hotových úkolů)"
                >
                  <RefreshCw size={15} className={`text-emerald-700 ${syncingGoogle ? 'animate-spin' : ''}`} />
                  <span>{syncingGoogle ? 'Synchronizuji...' : '🔄 Google Tabulka'}</span>
                </button>
                {canCreateWorkOrder && !googleSheetWritebackReady && (
                  <a
                    href="/api/integrations/google/connect?provider=GOOGLE_DRIVE&returnTo=/work"
                    className="flex items-center gap-1.5 rounded-2xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-extrabold text-amber-900 shadow-sm hover:bg-amber-100 transition"
                    title="Autorizovat zápis do sdílené Google Tabulky Plán (obarvení hotových úkolů zeleně, změna termínu a přidání nových úkolů)"
                  >
                    <span>🔗 Povolit zápis do Tabulky</span>
                  </a>
                )}
              </div>
              <span suppressHydrationWarning className="pl-2 text-[10px] font-semibold text-emerald-800/80">
                {googleSheetWritebackReady ? '✓ Obousměrný zápis aktivní' : 'Auto-sync 15 min'}
                {formattedLastSync ? ` · Naposledy: ${formattedLastSync}` : ''}
              </span>
            </div>
          )}

          <Link
            href="/work/dispatch"
            className="flex items-center gap-2 rounded-2xl border border-sky-300 bg-sky-50 px-4 py-2.5 text-xs font-black text-sky-900 shadow-sm hover:bg-sky-100 transition"
          >
            <Route size={16} className="text-sky-700" />
            <span>🚗 Dispečink práce, Mapa & Sklady</span>
          </Link>

          {canCreateWorkOrder && (
            <Link
              href="/settings/work#daily-briefing"
              className="flex items-center gap-2 rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 shadow-sm hover:bg-slate-50 transition"
              title="Nastavení automatického rozesílání zítřejšího plánu práce pracovníkům e-mailem"
            >
              <Mail size={15} className="text-sky-600" />
              <span>Automatický e-mail plán</span>
            </Link>
          )}

          {canCreateWorkOrder && (
            <button
              onClick={() => setCreateModalOpen(true)}
              className="flex items-center gap-2 rounded-2xl bg-gradient-to-r from-sky-600 to-emerald-600 px-5 py-2.5 text-xs font-black text-white shadow-md hover:from-sky-500 hover:to-emerald-500 transition transform hover:-translate-y-0.5 active:translate-y-0"
            >
              <Plus size={18} strokeWidth={2.5} />
              <span>Přidat nový úkol</span>
            </button>
          )}
        </div>
      </div>

      {googleOAuthResult === 'connected' && (
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-xs font-bold text-emerald-900 shadow-sm">
          ✓ Obousměrný zápis do Google Tabulky Plán byl úspěšně aktivován! Každý nově vytvořený, přeplánovaný nebo potvrzený úkol se nyní automaticky propíše i do sdílené tabulky.
        </div>
      )}

      {syncNotice && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-bold text-emerald-800 shadow-sm flex items-center justify-between">
          <span>{syncNotice}</span>
          <button
            type="button"
            onClick={() => setSyncNotice(null)}
            className="text-emerald-700 hover:text-emerald-950 font-bold ml-4"
          >
            ✕
          </button>
        </div>
      )}

      {syncError && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-bold text-red-800 shadow-sm flex items-center justify-between">
          <span>⚠️ {syncError}</span>
          <button
            type="button"
            onClick={() => setSyncError(null)}
            className="text-red-700 hover:text-red-950 font-bold ml-4"
          >
            ✕
          </button>
        </div>
      )}

      {/* DISPATCH & MAP DIRECT ACCESS BANNER */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-sky-200/90 bg-gradient-to-r from-sky-50 via-white to-sky-50/50 p-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-700 text-white shadow-sm">
            <Route size={20} />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Interaktivní Dispečink práce, Mapa výjezdů & Sklady
            </h2>
            <p className="text-xs text-slate-500">
              Denní mapa zastávek, ikona sídla firmy & centrálního depa, vyznačení skladů a plánování tras posádek.
            </p>
          </div>
        </div>
        <Link
          href="/work/dispatch"
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-800 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-sky-900 transition shrink-0"
        >
          <span>Otevřít Dispečink a Mapu</span>
          <ArrowRight size={14} />
        </Link>
      </div>

      {/* TODAY'S FIELD CREWS / ROUTES BANNER */}
      {todayRoutes.length > 0 && (
        <section className="rounded-3xl border border-emerald-200/90 bg-gradient-to-r from-emerald-50/90 via-teal-50/60 to-sky-50/80 p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200/70 pb-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-sm">
                <Route size={20} />
              </div>
              <div>
                <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <span>🚗 Dnešní výjezdy a posádky v terénu</span>
                  <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-2xs">
                    {todayRoutes.length} {todayRoutes.length === 1 ? 'posádka' : 'posádky'}
                  </span>
                </h2>
                <p className="text-[11px] font-semibold text-slate-500">
                  Přehled naplánovaných tras pro dnešní den. Zastávky se propisují do Moje trasa i Plánu práce.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/work/route?date=${todayRoutes[0]?.planDate || new Date().toISOString().slice(0, 10)}`}
                className="flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 py-1.5 text-xs font-bold text-emerald-800 shadow-2xs hover:bg-emerald-50 transition"
              >
                <span>🗺️ Otevřít plánovač výjezdu</span>
              </Link>
              <Link
                href={`/my-route?date=${todayRoutes[0]?.planDate || new Date().toISOString().slice(0, 10)}`}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-2xs hover:bg-emerald-700 transition"
              >
                <span>📱 Moje trasa (terén)</span>
              </Link>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {todayRoutes.map((route) => {
              const percent = route.totalStops > 0 ? Math.round((route.completedStops / route.totalStops) * 100) : 0;
              const isAllDone = route.completedStops === route.totalStops && route.totalStops > 0;
              return (
                <div
                  key={`${route.planId}-${route.crewId}`}
                  className="rounded-2xl border border-emerald-200/80 bg-white p-4 shadow-2xs hover:border-emerald-300 transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="font-extrabold text-xs text-slate-900">{route.crewName}</h4>
                      <p className="text-[11px] font-semibold text-slate-500 mt-0.5 flex items-center gap-1">
                        <Car size={13} className="text-slate-400" />
                        <span>{route.vehicleName || 'Bez služebního vozu'}</span>
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider ${
                        isAllDone
                          ? 'bg-blue-100 text-blue-800 border border-blue-200'
                          : route.completedStops > 0
                          ? 'bg-amber-100 text-amber-900 border border-amber-200'
                          : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                      }`}
                    >
                      {isAllDone ? 'Hotovo' : route.completedStops > 0 ? 'V terénu' : 'Naplánováno'}
                    </span>
                  </div>

                  <div className="mt-3">
                    <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                      <span>Postup:</span>
                      <span className="font-mono">
                        {route.completedStops} z {route.totalStops} zastávek ({percent}%)
                      </span>
                    </div>
                    <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full transition-all duration-500 ${
                          isAllDone ? 'bg-blue-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
                    <span className="truncate max-w-[180px]">
                      👥 {route.workerNames.join(', ') || 'Bez pracovníků'}
                    </span>
                    <Link
                      href={`/work/route?date=${route.planDate}&id=${route.planId}`}
                      className="font-bold text-sky-600 hover:text-sky-800 hover:underline shrink-0"
                    >
                      Detail trasy →
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* OVERDUE UNMARKED TASKS URGENCY & 1-CLICK NUDGE PANEL */}
      <OverdueUrgencyPanel
        orders={scopeFilteredOrders}
        canManage={canCreateWorkOrder}
        selectedWorkerFilter={urgencyWorkerFilter}
        onSelectWorkerFilter={setUrgencyWorkerFilter}
        onActivateOverdueFilter={() => {
          setSelectedFilter('overdue');
          if (activeTab === 'day' || activeTab === 'invoicing') {
            setActiveTab('list');
          }
        }}
      />

      {/* STAT TILES / QUICK FILTERS */}
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-7">
        <button
          type="button"
          onClick={() => {
            setUrgencyWorkerFilter(null);
            setSelectedFilter(selectedFilter === 'open' ? 'all' : 'open');
            if (activeTab === 'invoicing') setActiveTab('day');
          }}
          className={`rounded-2xl border p-4 text-left transition ${
            selectedFilter === 'open' && !urgencyWorkerFilter
              ? 'border-emerald-500 bg-emerald-50/90 ring-2 ring-emerald-500/30'
              : 'border-slate-200 bg-white hover:border-slate-300 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-bold uppercase tracking-wider">K řešení</span>
            <CheckCircle2 size={16} className="text-emerald-600" />
          </div>
          <p className="mt-1 text-2xl font-black text-slate-900">{openCount}</p>
          <span className="text-[10px] font-semibold text-slate-400">aktivní úkoly</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setUrgencyWorkerFilter(null);
            const next = selectedFilter === 'overdue' && !urgencyWorkerFilter ? 'open' : 'overdue';
            setSelectedFilter(next);
            if (next === 'overdue' && (activeTab === 'day' || activeTab === 'invoicing')) {
              setActiveTab('list');
            } else if (activeTab === 'invoicing') {
              setActiveTab('day');
            }
          }}
          className={`rounded-2xl border p-4 text-left transition ${
            selectedFilter === 'overdue'
              ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-500/30'
              : overdueOpenCount > 0
              ? 'border-amber-300 bg-amber-50/70 hover:bg-amber-50 shadow-sm'
              : 'border-slate-200 bg-white hover:border-slate-300 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-amber-800">
            <span className="text-[11px] font-bold uppercase tracking-wider">Po termínu</span>
            <AlertCircle size={16} className={overdueOpenCount > 0 ? 'text-amber-600' : 'text-slate-400'} />
          </div>
          <p className={`mt-1 text-2xl font-black ${overdueOpenCount > 0 ? 'text-amber-950' : 'text-slate-900'}`}>
            {overdueOpenCount}
          </p>
          <span className="text-[10px] font-semibold text-amber-700">
            {overdueOpenCount > 0 ? 'nepřeplánované' : 'vše v termínu'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSelectedFilter(selectedFilter === 'today' ? 'open' : 'today');
            if (activeTab === 'invoicing') setActiveTab('day');
          }}
          className={`rounded-2xl border p-4 text-left transition ${
            selectedFilter === 'today'
              ? 'border-sky-500 bg-sky-50/90 ring-2 ring-sky-500/30'
              : 'border-slate-200 bg-white hover:border-slate-300 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-bold uppercase tracking-wider">Dnes</span>
            <Clock size={16} className="text-sky-600" />
          </div>
          <p className="mt-1 text-2xl font-black text-slate-900">{todayCount}</p>
          <span className="text-[10px] font-semibold text-slate-400">
            {overdueOpenCount > 0
              ? `na dnešek (+${overdueOpenCount} po termínu)`
              : 'zakázek na dnešek'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            const next = selectedFilter === 'week' ? 'open' : 'week';
            setSelectedFilter(next);
            if (next === 'week' && (activeTab === 'day' || activeTab === 'invoicing')) {
              setActiveTab('list');
            } else if (activeTab === 'invoicing') {
              setActiveTab('day');
            }
          }}
          className={`rounded-2xl border p-4 text-left transition ${
            selectedFilter === 'week'
              ? 'border-sky-500 bg-sky-50/90 ring-2 ring-sky-500/30'
              : 'border-slate-200 bg-white hover:border-slate-300 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-bold uppercase tracking-wider">Příštích 7 dní</span>
            <CalendarRange size={16} className="text-sky-600" />
          </div>
          <p className="mt-1 text-2xl font-black text-slate-900">{weekCount}</p>
          <span className="text-[10px] font-semibold text-slate-400">plánované úkoly</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const next = selectedFilter === 'urgent' ? 'open' : 'urgent';
            setSelectedFilter(next);
            if (next === 'urgent' && (activeTab === 'day' || activeTab === 'invoicing')) {
              setActiveTab('list');
            } else if (activeTab === 'invoicing') {
              setActiveTab('day');
            }
          }}
          className={`rounded-2xl border p-4 text-left transition ${
            selectedFilter === 'urgent'
              ? 'border-rose-500 bg-rose-50/90 ring-2 ring-rose-500/30'
              : 'border-rose-200 bg-rose-50/50 hover:bg-rose-50 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-rose-700">
            <span className="text-[11px] font-bold uppercase tracking-wider">Urgentní</span>
            <AlertCircle size={16} className="text-rose-600" />
          </div>
          <p className="mt-1 text-2xl font-black text-rose-900">{urgentCount}</p>
          <span className="text-[10px] font-semibold text-rose-600">vysoká priorita</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (selectedFilter === 'invoicing' && activeTab === 'invoicing') {
              setSelectedFilter('open');
              setActiveTab('day');
            } else {
              setSelectedFilter('invoicing');
              setActiveTab('invoicing');
            }
          }}
          className={`rounded-2xl border p-4 text-left transition ${
            activeTab === 'invoicing' || selectedFilter === 'invoicing'
              ? 'border-purple-500 bg-purple-50/90 ring-2 ring-purple-500/30'
              : 'border-purple-200 bg-purple-50/50 hover:bg-purple-50 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-purple-700">
            <span className="text-[11px] font-bold uppercase tracking-wider">K fakturaci</span>
            <FileCheck size={16} className="text-purple-600" />
          </div>
          <p className="mt-1 text-2xl font-black text-purple-950">{invoicingCount}</p>
          <span className="text-[10px] font-semibold text-purple-700">
            {doneWithFtdLinkCount > 0 ? `+ ${doneWithFtdLinkCount} s odkazem FTD` : 'fotky hotové'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (selectedFilter === 'history' && activeTab === 'list') {
              setSelectedFilter('open');
              setActiveTab('day');
            } else {
              setSelectedFilter('history');
              setActiveTab('list');
            }
          }}
          className={`rounded-2xl border p-4 text-left transition ${
            selectedFilter === 'history'
              ? 'border-purple-600 bg-purple-50/90 ring-2 ring-purple-500/30'
              : 'border-slate-200 bg-white hover:border-slate-300 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-purple-700">
            <span className="text-[11px] font-bold uppercase tracking-wider">Historie</span>
            <History size={16} className="text-purple-600" />
          </div>
          <p className="mt-1 text-2xl font-black text-purple-950">{historyCount}</p>
          <span className="text-[10px] font-semibold text-slate-400">hotové úkoly</span>
        </button>
      </div>

      {/* FILTER CLEAR BANNER IF ACTIVE */}
      {selectedFilter !== 'open' && activeTab !== 'invoicing' && (
        <div className="flex items-center justify-between rounded-xl bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700">
          <span>
            Zobrazený filtr:{' '}
            <strong className="text-slate-900">
              {selectedFilter === 'overdue' && '⚠️ Nepřeplánované zakázky po termínu'}
              {selectedFilter === 'today' && 'Dnešní zakázky (včetně úkolů po termínu)'}
              {selectedFilter === 'week' && 'Zakázky v příštích 7 dnech (včetně úkolů po termínu)'}
              {selectedFilter === 'urgent' && 'Urgentní zakázky'}
              {selectedFilter === 'invoicing' && 'Zakázky čekající na fakturaci'}
              {selectedFilter === 'history' && '📜 Historie a hotové úkoly'}
              {selectedFilter === 'all' && 'Všechny zakázky (včetně historie)'}
            </strong>{' '}
            ({filteredOrders.length} výsledků)
          </span>
          <button
            onClick={() => setSelectedFilter('open')}
            className="font-bold text-sky-600 hover:underline flex items-center gap-1"
          >
            <X size={14} /> Návrat k aktivním úkolům ({openCount})
          </button>
        </div>
      )}

      {/* MAIN VIEW CONTROLS & TABS */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-2 sm:pb-0">
        <div className="flex flex-wrap gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab('day');
              if (selectedFilter === 'invoicing' || selectedFilter === 'history') {
                setSelectedFilter('open');
              }
            }}
            className={`flex items-center gap-2 px-4 sm:px-5 py-3 font-black text-sm border-b-2 transition ${
              activeTab === 'day'
                ? 'border-sky-600 text-sky-600'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Clock size={18} className={activeTab === 'day' ? 'text-sky-600' : 'text-slate-400'} />
            <span>Denní přehled</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('calendar');
              if (selectedFilter === 'invoicing' || selectedFilter === 'history') {
                setSelectedFilter('open');
              }
            }}
            className={`flex items-center gap-2 px-4 sm:px-5 py-3 font-black text-sm border-b-2 transition ${
              activeTab === 'calendar'
                ? 'border-sky-600 text-sky-600'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Calendar size={18} className={activeTab === 'calendar' ? 'text-sky-600' : 'text-slate-400'} />
            <span>Týdenní kalendář</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('list');
              if (selectedFilter === 'invoicing') setSelectedFilter('open');
            }}
            className={`flex items-center gap-2 px-4 sm:px-5 py-3 font-black text-sm border-b-2 transition ${
              activeTab === 'list'
                ? 'border-sky-600 text-sky-600'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <List size={18} className={activeTab === 'list' ? 'text-sky-600' : 'text-slate-400'} />
            <span>Seznam zakázek ({filteredOrders.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('invoicing');
              setSelectedFilter('invoicing');
            }}
            className={`flex items-center gap-2 px-4 sm:px-5 py-3 font-black text-sm border-b-2 transition ${
              activeTab === 'invoicing'
                ? 'border-purple-600 text-purple-700'
                : 'border-transparent text-slate-500 hover:text-purple-700'
            }`}
          >
            <FileCheck size={18} className={activeTab === 'invoicing' ? 'text-purple-600' : 'text-purple-400'} />
            <span>K fakturaci ({invoicingCount})</span>
          </button>
        </div>

        {/* Scope Switcher: All vs Workshop vs Field vs In Route vs Waiting */}
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-2xl self-start sm:self-center">
          <button
            type="button"
            onClick={() => setScopeFilter('ALL')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              scopeFilter === 'ALL'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Vše ({ordersList.length})
          </button>
          <button
            type="button"
            onClick={() => setScopeFilter('FIELD')}
            className={`flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              scopeFilter === 'FIELD'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>🚗 Výjezdy</span>
            <span className="opacity-75">({fieldCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setScopeFilter('ROUTED')}
            className={`flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              scopeFilter === 'ROUTED'
                ? 'bg-teal-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
            title="Aktivní zakázky zařazené v trase výjezdu"
          >
            <span>🟢 V trase</span>
            <span className="opacity-75">({routedCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setScopeFilter('UNROUTED')}
            className={`flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              scopeFilter === 'UNROUTED'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
            title="Aktivní výjezdové úkoly, které ještě čekají na naplánování trasy"
          >
            <span>⏱️ Čeká na výjezd</span>
            <span className="opacity-75">({unroutedCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setScopeFilter('WORKSHOP')}
            className={`flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              scopeFilter === 'WORKSHOP'
                ? 'bg-sky-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>🏭 Dílna</span>
            <span className="opacity-75">({workshopCount})</span>
          </button>
        </div>
      </div>

      {/* VIEW TAB 0: DAILY OVERVIEW */}
      {activeTab === 'day' && (
        <WorkDayView
          orders={filteredOrders}
          todayRoutes={todayRoutes}
          onOpenReschedule={canCreateWorkOrder ? (order) => setRescheduleOrder(order) : undefined}
          onOpenCreateModal={
            canCreateWorkOrder
              ? (dateStr) => {
                  setCreateTargetDate(dateStr);
                  setCreateModalOpen(true);
                }
              : undefined
          }
          onOrderUpdated={handleOrderUpdated}
        />
      )}

      {/* VIEW TAB 1: WEEKLY CALENDAR */}
      {activeTab === 'calendar' && (
        <WorkWeekView
          initialOrders={filteredOrders.map((o) => ({
            id: o.id,
            title: o.title,
            clientName: o.clientName,
            requestedBy: o.requestedBy,
            scheduledAt: o.scheduledAt,
            deadlineAt: o.deadlineAt || undefined,
            status: o.status as WorkOrderStatus,
            priority: o.priority as WorkPriority,
            price: o.price,
            workType: o.workType as WorkType,
            ftdSent: o.ftdSent || false,
            invoiced: o.invoiced || false,
            workers: o.assignments.map((a) => a.workerName),
            carrierCode: o.carrierCode,
            routeInfo: o.routeInfo,
            quantity: o.quantity,
            mediaLabel: o.mediaLabel,
            locationNote: o.locationNote,
          }))}
          onOpenReschedule={
            canCreateWorkOrder
              ? (weekOrder) => {
                  const found = ordersList.find((o) => o.id === weekOrder.id);
                  if (found) setRescheduleOrder(found);
                }
              : undefined
          }
          onOrderUpdated={handleOrderUpdated}
        />
      )}

      {/* VIEW TAB 2: DETAILED LIST */}
      {activeTab === 'list' && (
        <WorkPlanListView
          orders={filteredOrders}
          canCleanup={canCreateWorkOrder}
          preferredTab={selectedFilter === 'history' ? 'HISTORY' : undefined}
          onOpenReschedule={canCreateWorkOrder ? (order) => setRescheduleOrder(order) : undefined}
          onOrderUpdated={handleOrderUpdated}
          onOrderDeleted={handleOrderDeleted}
        />
      )}

      {/* VIEW TAB 3: INVOICING OVERVIEW */}
      {activeTab === 'invoicing' && (
        <WorkInvoicingView
          orders={scopeFilteredOrders}
          onOrderUpdated={handleOrderUpdated}
        />
      )}

      {/* RESCHEDULE MODAL */}
      {canCreateWorkOrder && (
        <RescheduleOrderModal
          order={rescheduleOrder}
          onClose={() => setRescheduleOrder(null)}
          onSuccess={(orderId, newDate) => {
            handleOrderUpdated(orderId, { scheduledAt: newDate });
          }}
        />
      )}

      {/* MODAL DIALOG: ADD NEW TASK (WorkOrderForm) */}
      {createModalOpen && canCreateWorkOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-y-auto">
          <div className="relative w-full max-w-3xl my-8 rounded-3xl bg-white p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-xl font-extrabold text-slate-900 flex items-center gap-2">
                  <Plus className="text-emerald-600" size={22} />
                  Zadání nového úkolu / zakázky
                </h2>
                <p className="text-xs text-slate-500">
                  Vyplňte údaje o zakázce. Systém automaticky vygeneruje úkoly pro montážníky.
                </p>
              </div>
              <button
                onClick={() => {
                  setCreateModalOpen(false);
                  setCreateTargetDate('');
                }}
                className="rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
              >
                <X size={20} />
              </button>
            </div>

            <WorkOrderForm
              clients={clients}
              carriers={carriers}
              employees={employees}
              currentUserName={currentUserName}
              initialCarrierCode={initialCarrierCode}
              initialClientName={initialClientName}
              initialCampaignDateFrom={createTargetDate || initialCampaignDateFrom}
              initialCampaignDateTo={createTargetDate || initialCampaignDateTo}
              categories={categories}
            />
          </div>
        </div>
      )}
    </div>
  );
}
