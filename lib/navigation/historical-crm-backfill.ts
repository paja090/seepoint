import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { parseDistanceMeters } from '@/lib/navigation-import';

export type HistoricalSurfaceCandidate = {
  id: string;
  name: string;
  status: string;
  note: string | null;
  size: string | null;
  orientation: string | null;
  directionDescription: string | null;
  destinationName: string | null;
  distanceMeters: number | null;
  price: Prisma.Decimal | number | null;
  currentRentStart: Date | null;
  currentRentEnd: Date | null;
  currentClientId: string | null;
  carrierId: string;
  carrier: {
    id: string;
    code: string;
    name: string;
    city: string;
    street: string | null;
    address?: string | null;
    structureCode: string | null;
    mountingType: string;
    latitude: number;
    longitude: number;
  };
  navigationPoints?: Array<{
    id: string;
    navigationOrderId: string | null;
  }>;
};

/**
 * Determines whether a pre-system imported navigation surface is genuinely STILL ACTIVE
 * ("ještě aktuální") vs deinstalled / out-of-service / expired.
 */
export function isHistoricalNavigationSurfaceDeinstalledByNote(note?: string | null): boolean {
  if (!note) return false;
  // Inspect operational prefix before "| Zdrojové foto:" so photo filenames like "SUNDAT..." don't false-trigger unless operational note says deinstalled
  const operationalPrefix = note.split('|')[0]?.trim().toLowerCase() || '';
  if (!operationalPrefix) return false;

  // Re-installed signs (e.g. "instaováno zpět, posunuto", "sundána 1.10.2025 zpět") ARE active!
  if (operationalPrefix.includes('zpět') || operationalPrefix.includes('zpet')) {
    return false;
  }

  return (
    operationalPrefix.includes('deinstalov') ||
    operationalPrefix.includes('odstraněn') ||
    operationalPrefix.includes('odstranen') ||
    operationalPrefix.includes('sundán') ||
    operationalPrefix.includes('sundan') ||
    operationalPrefix.includes('ukončen') ||
    operationalPrefix.includes('ukoncen')
  );
}

export function isHistoricalNavigationSurfaceActive(
  surface: Pick<
    HistoricalSurfaceCandidate,
    'status' | 'note' | 'currentRentEnd' | 'currentClientId'
  >,
  now = new Date()
): boolean {
  if (!surface.currentClientId) return false;
  if (surface.status !== 'OCCUPIED') return false;
  if (surface.currentRentEnd && surface.currentRentEnd.getTime() < now.getTime()) return false;
  if (isHistoricalNavigationSurfaceDeinstalledByNote(surface.note)) return false;
  return true;
}

function mapMountingToNavigationType(mountingType?: string | null): string {
  if (mountingType === 'COLUMN') return 'Samostatný sloupek';
  if (mountingType === 'TRACTION') return 'Trakční vedení';
  return 'Sloup VO';
}

function inferArrowDirectionEnum(
  desc?: string | null
): 'STRAIGHT' | 'LEFT' | 'RIGHT' | 'STRAIGHT_LEFT' | 'STRAIGHT_RIGHT' {
  const norm = (desc || '').toLowerCase();
  const hasLeft = norm.includes('vlevo') || norm.includes('doleva');
  const hasRight = norm.includes('vpravo') || norm.includes('doprava');
  const hasStraight = norm.includes('rovn');
  if (hasStraight && hasLeft) return 'STRAIGHT_LEFT';
  if (hasStraight && hasRight) return 'STRAIGHT_RIGHT';
  if (hasLeft) return 'LEFT';
  if (hasRight) return 'RIGHT';
  return 'STRAIGHT';
}

export type HistoricalBackfillOrderSummary = {
  clientId: string;
  clientName: string;
  crmOrderId: string;
  navigationOrderId: string;
  orderNumber: string;
  clientOrderCode: string;
  activeBoardsCount: number;
  cities: string[];
  createdNewOrder: boolean;
};

export type HistoricalNavigationBackfillResult = {
  organizationId: string;
  dryRun: boolean;
  deinstalledCleanedCount: number;
  clientsProcessedCount: number;
  createdOrdersCount: number;
  updatedOrdersCount: number;
  totalActiveHistoricalBoardsLinked: number;
  orders: HistoricalBackfillOrderSummary[];
};

export async function syncHistoricalNavigationOrdersToCrm(params: {
  organizationId: string;
  actorUserId?: string | null;
  actorEmail?: string | null;
  dryRun?: boolean;
}): Promise<HistoricalNavigationBackfillResult> {
  const { organizationId, actorUserId = null, actorEmail = 'system@seepoint.cz', dryRun = false } = params;
  const now = new Date();

  const allSurfaces = await prisma.advertisingSurface.findMany({
    where: {
      organizationId,
      currentClientId: { not: null },
      OR: [{ mediaType: 'NAVIGATION_SIGN' }, { carrier: { type: 'NAVIGATION' } }],
    },
    include: {
      currentClient: {
        select: {
          id: true,
          name: true,
          tradingName: true,
          assignedUserId: true,
          billingStreet: true,
          billingCity: true,
          branches: {
            where: { active: true },
            select: {
              id: true,
              name: true,
              street: true,
              city: true,
              latitude: true,
              longitude: true,
            },
            take: 3,
          },
        },
      },
      carrier: {
        select: {
          id: true,
          code: true,
          name: true,
          city: true,
          street: true,
          address: true,
          structureCode: true,
          mountingType: true,
          latitude: true,
          longitude: true,
        },
      },
      occupancies: {
        where: { status: { not: 'CANCELLED' } },
        orderBy: { dateTo: 'desc' },
        take: 2,
      },
      navigationPoints: {
        select: {
          id: true,
          navigationOrderId: true,
          navigationOrder: {
            select: {
              id: true,
              crmOrder: { select: { clientOrderCode: true } },
            },
          },
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  // 1. Clean up surfaces that were left OCCUPIED in DB despite having operational note "deinstalováno"
  const deinstalledOccupiedIds = allSurfaces
    .filter((s) => s.status === 'OCCUPIED' && isHistoricalNavigationSurfaceDeinstalledByNote(s.note))
    .map((s) => s.id);

  if (!dryRun && deinstalledOccupiedIds.length > 0) {
    await prisma.advertisingSurface.updateMany({
      where: { organizationId, id: { in: deinstalledOccupiedIds } },
      data: { status: 'OUT_OF_SERVICE' },
    });
  }

  // 2. Group genuinely active historical surfaces by client
  // Exclude surfaces that belong to a system-created NavigationOrder (i.e. navigationOrder whose clientOrderCode does NOT start with HIST-NAV-)
  type ClientGroup = {
    client: NonNullable<(typeof allSurfaces)[number]['currentClient']>;
    surfaces: Array<(typeof allSurfaces)[number]>;
  };

  const groupsByClientId = new Map<string, ClientGroup>();

  for (const s of allSurfaces) {
    if (!s.currentClient || !s.currentClientId) continue;
    if (!isHistoricalNavigationSurfaceActive(s, now)) continue;

    const linkedToNonHistoricalOrder = s.navigationPoints.some(
      (np) =>
        np.navigationOrderId &&
        !np.navigationOrder?.crmOrder?.clientOrderCode?.startsWith('HIST-NAV-')
    );
    if (linkedToNonHistoricalOrder) continue;

    const existing = groupsByClientId.get(s.currentClientId);
    if (existing) {
      existing.surfaces.push(s);
    } else {
      groupsByClientId.set(s.currentClientId, {
        client: s.currentClient,
        surfaces: [s],
      });
    }
  }

  // Sort clients by active board count descending so major clients (Lidl, KFC, BILLA, Outlet Arena Moravia...) get clean sequential numbers
  const sortedGroups = Array.from(groupsByClientId.values()).sort(
    (a, b) => b.surfaces.length - a.surfaces.length || a.client.name.localeCompare(b.client.name, 'cs')
  );

  // Find current highest ZAK-HIST-XXXX number in this organization
  const existingHistOrders = await prisma.crmOrder.findMany({
    where: {
      organizationId,
      OR: [
        { orderNumber: { startsWith: 'ZAK-HIST-' } },
        { clientOrderCode: { startsWith: 'HIST-NAV-' } },
      ],
    },
    include: {
      navigationOrder: {
        include: {
          targets: true,
          points: true,
        },
      },
      realizations: true,
    },
  });

  let maxHistSeq = 0;
  for (const eo of existingHistOrders) {
    const m = /^ZAK-HIST-(\d+)$/.exec(eo.orderNumber);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (n > maxHistSeq) maxHistSeq = n;
    }
  }

  const existingByCode = new Map(
    existingHistOrders
      .filter((o) => o.clientOrderCode)
      .map((o) => [o.clientOrderCode!, o])
  );

  let createdOrdersCount = 0;
  let updatedOrdersCount = 0;
  let totalActiveHistoricalBoardsLinked = 0;
  const orderSummaries: HistoricalBackfillOrderSummary[] = [];

  for (const group of sortedGroups) {
    const { client, surfaces } = group;
    const clientOrderCode = `HIST-NAV-${client.id.slice(-10).toUpperCase()}`;
    const existingOrder = existingByCode.get(clientOrderCode) || null;

    const cities = Array.from(
      new Set(surfaces.map((s) => s.carrier.city?.trim()).filter((c): c is string => Boolean(c)))
    );
    const citiesLabel = cities.length > 0 ? cities.join(', ') : 'Ostrava';
    const displayClientName = client.tradingName?.trim() || client.name;
    const boardsWord =
      surfaces.length === 1 ? '1 tabule' : surfaces.length >= 2 && surfaces.length <= 4 ? `${surfaces.length} tabule` : `${surfaces.length} tabulí`;
    const orderTitle = `Historická navigace – ${displayClientName} (${citiesLabel} · ${boardsWord})`;

    // Determine date range & total price if available
    let minFrom: Date | null = null;
    let maxTo: Date | null = null;
    let sumPrice = 0;

    for (const s of surfaces) {
      const dFrom = s.currentRentStart || s.occupancies[0]?.dateFrom || null;
      const dTo = s.currentRentEnd || s.occupancies[0]?.dateTo || null;
      if (dFrom && (!minFrom || dFrom < minFrom)) minFrom = dFrom;
      if (dTo && (!maxTo || dTo > maxTo)) maxTo = dTo;
      const p = Number(s.price ?? s.occupancies[0]?.price ?? 0) || 0;
      sumPrice += p;
    }

    // Determine target coordinates (client branch with GPS, or centroid of boards with valid GPS)
    const primaryBranch = client.branches[0] || null;
    const validCoords = surfaces
      .map((s) => ({ lat: s.carrier.latitude, lng: s.carrier.longitude }))
      .filter(
        (c): c is { lat: number; lng: number } =>
          typeof c.lat === 'number' &&
          typeof c.lng === 'number' &&
          Number.isFinite(c.lat) &&
          Number.isFinite(c.lng) &&
          c.lat !== 0 &&
          c.lng !== 0
      );

    const avgLat =
      validCoords.length > 0
        ? validCoords.reduce((acc, c) => acc + c.lat, 0) / validCoords.length
        : 49.8346;
    const avgLng =
      validCoords.length > 0
        ? validCoords.reduce((acc, c) => acc + c.lng, 0) / validCoords.length
        : 18.282;

    const destNameFromSurface =
      surfaces.map((s) => s.destinationName?.trim()).find((d): d is string => Boolean(d)) || null;
    const targetName = destNameFromSurface || primaryBranch?.name || displayClientName;
    const targetAddress =
      primaryBranch?.street && primaryBranch?.city
        ? `${primaryBranch.street}, ${primaryBranch.city}`
        : client.billingStreet && client.billingCity
        ? `${client.billingStreet}, ${client.billingCity}`
        : citiesLabel;
    const targetLat = primaryBranch?.latitude ?? avgLat;
    const targetLng = primaryBranch?.longitude ?? avgLng;

    const orderNumber = existingOrder
      ? existingOrder.orderNumber
      : `ZAK-HIST-${String(++maxHistSeq).padStart(4, '0')}`;

    totalActiveHistoricalBoardsLinked += surfaces.length;

    if (dryRun) {
      if (existingOrder) updatedOrdersCount++;
      else createdOrdersCount++;
      orderSummaries.push({
        clientId: client.id,
        clientName: client.name,
        crmOrderId: existingOrder?.id || 'dry-run',
        navigationOrderId: existingOrder?.navigationOrder?.id || 'dry-run',
        orderNumber,
        clientOrderCode,
        activeBoardsCount: surfaces.length,
        cities,
        createdNewOrder: !existingOrder,
      });
      continue;
    }

    const savedIds = await prisma.$transaction(async (tx) => {
      const historicalNote =
        'Historická aktivní navigační zakázka (vzniklá před nasazením systému SeePoint OS, převedená z evidence aktivních navigačních tabulí). Zakázku můžete kdykoliv rozšířit o nové navigační tabule tlačítkem „Rozšířit tabule“.';

      let crmOrderId: string;
      if (!existingOrder) {
        const created = await tx.crmOrder.create({
          data: {
            organizationId,
            orderNumber,
            clientOrderCode,
            clientId: client.id,
            branchId: primaryBranch?.id || null,
            assignedUserId: client.assignedUserId || null,
            title: orderTitle,
            projectType: 'NAVIGATION',
            status: 'ACTIVE',
            dateFrom: minFrom,
            dateTo: maxTo,
            totalPrice: sumPrice > 0 ? sumPrice : null,
            billingMethod: 'HISTORICAL_CONTRACT',
            note: historicalNote,
          },
        });
        crmOrderId = created.id;
        createdOrdersCount++;
      } else {
        // Only refresh title/dates if no custom planned expansion points were added yet, or count ALL points
        const extraPlannedPoints =
          existingOrder.navigationOrder?.points.filter((pt) => pt.status !== 'INSTALLED').length || 0;
        const totalCount = surfaces.length + extraPlannedPoints;
        const totalWord =
          totalCount === 1
            ? '1 tabule'
            : totalCount >= 2 && totalCount <= 4
            ? `${totalCount} tabule`
            : `${totalCount} tabulí`;
        await tx.crmOrder.update({
          where: { id: existingOrder.id },
          data: {
            title: `Historická navigace – ${displayClientName} (${citiesLabel} · ${totalWord})`,
            dateFrom: existingOrder.dateFrom || minFrom,
            dateTo: existingOrder.dateTo || maxTo,
          },
        });
        crmOrderId = existingOrder.id;
        updatedOrdersCount++;
      }

      let navOrder = existingOrder?.navigationOrder || null;
      if (!navOrder) {
        navOrder = await tx.navigationOrder.create({
          data: {
            organizationId,
            crmOrderId,
            status: 'DOKONCENO',
            rentStart: minFrom,
            rentEnd: maxTo,
            targetName,
            targetAddress,
            targetLatitude: targetLat,
            targetLongitude: targetLng,
            targetNote: 'Historická aktivní navigace v provozu (před systémem SeePoint OS).',
            graphicsApprovedAt: now,
            productionReadyAt: now,
            installedAt: minFrom || now,
            qcStatus: 'APPROVED',
            qcApprovedAt: now,
          },
          include: {
            targets: true,
            points: true,
          },
        });
      }

      let primaryTarget = navOrder.targets[0] || null;
      if (!primaryTarget) {
        primaryTarget = await tx.navigationTarget.create({
          data: {
            organizationId,
            navigationOrderId: navOrder.id,
            clientBranchId: primaryBranch?.id || null,
            stableKey: randomUUID(),
            name: targetName,
            address: targetAddress,
            latitude: targetLat,
            longitude: targetLng,
            sortOrder: 0,
          },
        });
      }

      const existingPointBySurfaceId = new Map(
        navOrder.points
          .filter((p) => p.surfaceId)
          .map((p) => [p.surfaceId!, p])
      );
      const existingRealizationSurfaceIds = new Set(
        (existingOrder?.realizations || [])
          .map((r) => r.surfaceId)
          .filter((id): id is string => Boolean(id))
      );

      const pointsToCreate: Prisma.NavigationPointCreateManyInput[] = [];
      const realizationsToCreate: Prisma.CrmRealizationCreateManyInput[] = [];

      for (let idx = 0; idx < surfaces.length; idx++) {
        const s = surfaces[idx];
        const distMeters =
          s.distanceMeters ?? parseDistanceMeters(s.directionDescription || undefined) ?? null;
        const unitPriceNum = Number(s.price ?? s.occupancies[0]?.price ?? 0) || 0;
        const navType = mapMountingToNavigationType(s.carrier.mountingType);
        const arrowEnum = inferArrowDirectionEnum(s.directionDescription);
        const addressStr =
          [s.carrier.street || s.carrier.address, s.carrier.city].filter(Boolean).join(', ') ||
          s.carrier.city;

        if (!existingPointBySurfaceId.has(s.id)) {
          pointsToCreate.push({
            organizationId,
            navigationOrderId: navOrder.id,
            navigationTargetId: primaryTarget.id,
            carrierId: s.carrierId,
            surfaceId: s.id,
            stableKey: `hist-surf-${s.id}`,
            sortOrder: idx,
            routeOrder: idx,
            latitude: s.carrier.latitude || targetLat,
            longitude: s.carrier.longitude || targetLng,
            address: addressStr,
            label: s.name || s.carrier.name,
            navigationType: navType,
            variant: s.size || '670 × 900 mm',
            orientation: s.directionDescription || s.orientation || null,
            arrowDirection: s.directionDescription || null,
            arrowDirectionEnum: arrowEnum,
            pillarNumber: s.carrier.structureCode || null,
            pillarType: s.carrier.mountingType || null,
            calculatedDistanceMeters: distMeters,
            distanceValue: distMeters != null ? distMeters : null,
            distanceUnit: 'm',
            targetLatitude: targetLat,
            targetLongitude: targetLng,
            quantity: 1,
            unitPrice: unitPriceNum,
            subtotal: unitPriceNum,
            internalNote: s.note || null,
            status: 'INSTALLED',
            qcStatus: 'APPROVED',
          });
        }

        if (!existingRealizationSurfaceIds.has(s.id)) {
          realizationsToCreate.push({
            organizationId,
            crmOrderId,
            branchId: primaryBranch?.id || null,
            carrierId: s.carrierId,
            surfaceId: s.id,
            status: 'INSTALLED',
            actualDate: s.currentRentStart || null,
            note: s.directionDescription
              ? `Historická navigační tabule (${s.directionDescription})`
              : 'Historická navigační tabule v provozu',
          });
        }
      }

      if (pointsToCreate.length > 0) {
        await tx.navigationPoint.createMany({ data: pointsToCreate });
      }
      if (realizationsToCreate.length > 0) {
        await tx.crmRealization.createMany({ data: realizationsToCreate });
      }

      return { crmOrderId, navigationOrderId: navOrder.id };
    }, { timeout: 30_000 });

    orderSummaries.push({
      clientId: client.id,
      clientName: client.name,
      crmOrderId: savedIds.crmOrderId,
      navigationOrderId: savedIds.navigationOrderId,
      orderNumber,
      clientOrderCode,
      activeBoardsCount: surfaces.length,
      cities,
      createdNewOrder: !existingOrder,
    });
  }

  if (!dryRun && (createdOrdersCount > 0 || updatedOrdersCount > 0)) {
    await prisma.crmAuditLog
      .create({
        data: {
          organizationId,
          userId: actorUserId,
          userEmail: actorEmail || 'system@seepoint.cz',
          action: 'BACKFILL_HISTORICAL_NAVIGATION_ORDERS',
          entityType: 'NavigationOrder',
          entityId: organizationId,
          detailsJson: JSON.stringify({
            createdOrdersCount,
            updatedOrdersCount,
            totalActiveHistoricalBoardsLinked,
            deinstalledCleanedCount: deinstalledOccupiedIds.length,
          }),
        },
      })
      .catch(() => {});
  }

  return {
    organizationId,
    dryRun,
    deinstalledCleanedCount: deinstalledOccupiedIds.length,
    clientsProcessedCount: sortedGroups.length,
    createdOrdersCount,
    updatedOrdersCount,
    totalActiveHistoricalBoardsLinked,
    orders: orderSummaries,
  };
}
