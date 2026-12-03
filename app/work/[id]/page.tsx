import { hasModuleAccess } from '@/lib/module-policy';
import { WorkItemsEditor } from '@/components/field-planning/WorkItemsEditor';
import { WorkOrderDispatchCard } from '@/components/field-planning/WorkOrderDispatchCard';
import { extractOrderRouteMap } from '@/lib/field-planning/order-route-mapper';
import { itemStatus } from '@/lib/field-planning/item-jobs';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { requirePageAccess } from '@/lib/page-auth';
import { canManageWorkOrderSchedule } from '@/lib/rbac';
import { WorkOrderActions } from '@/components/WorkOrderActions';
import { WorkOrderEditForm } from '@/components/WorkOrderEditForm';
import { WorkOrderPhotosDriveBar } from '@/components/work/WorkOrderPhotosDriveBar';
import { isWorkOrderEligibleForPhotoApp, readWorkOrderDriveExports } from '@/lib/work/photo-folder';
import {
  extractWorkOrderEmailAction,
  formatOverdueDaysLabel,
  getWorkOrderOverdueInfo,
} from '@/lib/work/overdue';
import { formatNavigationPointDesignation } from '@/lib/offers/navigation-carrier-types';
import { prisma, ensureWorkOrderSchema } from '@/lib/db';
import {
  extractWorkOrderConstraintFlags,
  formatWorkDate,
  formatWorkPrice,
  isOrderReadyForInvoicing,
  resolveGoogleDriveUrl,
  formatGoogleDriveLabel,
  workPriorityLabels,
  workPriorityStyles,
  workStatusLabels,
  workStatusStyles,
  workTypeLabels,
} from '@/lib/work';
import {
  FolderPlus,
  FileText,
  MapPin,
  Phone,
  UserCheck,
  ArrowLeft,
  Copy,
  CheckCircle2,
  Car,
  Truck,
  Mail,
  PlusCircle,
  Navigation,
  Route,
  ExternalLink,
} from 'lucide-react';

export const dynamic = 'force-dynamic';

function dateTimeInput(value?: Date | null) {
  if (!value) return '';
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Prague',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(value)
    .replace(' ', 'T');
}

function dateInput(value?: Date | null) {
  if (!value) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Prague',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(value);
}

export default async function WorkOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageAccess('work');
  const { id } = await params;
  await ensureWorkOrderSchema();

  const [order, clients, carriers, fieldPlans] = await Promise.all([
    prisma.workOrder.findUnique({
      where: { id },
      include: {
        client: true,
        assignments: true,
        workTasks: { include: { assignedTo: true } },
        items: {
          include: {
            carrier: true,
            surface: true,
            crmRealization: true,
            photos: {
              where: { isPrivate: false },
              orderBy: { createdAt: 'desc' },
              select: {
                id: true,
                fileName: true,
                type: true,
                createdAt: true,
                capturedByWorkerName: true,
              },
            },
          },
        },
        navigationOrder: {
          include: {
            targets: true,
            points: {
              include: {
                carrier: true,
                surface: true,
                installedPhoto: true,
                sitePhoto: true,
              },
              orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
            },
          },
        },
      },
    }),
    prisma.client.findMany({ where: { organizationId: user.organizationId, active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    prisma.advertisingCarrier.findMany({
      where: { organizationId: user.organizationId },
      orderBy: [{ city: 'asc' }, { name: 'asc' }],
      select: { id: true, code: true, name: true, city: true, surfaces: { select: { id: true, name: true } } },
    }),
    prisma.fieldPlan.findMany({
      where: {
        organizationId: user.organizationId,
        status: { in: ['APPROVED', 'ACTIVE', 'COMPLETED', 'DRAFT'] },
      },
      select: {
        id: true,
        date: true,
        status: true,
        version: true,
        planningSummary: true,
      },
      orderBy: { date: 'desc' },
      take: 60,
    }),
  ]);

  if (!order || order.organizationId !== user.organizationId) notFound();

  const scheduledDate = order.scheduledAt || order.createdAt;
  const scheduledDateStr = dateInput(scheduledDate);
  const { orderRouteMap } = extractOrderRouteMap(
    fieldPlans,
    [{ id: order.id, status: order.status, planningConstraints: order.planningConstraints }],
    scheduledDateStr
  );
  const routeInfo = orderRouteMap.get(order.id) || null;

  const pc = (order.planningConstraints as Record<string, unknown> | null) || {};
  const directLat =
    typeof pc.latitude === 'number'
      ? pc.latitude
      : typeof (pc.location as { latitude?: unknown })?.latitude === 'number'
        ? (pc.location as { latitude: number }).latitude
        : null;
  const directLng =
    typeof pc.longitude === 'number'
      ? pc.longitude
      : typeof (pc.location as { longitude?: unknown })?.longitude === 'number'
        ? (pc.location as { longitude: number }).longitude
        : null;
  const carrierLat = order.items[0]?.carrier?.latitude ?? null;
  const carrierLng = order.items[0]?.carrier?.longitude ?? null;
  const initialLatitude = directLat ?? carrierLat;
  const initialLongitude = directLng ?? carrierLng;
  const initialLocationAddress =
    typeof pc.locationAddress === 'string' ? pc.locationAddress : null;

  const workshopText = `${order.locationNote || ''} ${order.mediaLabel || ''} ${order.title}`.toLowerCase();
  const isWorkshop = Boolean(
    workshopText.includes('díln') ||
    workshopText.includes('diln') ||
    workshopText.includes('tisk') ||
    workshopText.includes('grafik') ||
    workshopText.includes('faktur') ||
    workshopText.includes('kancelář') ||
    workshopText.includes('kancelar') ||
    (!order.items[0]?.carrier && !order.locationNote && initialLatitude === null)
  );

  const electionCampaignId = (order.planningConstraints as { electionCampaignId?: string } | null)?.electionCampaignId;
  const electionCampaign = electionCampaignId
    ? await prisma.electionCampaign.findUnique({
        where: { id: electionCampaignId },
        include: {
          points: {
            where: { status: { notIn: ['CANCELLED'] } },
            orderBy: { createdAt: 'asc' },
          },
        },
      })
    : null;

  const realizations = order.crmOrderId && ['ADMIN', 'MANAGER'].includes(user.role) ? await prisma.crmRealization.findMany({ where: { organizationId: user.organizationId!, crmOrderId: order.crmOrderId }, select: { id: true, carrierId: true, surfaceId: true } }) : [];
  const startOfDay = new Date(scheduledDate);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(scheduledDate);
  endOfDay.setHours(23, 59, 59, 999);

  const vehicleReservations = await prisma.vehicleReservation.findMany({
    where: {
      organizationId: user.organizationId,
      status: { in: ['RESERVED', 'ACTIVE'] },
      dateFrom: { lte: endOfDay },
      dateTo: { gte: startOfDay },
    },
    include: {
      vehicle: true,
      employee: true,
    },
  });

  const carReservations = vehicleReservations.filter(
    (r) =>
      r.vehicle.type !== 'TRAILER' &&
      !r.vehicle.name.toLowerCase().includes('vozík') &&
      !r.vehicle.name.toLowerCase().includes('přívěs')
  );

  const trailerReservations = vehicleReservations.filter(
    (r) =>
      r.vehicle.type === 'TRAILER' ||
      r.vehicle.name.toLowerCase().includes('vozík') ||
      r.vehicle.name.toLowerCase().includes('přívěs')
  );

  const overdueInfo = getWorkOrderOverdueInfo(order);
  const isOverdue = overdueInfo.isOverdue;
  const emailAction = extractWorkOrderEmailAction(order.planningConstraints);
  const flags = extractWorkOrderConstraintFlags(order.planningConstraints);
  const awaitsInvoice = isOrderReadyForInvoicing({
    status: order.status,
    ftdSent: order.ftdSent,
    invoiced: order.invoiced,
    invoiceExempt: flags.invoiceExempt,
  });

  const navPoints = order.navigationOrder?.points || [];
  const primaryTarget = order.navigationOrder?.targets?.[0];
  const navTarget = primaryTarget || (order.navigationOrder?.targetLatitude ? {
    name: order.navigationOrder.targetName,
    address: order.navigationOrder.targetAddress,
    latitude: order.navigationOrder.targetLatitude,
    longitude: order.navigationOrder.targetLongitude,
  } : null);

  let googleMapsRouteUrl: string | null = null;
  if (navPoints.length > 0) {
    const origin = `${navPoints[0].latitude},${navPoints[0].longitude}`;
    const destination = navTarget
      ? `${navTarget.latitude},${navTarget.longitude}`
      : `${navPoints[navPoints.length - 1].latitude},${navPoints[navPoints.length - 1].longitude}`;
    const waypointsList = navTarget ? navPoints.slice(1) : navPoints.slice(1, -1);
    const waypoints = waypointsList.map((p) => `${p.latitude},${p.longitude}`).join('|');
    const params = new URLSearchParams({
      api: '1',
      origin,
      destination,
      travelmode: 'driving',
    });
    if (waypoints) params.set('waypoints', waypoints);
    googleMapsRouteUrl = `https://www.google.com/maps/dir/?${params.toString()}`;
  }

  const canManageOrder = canManageWorkOrderSchedule(user.role);

  return (
    <AppShell>
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Top Back Navigation & Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <Link
            className="flex items-center gap-1.5 text-xs font-black text-slate-700 hover:text-sky-600 transition"
            href="/work"
          >
            <ArrowLeft size={16} /> Zpět na plán práce a zakázky
          </Link>

          <div className="flex items-center gap-2">
            {routeInfo ? (
              <Link
                href={`/work/route?date=${routeInfo.planDate}&id=${routeInfo.planId}`}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 transition shadow-2xs"
                title={`Zastávka #${routeInfo.routeOrder} v trase: ${routeInfo.crewName}`}
              >
                <Route size={14} />
                <span>Trasa výjezdu (#{routeInfo.routeOrder}) ↗</span>
              </Link>
            ) : !isWorkshop ? (
              <Link
                href={`/work/dispatch?date=${scheduledDateStr}&planner=work&jobs=${order.id}#planner`}
                className="flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-950 hover:bg-amber-100 transition shadow-2xs"
                title="Naplánovat výjezd v dispečinku"
              >
                <Route size={14} className="text-amber-600" />
                <span>Dispečink výjezdů ↗</span>
              </Link>
            ) : null}

            {canManageOrder && (
              <Link
                href={`/work?carrierCode=${order.items[0]?.carrier?.code || ''}&clientName=${encodeURIComponent(order.clientName)}`}
                className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 transition shadow-2xs"
              >
                <Copy size={14} /> Duplikovat zakázku
              </Link>
            )}
          </div>
        </div>

        {/* Invoice Alert Banner */}
        {awaitsInvoice && (
          <section className="rounded-2xl border border-emerald-400 bg-emerald-50 p-4 shadow-sm" role="status">
            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-emerald-800">
              <CheckCircle2 size={16} className="text-emerald-600" /> Upozornění pro zadavatele
            </div>
            <h2 className="mt-1 text-lg font-black text-emerald-950">
              Fotodokumentace je nahrána – zakázka čeká na fakturu!
            </h2>
            <p className="mt-0.5 text-xs text-emerald-800 font-medium">
              Zadavatel ({order.requestedBy || 'neuveden'}) může po zkontrolování fotek z Disku zakázku vyfakturovat.
            </p>
          </section>
        )}

        {/* Email Action Sync Banner */}
        {emailAction && (
          <section
            className={`rounded-2xl border p-4 shadow-sm ${
              emailAction.action === 'COMPLETED'
                ? 'border-emerald-300 bg-emerald-50/80 text-emerald-950'
                : emailAction.action === 'RESCHEDULED'
                ? 'border-sky-300 bg-sky-50/80 text-sky-950'
                : 'border-amber-300 bg-amber-50/80 text-amber-950'
            }`}
            role="status"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs font-black uppercase tracking-wider">
              <Mail size={14} /> {emailAction.label}
              {emailAction.actorName ? ` · ${emailAction.actorName}` : ''}
              {emailAction.at
                ? ` · ${new Date(emailAction.at).toLocaleString('cs-CZ', {
                    day: 'numeric',
                    month: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'Europe/Prague',
                  })}`
                : ''}
            </div>
            {emailAction.reason && (
              <p className="mt-1 text-xs font-semibold opacity-90">Poznámka z e-mailu: {emailAction.reason}</p>
            )}
          </section>
        )}

        {/* Main Card Header */}
        <header className={`card ${isOverdue ? 'border-red-400 ring-2 ring-red-100 bg-red-50/10' : ''}`}>
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-3 py-0.5 text-xs font-black ${
                    workStatusStyles[order.status] || 'bg-slate-100 text-slate-800'
                  }`}
                >
                  {workStatusLabels[order.status] || order.status}
                </span>
                <span
                  className={`rounded-full px-3 py-0.5 text-xs font-black ring-1 ${
                    workPriorityStyles[order.priority] || 'bg-slate-100 text-slate-800'
                  }`}
                >
                  {workPriorityLabels[order.priority] || order.priority}
                </span>
                {isOverdue && (
                  <span className="rounded-full bg-red-600 px-3 py-0.5 text-xs font-black text-white">
                    ⚠️ Po termínu ({formatOverdueDaysLabel(overdueInfo.overdueDays)})
                  </span>
                )}
                <span className="text-xs font-extrabold text-slate-600">
                  {workTypeLabels[order.workType] || order.workType}
                </span>
              </div>

              <h1 className="text-2xl md:text-3xl font-black text-slate-950 tracking-tight">{order.title}</h1>

              <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-700">
                <span>👤 Klient: <strong>{order.client?.name || order.clientName}</strong></span>
                <span>· Zadal/a: <strong>{order.requestedBy || 'Neuvedeno'}</strong></span>
                {order.estimatedHours && (
                  <span className="text-sky-700">
                    · ⏱️ Doba trvání: <strong>{order.estimatedHours.toString()} hod</strong>
                  </span>
                )}
              </div>
            </div>

            <div className="text-left md:text-right space-y-1 shrink-0">
              <div className="rounded-2xl bg-slate-100 px-4 py-2.5">
                <p className="text-[10px] uppercase font-bold tracking-wider text-slate-500">Datum práce</p>
                <strong className="text-base font-black text-slate-900">{formatWorkDate(order.scheduledAt)}</strong>
              </div>
              <p className="text-xl font-black text-emerald-950">
                {formatWorkPrice(order.price?.toString())}
              </p>
            </div>
          </div>
        </header>

        {/* Grid Section */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          {/* Main Left Content */}
          <div className="space-y-6">
            {/* Action Buttons for Field Workers & Managers */}
            <div className="flex flex-wrap gap-3">
              {(() => {
                const resolvedFtd = resolveGoogleDriveUrl(order.ftdUrl);
                if (resolvedFtd) {
                  return (
                    <a
                      href={resolvedFtd}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3 text-xs font-black text-white shadow-md hover:bg-emerald-500 transition transform hover:-translate-y-0.5"
                      title={order.ftdUrl || 'Google Disk'}
                    >
                      <FolderPlus size={18} />
                      <span>{formatGoogleDriveLabel(order.ftdUrl)}</span>
                    </a>
                  );
                }

                return (
                  <a
                    href={`https://drive.google.com/drive/search?q=${encodeURIComponent(order.title || order.clientName)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-2 rounded-2xl border border-slate-300 bg-white px-4 py-3 text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50 transition"
                    title="Vyhledat soubory a složky k této zakázce na Google Disku"
                  >
                    <FolderPlus size={16} className="text-slate-500" />
                    <span>Dohledat složku na Google Disku ↗</span>
                  </a>
                );
              })()}

              {order.pdfUrl && (
                <a
                  href={order.pdfUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 rounded-2xl bg-sky-600 px-5 py-3 text-xs font-black text-white shadow-md hover:bg-sky-500 transition transform hover:-translate-y-0.5"
                >
                  <FileText size={18} />
                  <span>Stáhnout PDF podklady / přílohu ↗</span>
                </a>
              )}

              {order.referenceUrl && (
                <a
                  href={order.referenceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 rounded-2xl border border-slate-300 bg-white px-4 py-3 text-xs font-bold text-slate-800 shadow-2xs hover:bg-slate-50 transition"
                >
                  <ExternalLink size={16} className="text-slate-600" />
                  <span>Otevřít referenční podklady ↗</span>
                </a>
              )}
            </div>

            {/* Task Description */}
            <section className="card space-y-2">
              <h2 className="text-lg font-black text-slate-950">Podrobné zadání úkolu</h2>
              <p className="whitespace-pre-wrap text-sm text-slate-800 font-medium leading-relaxed">
                {order.description}
              </p>

              {order.locationNote && (
                <div className="mt-4 rounded-2xl bg-amber-50 border border-amber-200 p-4 space-y-1">
                  <span className="text-xs font-black uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                    <MapPin size={16} className="text-amber-600" /> Místo plnění / Lokace / Pokyny:
                  </span>
                  <p className="text-sm font-bold text-amber-950">{order.locationNote}</p>
                </div>
              )}
            </section>

            {/* Fotodokumentace realizace & Export do složky na Google Disku */}
            {(() => {
              const workOrderPhotos = order.items.flatMap((it) =>
                it.photos.map((ph) => ({
                  id: ph.id,
                  fileName: ph.fileName,
                  type: ph.type,
                  createdAt: ph.createdAt.toISOString(),
                  capturedByWorkerName: ph.capturedByWorkerName,
                }))
              );
              const driveMeta = readWorkOrderDriveExports(order.planningConstraints);
              const eligible = isWorkOrderEligibleForPhotoApp({
                id: order.id,
                title: order.title,
                description: order.description,
                status: order.status,
                workType: order.workType,
                ftdUrl: order.ftdUrl,
                mediaLabel: order.mediaLabel,
                locationNote: order.locationNote,
                crmOrderId: order.crmOrderId,
                navigationOrderId: order.navigationOrderId,
                planningConstraints: order.planningConstraints,
                hasCarrierItems: order.items.some((it) => Boolean(it.carrierId)),
              });
              if (!eligible && workOrderPhotos.length === 0 && !order.ftdUrl) return null;
              return (
                <WorkOrderPhotosDriveBar
                  workOrderId={order.id}
                  title={order.title}
                  clientName={order.client?.name || order.clientName}
                  ftdUrl={order.ftdUrl}
                  photos={workOrderPhotos}
                  exportedCount={Object.keys(driveMeta.photos).length}
                  lastExportedFolderUrl={driveMeta.lastFolderUrl || null}
                  isEligibleForPhotoApp={eligible}
                />
              );
            })()}

            {/* Field Dispatch & Route Integration */}
            <WorkOrderDispatchCard
              orderId={order.id}
              orderTitle={order.title}
              scheduledAt={scheduledDate.toISOString()}
              locationNote={order.locationNote}
              clientName={order.client?.name || order.clientName}
              carrierCode={order.items[0]?.carrier?.code || null}
              carrierCity={order.items[0]?.carrier?.city || null}
              isWorkshop={isWorkshop}
              routeInfo={routeInfo}
              canManageDispatch={['ADMIN', 'MANAGER'].includes(user.role)}
              initialLatitude={initialLatitude}
              initialLongitude={initialLongitude}
              initialLocationAddress={initialLocationAddress}
            />

            {/* Navigation Installation Points & Route */}
            {order.navigationOrder && navPoints.length > 0 && (
              <section className="card space-y-4 border-sky-300 bg-sky-50/30">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-sky-200 pb-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-sky-800">
                      <Navigation size={16} className="text-sky-600" /> Montážní trasa navigace
                    </div>
                    <h2 className="mt-0.5 text-lg font-black text-slate-950">
                      {navPoints.length} navigačních bodů (sloupy VO)
                    </h2>
                    <p className="text-xs text-slate-600 font-medium mt-0.5">
                      Cíl: <strong>{navTarget?.name || order.navigationOrder.targetName}</strong>
                      {order.navigationOrder.targetAddress ? ` (${order.navigationOrder.targetAddress})` : ''}
                    </p>
                  </div>

                  {googleMapsRouteUrl && (
                    <a
                      href={googleMapsRouteUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white px-4 py-2.5 text-xs font-black shadow-md transition transform hover:-translate-y-0.5 shrink-0"
                    >
                      <MapPin size={16} />
                      <span>Spustit celou trasu v Google Maps ↗</span>
                    </a>
                  )}
                </div>

                <div className="space-y-3">
                  {navPoints.map((point, idx) => {
                    const desig = formatNavigationPointDesignation(
                      {
                        label: point.label,
                        priceSnapshot: point.priceSnapshot,
                        address: point.address,
                        pillarNumber: point.pillarNumber,
                        arrowDirectionEnum: point.arrowDirectionEnum,
                        arrowDirection: point.arrowDirection,
                        distanceSource: point.distanceSource,
                        manualDistanceValue: point.manualDistanceValue != null ? Number(point.manualDistanceValue) : null,
                        manualDistanceUnit: point.manualDistanceUnit,
                        calculatedDistanceMeters: point.calculatedDistanceMeters,
                      },
                      idx,
                      { audience: 'INTERNAL' }
                    );
                    return (
                    <div
                      key={point.id}
                      className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 shadow-2xs transition hover:border-sky-400"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-100 text-xs font-black text-sky-800">
                            {idx + 1}
                          </span>
                          <p className="font-extrabold text-sm text-slate-900">
                            {desig.fullTitle}{point.pillarNumber ? ` · Sloup VO ${point.pillarNumber}` : ''}
                          </p>
                        </div>
                        <span
                          className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                            point.status === 'INSTALLED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {point.status === 'INSTALLED' ? '✓ Osazeno' : 'Čeká na montáž'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                        {desig.street && <span>📍 {point.address || desig.street}</span>}
                        <span>🧭 Směr: <strong>{desig.direction}</strong></span>
                        {desig.isDistanceConfirmed ? (
                          <span>
                            📏 Vzdálenost na ceduli: <strong className="text-emerald-800">{desig.confirmedDistance}</strong>
                            {desig.calculatedDistance && desig.calculatedDistance !== desig.confirmedDistance
                              ? ` (mapa: ${desig.calculatedDistance})`
                              : ''}
                          </span>
                        ) : desig.calculatedDistance ? (
                          <span>📏 Orientačně (mapa): <strong>{desig.calculatedDistance}</strong></span>
                        ) : null}
                        <span>GPS: {point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-xs font-bold pt-2 border-t border-slate-100">
                        <a
                          href={`https://www.google.com/maps/dir/?api=1&destination=${point.latitude},${point.longitude}&travelmode=driving`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sky-700 hover:underline flex items-center gap-1"
                        >
                          Navigovat k tomuto sloupu ↗
                        </a>
                        {point.carrier && (
                          <Link
                            href={`/carriers/${point.carrier.id}`}
                            className="text-emerald-700 hover:underline flex items-center gap-1"
                          >
                            Karta nosiče ({point.carrier.code}) ↗
                          </Link>
                        )}
                        {point.carrier && (
                          <Link
                            href={`/map?carrier=${point.carrier.id}`}
                            className="text-slate-600 hover:underline flex items-center gap-1"
                          >
                            Zobrazit na mapě nosičů 🗺️
                          </Link>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Campaign Field Points & Locations */}
            {electionCampaign && electionCampaign.points.length > 0 && (
              <section className="card space-y-4 border-amber-300 bg-amber-50/20">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-amber-200 pb-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-amber-800">
                      <MapPin size={16} className="text-amber-600" /> Lokace a body zakázky ({electionCampaign.points.length} míst)
                    </div>
                    <h2 className="mt-0.5 text-lg font-black text-slate-950">
                      {electionCampaign.name}
                    </h2>
                    <p className="text-xs text-slate-600 font-medium mt-0.5">
                      Klient: <strong>{electionCampaign.clientName}</strong> · Typ: <strong>{electionCampaign.points[0]?.objectType || electionCampaign.points[0]?.mediaType || 'Objekt'}</strong>
                    </p>
                  </div>

                  <Link
                    href="/work/dispatch"
                    className="inline-flex items-center gap-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white px-4 py-2 text-xs font-black shadow-sm transition transform hover:-translate-y-0.5 shrink-0"
                  >
                    <span>Otevřít v dispečinku ↗</span>
                  </Link>
                </div>

                <div className="space-y-3">
                  {electionCampaign.points.map((point, idx) => (
                    <div
                      key={point.id}
                      className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 shadow-2xs transition hover:border-amber-400"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-100 text-xs font-black text-amber-800">
                            {idx + 1}
                          </span>
                          <p className="font-extrabold text-sm text-slate-900">
                            {point.label}
                          </p>
                        </div>
                        <span
                          className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                            point.status === 'COMPLETED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : point.status === 'IN_PROGRESS'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {point.status === 'COMPLETED'
                            ? '✓ Hotovo'
                            : point.status === 'IN_PROGRESS'
                            ? 'Probíhá'
                            : 'Čeká na montáž'}
                        </span>
                      </div>

                      {point.description && (
                        <p className="text-xs text-slate-600">{point.description}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                        <span>Počet: <strong>{point.quantity} ks</strong></span>
                        {point.serviceMinutes && <span>Odhad: <strong>{point.serviceMinutes} min</strong></span>}
                        {point.latitude && point.longitude && (
                          <span>GPS: {point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}</span>
                        )}
                      </div>

                      {point.latitude && point.longitude && (
                        <div className="flex flex-wrap items-center gap-4 text-xs font-bold pt-2 border-t border-slate-100">
                          <a
                            href={`https://www.google.com/maps/dir/?api=1&destination=${point.latitude},${point.longitude}&travelmode=driving`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sky-700 hover:underline flex items-center gap-1"
                          >
                            Navigovat na toto místo v Google Maps ↗
                          </a>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Carrier & Media Items */}
            <section className="card space-y-3">
              <h2 className="text-lg font-black text-slate-950">Nosiče a média</h2>
              {order.items.length === 0 ? (
                <p className="text-xs text-slate-500 font-medium">Úkol není spojený s konkrétním reklamním nosičem.</p>
              ) : (
                <div className="space-y-3">
                  {order.items.map((item) => (
                    <div className="rounded-2xl border border-slate-200 p-4 space-y-2 bg-slate-50" key={item.id}>
                      <div className="flex items-center justify-between">
                        <p className="font-extrabold text-sm text-slate-900">
                          {item.carrier?.name || item.surface?.name || item.description || 'Položka práce'}
                        </p>
                        <span className="text-xs font-bold text-sky-800 bg-sky-100 px-2.5 py-0.5 rounded-md">
                          {item.quantity} ks
                        </span>
                      </div>

                      {item.carrier && (
                        <p className="text-xs font-semibold text-slate-600">
                          Nosič: <strong>{item.carrier.code}</strong> · Město: <strong>{item.carrier.city}</strong>
                        </p>
                      )}

                      {item.carrier && (
                        <div className="flex gap-4 text-xs font-bold pt-1">
                          <Link className="text-sky-700 hover:underline" href={`/carriers/${item.carrier.id}`}>
                            Detail nosiče ↗
                          </Link>
                          {item.carrier.latitude !== null && item.carrier.longitude !== null && (
                            <Link className="text-sky-700 hover:underline" href={`/map?carrier=${item.carrier.id}`}>
                              Zobrazit na mapě 🗺️
                            </Link>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {order.mediaLabel && (
                <p className="text-xs font-bold text-slate-700 pt-2 border-t border-slate-200">
                  Typ média: <strong>{order.mediaLabel}</strong>
                  {order.quantity ? ` · Počet: ${order.quantity} ks` : ''}
                </p>
              )}
            </section>

            {/* Terms and Deadlines */}
            <section className="card space-y-3">
              <h2 className="text-lg font-black text-slate-950">Termíny zakázky</h2>
              <dl className="grid gap-3 sm:grid-cols-2 text-xs">
                <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                  <dt className="uppercase font-bold text-slate-500 text-[10px]">Dokončit nejpozději do</dt>
                  <dd className={`mt-0.5 text-sm font-black ${isOverdue ? 'text-rose-700' : 'text-slate-900'}`}>
                    {order.deadlineAt ? formatWorkDate(order.deadlineAt) : 'Neuvedeno'}
                  </dd>
                </div>

                <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                  <dt className="uppercase font-bold text-slate-500 text-[10px]">Platnost kampaně</dt>
                  <dd className="mt-0.5 text-sm font-black text-slate-900">
                    {order.campaignDateFrom
                      ? `${formatWorkDate(order.campaignDateFrom)} – ${
                          order.campaignDateTo ? formatWorkDate(order.campaignDateTo) : 'bez konce'
                        }`
                      : 'Neuvedeno'}
                  </dd>
                </div>
              </dl>
            </section>
          </div>

          {/* Right Sidebar Controls */}
          <aside className="space-y-6">
            <WorkOrderActions
              id={order.id}
              title={order.title}
              status={order.status}
              priority={order.priority}
              price={order.price?.toString() ?? null}
              ftdSent={order.ftdSent}
              invoiced={order.invoiced}
              invoiceExempt={flags.invoiceExempt}
              requestedBy={order.requestedBy}
              canManageOrder={canManageOrder}
            />

            {/* Assigned Workers Card */}
            <section className="card space-y-3">
              <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                <UserCheck size={18} className="text-emerald-600" />
                Přiřazení pracovníci
              </h2>
              {order.assignments.length === 0 ? (
                <p className="text-xs font-bold text-slate-600 bg-slate-100 p-3 rounded-xl">
                  Zatím nepřiřazeni
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  {order.assignments.map((assignment) => (
                    <span
                      key={assignment.id}
                      className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold bg-white text-slate-700 border border-slate-200"
                    >
                      <span>{assignment.workerName}</span>
                    </span>
                  ))}
                </div>
              )}
            </section>

            {/* Vehicle & Trailer Reservation Info Card */}
            <section className="card space-y-3 border-amber-200 bg-amber-50/40">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Car size={18} className="text-amber-600" />
                  Vozidlo & Vozík v rezervaci
                </h2>
                <Link
                  href="/vehicle-reservations"
                  className="text-[11px] font-bold text-amber-800 hover:text-amber-950 underline"
                  title="Otevřít rezervační kalendář vozidel"
                >
                  Kalendář ↗
                </Link>
              </div>

              <div className="space-y-2 text-xs">
                {/* Auto / Dodávka */}
                <div className="rounded-xl border border-amber-200/80 bg-white p-3 space-y-1">
                  <span className="font-extrabold text-amber-950 flex items-center gap-1.5 text-[11px] uppercase tracking-wider">
                    <Car size={14} className="text-amber-600" />
                    Auto pro výjezd:
                  </span>
                  {carReservations.length > 0 ? (
                    carReservations.map((res) => (
                      <div key={res.id} className="pt-0.5">
                        <strong className="text-slate-900 text-sm font-black">{res.vehicle.name}</strong>
                        {res.vehicle.registrationNumber && (
                          <span className="ml-1.5 rounded-md bg-slate-900 px-1.5 py-0.5 text-[10px] font-black text-amber-300">
                            {res.vehicle.registrationNumber}
                          </span>
                        )}
                        <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                          Rezervoval/a: {res.employee.firstName} {res.employee.lastName}
                        </p>
                      </div>
                    ))
                  ) : (
                    <p className="text-[11px] text-slate-500 font-medium">Pro tento termín není v rezervaci přihlášeno žádné auto.</p>
                  )}
                </div>

                {/* Vozík / Přívěs */}
                <div className="rounded-xl border border-amber-200/80 bg-white p-3 space-y-1">
                  <span className="font-extrabold text-amber-950 flex items-center gap-1.5 text-[11px] uppercase tracking-wider">
                    <Truck size={14} className="text-amber-600" />
                    Vozík / Přívěs z rezervace:
                  </span>
                  {trailerReservations.length > 0 ? (
                    trailerReservations.map((res) => (
                      <div key={res.id} className="pt-0.5">
                        <strong className="text-slate-900 text-sm font-black">{res.vehicle.name}</strong>
                        {res.vehicle.registrationNumber && (
                          <span className="ml-1.5 rounded-md bg-slate-900 px-1.5 py-0.5 text-[10px] font-black text-amber-300">
                            {res.vehicle.registrationNumber}
                          </span>
                        )}
                        <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                          Rezervoval/a: {res.employee.firstName} {res.employee.lastName}
                        </p>
                      </div>
                    ))
                  ) : (
                    <p className="text-[11px] text-slate-500 font-medium">Pro tento termín není rezervován žádný přívěsný vozík.</p>
                  )}
                </div>
              </div>

              <Link
                href="/vehicle-reservations"
                className="flex items-center justify-center gap-1.5 w-full rounded-xl border border-amber-300 bg-amber-100/70 py-2 px-3 text-xs font-bold text-amber-950 hover:bg-amber-200 transition"
              >
                <PlusCircle size={14} />
                <span>Rezervovat auto / vozík na výjezd ↗</span>
              </Link>
            </section>

            {/* Client & Field Contact Details */}
            <section className="card space-y-3">
              <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                <Phone size={18} className="text-sky-600" />
                Kontakt na klienta & místě
              </h2>

              <div className="space-y-2 text-xs">
                {/* Client Company Name */}
                <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-200">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Firma / Klient</span>
                  <strong className="text-sm font-black text-slate-900">
                    {order.client?.name || order.clientName}
                  </strong>
                </div>

                {/* Contact Person Name */}
                {(order.contactName || order.client?.contactPerson) && (
                  <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-200">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Kontaktní osoba na místě</span>
                    <strong className="text-xs font-black text-slate-900">
                      {order.contactName || order.client?.contactPerson}
                    </strong>
                  </div>
                )}

                {/* Phone Call Action Button */}
                {(order.contactPhone || order.client?.phone) ? (
                  <a
                    href={`tel:${order.contactPhone || order.client?.phone}`}
                    className="flex items-center justify-between rounded-xl bg-emerald-600 p-3 text-xs font-black text-white hover:bg-emerald-500 transition shadow-sm"
                  >
                    <div className="flex items-center gap-2">
                      <Phone size={16} className="shrink-0" />
                      <span>{order.contactPhone || order.client?.phone}</span>
                    </div>
                    <span className="bg-emerald-700 px-2 py-0.5 rounded-md text-[10px] font-bold">Zavolat 📞</span>
                  </a>
                ) : (
                  <p className="text-xs text-slate-500 italic p-1">Telefon na klienta neuveden.</p>
                )}

                {/* Email Action Button */}
                {order.client?.email && (
                  <a
                    href={`mailto:${order.client.email}`}
                    className="flex items-center justify-between rounded-xl bg-sky-50 border border-sky-200 p-2.5 text-xs font-bold text-sky-900 hover:bg-sky-100 transition"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <Mail size={14} className="text-sky-600 shrink-0" />
                      <span className="truncate">{order.client.email}</span>
                    </div>
                    <span className="text-[10px] font-extrabold text-sky-700 shrink-0">E-mail ✉️</span>
                  </a>
                )}
              </div>
            </section>
          </aside>
        </div>

        {!order.navigationOrderId && hasModuleAccess(user, 'workRoute', 'work') && ['ADMIN', 'MANAGER'].includes(user.role) && <WorkItemsEditor workOrderId={order.id} carriers={carriers} realizations={realizations} items={order.items.map(i => ({ id: i.id, carrierId: i.carrierId, surfaceId: i.surfaceId, crmRealizationId: i.crmRealizationId, description: i.description, estimatedMinutes: i.estimatedMinutes, status: itemStatus(i), issue: i.issueNote ?? i.crmRealization?.claimNote ?? null }))} />}
        {/* Edit Form Accordion at bottom (only for zadavatel / manager) */}
        {canManageOrder && (
          <WorkOrderEditForm
            clients={clients.map((client) => ({ id: client.id, label: client.name }))}
            carriers={carriers.map((carrier) => ({
              id: carrier.id,
              code: carrier.code,
              label: `${carrier.city} · ${carrier.name}`,
            }))}
            order={{
              id: order.id,
              title: order.title,
              description: order.description,
              scheduledAt: dateTimeInput(order.scheduledAt),
              deadlineAt: dateTimeInput(order.deadlineAt),
              campaignDateFrom: dateInput(order.campaignDateFrom),
              campaignDateTo: dateInput(order.campaignDateTo),
              workType: order.workType,
              priority: order.priority,
              price: order.price?.toString() ?? '',
              clientId: order.clientId ?? '',
              clientName: order.clientName,
              requestedBy: order.requestedBy ?? '',
              workerNames: order.assignments.map((assignment) => assignment.workerName).join(', '),
              carrierCode: order.items[0]?.carrier?.code ?? '',
              mediaLabel: order.mediaLabel ?? '',
              quantity: order.quantity?.toString() ?? '',
              contactName: order.contactName ?? '',
              contactPhone: order.contactPhone ?? '',
              locationNote: order.locationNote ?? '',
              latitude: initialLatitude,
              longitude: initialLongitude,
              referenceUrl: order.referenceUrl ?? '',
              ftdUrl: order.ftdUrl ?? '',
            }}
          />
        )}
      </div>
    </AppShell>
  );
}
