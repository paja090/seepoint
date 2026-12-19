import { AppShell } from '@/components/AppShell';
import { requirePageAccess } from '@/lib/page-auth';
import { canManageWorkOrderSchedule } from '@/lib/rbac';
import { WorkModuleClient } from '@/components/WorkModuleClient';
import { prisma, ensureWorkOrderSchema } from '@/lib/db';
import { overlapsAbsence } from '@/lib/work-absence-conflicts';
import { getOrganizationWorkCategories } from '@/lib/work-categories-server';
import { extractOrderRouteMap } from '@/lib/field-planning/order-route-mapper';
import { syncCrmOrderToWorkOrderInTransaction } from '@/lib/crm/crm-work-sync';
import { syncUnlinkedDispatchPointsInTransaction } from '@/lib/dispatch/dispatch-work-sync';
import { isSeePointOrganization } from '@/lib/work/google-sheets-sync';
import {
  flushPendingGoogleSheetWritebacks,
  getGoogleSheetWritebackStatus,
} from '@/lib/work/google-sheets-writeback';
import { extractWorkOrderConstraintFlags } from '@/lib/work';
import { extractWorkOrderEmailAction } from '@/lib/work/overdue';

export const dynamic = 'force-dynamic';

type SearchParams = Record<string, string | string[] | undefined>;
function cleanParam(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0]?.trim() : v?.trim();
}

export default async function WorkPlanPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requirePageAccess('work');
  const params = await searchParams;
  await ensureWorkOrderSchema();

  const initialCarrierCode = cleanParam(params.carrierCode) || '';
  const initialClientName = cleanParam(params.clientName) || '';
  const initialCampaignDateFrom = cleanParam(params.campaignDateFrom) || '';
  const initialCampaignDateTo = cleanParam(params.campaignDateTo) || '';
  const rawInitialFilter = cleanParam(params.filter) || '';
  const allowedFilters = new Set(['open', 'overdue', 'today', 'week', 'urgent', 'invoicing', 'history', 'all']);
  const initialFilter = allowedFilters.has(rawInitialFilter)
    ? (rawInitialFilter as 'open' | 'overdue' | 'today' | 'week' | 'urgent' | 'invoicing' | 'history' | 'all')
    : undefined;

  // 1. Ensure active CRM realizations requiring installation are reflected in WorkOrders
  // (exclude pre-installed historical navigation contracts ZAK-HIST-* whose boards already hang)
  const unlinkedCrmOrders = await prisma.crmOrder.findMany({
    where: {
      organizationId: user.organizationId,
      orderNumber: { not: { startsWith: 'ZAK-HIST-' } },
      workOrders: { none: {} },
      realizations: {
        some: {
          status: {
            notIn: ['INSTALLED', 'PHOTOGRAPHED', 'DELIVERED_TO_CLIENT', 'COMPLETED'],
          },
        },
      },
      status: { notIn: ['CANCELLED', 'COMPLETED'] },
    },
    select: { id: true },
    take: 20,
  });
  if (unlinkedCrmOrders.length > 0) {
    for (const o of unlinkedCrmOrders) {
      await prisma.$transaction(async (tx) => {
        await syncCrmOrderToWorkOrderInTransaction(tx, o.id);
      });
    }
  }

  // 2. Ensure active dispatch intake points are reflected in WorkOrders (best-effort)
  try {
    await prisma.$transaction(async (tx) => {
      await syncUnlinkedDispatchPointsInTransaction(tx, user.organizationId);
    });
  } catch (error) {
    console.error('[work] dispatch work sync failed', error);
  }

  const [
    openOrdersList,
    uninvoicedDoneOrdersList,
    recentHistoryOrdersList,
    clients,
    carriers,
    employees,
    categories,
    plans,
    completedPoints,
    completedNavPoints,
    currentOrg,
  ] = await Promise.all([
    // 1. ALL open & active tasks requiring realization (never cut off by an arbitrary limit)
    prisma.workOrder.findMany({
      where: {
        organizationId: user.organizationId,
        status: { notIn: ['DONE', 'CANCELLED'] },
      },
      include: {
        assignments: true,
        workTasks: { include: { assignedTo: true } },
        items: { include: { carrier: true } },
      },
      orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'desc' }],
    }),
    // 2. ALL un-invoiced finished orders so invoicing overview never silently drops older jobs
    prisma.workOrder.findMany({
      where: {
        organizationId: user.organizationId,
        status: 'DONE',
        invoiced: false,
      },
      include: {
        assignments: true,
        workTasks: { include: { assignedTo: true } },
        items: { include: { carrier: true } },
      },
      orderBy: [{ scheduledAt: 'desc' }, { createdAt: 'desc' }],
    }),
    // 3. Recent history / completed orders for reference & stats
    prisma.workOrder.findMany({
      where: {
        organizationId: user.organizationId,
        status: { in: ['DONE', 'CANCELLED'] },
      },
      include: {
        assignments: true,
        workTasks: { include: { assignedTo: true } },
        items: { include: { carrier: true } },
      },
      orderBy: [{ scheduledAt: 'desc' }, { createdAt: 'desc' }],
      take: 120,
    }),
    prisma.client.findMany({
      where: { organizationId: user.organizationId, active: true },
      orderBy: { name: 'asc' },
    }),
    prisma.advertisingCarrier.findMany({
      where: { organizationId: user.organizationId },
      orderBy: [{ city: 'asc' }, { name: 'asc' }],
      select: { id: true, code: true, name: true, city: true },
    }),
    prisma.employee.findMany({
      where: { organizationId: user.organizationId, isActive: true },
      orderBy: { firstName: 'asc' },
      select: { id: true, firstName: true, lastName: true },
    }),
    getOrganizationWorkCategories(user.organizationId),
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
      orderBy: { version: 'desc' },
      take: 80,
    }),
    prisma.electionRemovalPoint.findMany({
      where: { organizationId: user.organizationId, status: 'COMPLETED' },
      select: { id: true },
    }),
    prisma.navigationPoint.findMany({
      where: { organizationId: user.organizationId, status: 'INSTALLED' },
      select: { id: true },
    }),
    prisma.organization.findUnique({
      where: { id: user.organizationId },
      select: { id: true, name: true, slug: true, plannerDefaults: true },
    }),
  ]);

  const mergedOrdersMap = new Map<string, (typeof openOrdersList)[number]>();
  for (const order of [...openOrdersList, ...uninvoicedDoneOrdersList, ...recentHistoryOrdersList]) {
    if (!mergedOrdersMap.has(order.id)) {
      mergedOrdersMap.set(order.id, order);
    }
  }
  const orders = [...mergedOrdersMap.values()];
  const isSeePointOrg = isSeePointOrganization(currentOrg);
  const orgDefaults =
    currentOrg?.plannerDefaults &&
    typeof currentOrg.plannerDefaults === 'object' &&
    !Array.isArray(currentOrg.plannerDefaults)
      ? (currentOrg.plannerDefaults as Record<string, unknown>)
      : null;
  const sheetSyncMeta =
    orgDefaults?.googleSheetPlanSync &&
    typeof orgDefaults.googleSheetPlanSync === 'object' &&
    !Array.isArray(orgDefaults.googleSheetPlanSync)
      ? (orgDefaults.googleSheetPlanSync as Record<string, unknown>)
      : null;
  const lastSheetSyncAt =
    typeof sheetSyncMeta?.lastSyncAt === 'string' ? sheetSyncMeta.lastSyncAt : null;

  const completedPointIds = new Set(completedPoints.map((p) => p.id));
  const completedNavPointIds = new Set(completedNavPoints.map((p) => p.id));

  const { orderRouteMap, todayRoutes } = extractOrderRouteMap(
    plans,
    orders,
    undefined,
    completedPointIds,
    completedNavPointIds
  );

  const currentUserName = user.employee
    ? `${user.employee.firstName} ${user.employee.lastName}`.trim()
    : user.name || user.email || 'Manažer';

  const employeeOptions = employees.map((emp) => ({
    id: emp.id,
    name: `${emp.firstName} ${emp.lastName}`.trim(),
  }));

  const canCreateWorkOrder = canManageWorkOrderSchedule(user.role);
  const assignedIds = [...new Set(orders.flatMap(order => order.workTasks.map(task => task.assignedToEmployeeId).filter((id): id is string => Boolean(id))))];
  const absences = canCreateWorkOrder && assignedIds.length ? await prisma.employeeAbsence.findMany({
    where: { organizationId: user.organizationId, employeeId: { in: assignedIds }, status: 'APPROVED' },
    select: { employeeId: true, dateFrom: true, dateTo: true },
  }) : [];
  const absenceConflicts = orders.filter(order => !['DONE', 'CANCELLED'].includes(order.status)).flatMap(order =>
    order.workTasks.filter(task => task.assignedTo && absences.some(absence => absence.employeeId === task.assignedToEmployeeId && overlapsAbsence(order.scheduledAt, order.deadlineAt, absence)))
      .map(task => `${order.title}: ${task.assignedTo!.firstName} ${task.assignedTo!.lastName} má schválenou nepřítomnost v termínu práce.`));

  const mappedOrders = orders.map((order) => {
    const flags = extractWorkOrderConstraintFlags(order.planningConstraints);
    return {
      id: order.id,
      title: order.title,
      clientName: order.clientName,
      requestedBy: order.requestedBy,
      scheduledAt: order.scheduledAt.toISOString(),
      deadlineAt: order.deadlineAt?.toISOString() ?? null,
      status: order.status,
      priority: order.priority,
      price: order.price?.toString() ?? null,
      workType: order.workType,
      ftdSent: order.ftdSent,
      invoiced: order.invoiced,
      invoiceExempt: flags.invoiceExempt,
      ftdSkipped: flags.ftdSkipped,
      completedBySheetColor: flags.completedBySheetColor,
      ftdUrl: order.ftdUrl,
      referenceUrl: order.referenceUrl,
      quantity: order.quantity,
      mediaLabel: order.mediaLabel,
      contactPhone: order.contactPhone,
      locationNote: order.locationNote,
      emailAction: extractWorkOrderEmailAction(order.planningConstraints),
      assignments: order.assignments.map((a) => ({
        workerName: a.workerName,
        acknowledgedAt: a.acknowledgedAt?.toISOString() ?? null,
      })),
      workTasksCount: order.workTasks.length,
      carrierCode: order.items[0]?.carrier?.code,
      carrierCity: order.items[0]?.carrier?.city,
      routeInfo: orderRouteMap.get(order.id) || null,
    };
  });

  const writebackStatus = isSeePointOrg
    ? await getGoogleSheetWritebackStatus(user.organizationId).catch(() => null)
    : null;
  if (isSeePointOrg && writebackStatus?.hasSpreadsheetsScope) {
    await flushPendingGoogleSheetWritebacks({
      organizationId: user.organizationId,
    }).catch(() => null);
  }
  const googleOAuthResult = cleanParam(params.google) || null;

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl">
        {absenceConflicts.length > 0 && <section role="status" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4"><h2 className="font-bold">Konflikty s nepřítomností</h2><ul>{absenceConflicts.map((message, index) => <li key={index}>{message}</li>)}</ul><p>Upravte přiřazení nebo termín podle potřeby.</p></section>}
        <WorkModuleClient
          orders={mappedOrders}
          todayRoutes={todayRoutes}
          clients={clients.map((client) => ({ id: client.id, label: client.name }))}
          carriers={carriers.map((carrier) => ({
            id: carrier.id,
            code: carrier.code,
            label: `${carrier.city} · ${carrier.name}`,
          }))}
          employees={employeeOptions}
          currentUserName={currentUserName}
          initialCarrierCode={initialCarrierCode}
          initialClientName={initialClientName}
          initialCampaignDateFrom={initialCampaignDateFrom}
          initialCampaignDateTo={initialCampaignDateTo}
          initialFilter={initialFilter}
          canCreateWorkOrder={canCreateWorkOrder}
          categories={categories}
          isSeePointOrg={isSeePointOrg}
          lastSheetSyncAt={lastSheetSyncAt}
          googleSheetWritebackReady={Boolean(writebackStatus?.hasSpreadsheetsScope)}
          googleOAuthResult={googleOAuthResult}
        />
      </div>
    </AppShell>
  );
}
