import { prisma } from '@/lib/db';

export interface ExistingInstalledMapBoard {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
  address: string | null;
  city: string | null;
  pillarNumber: string | null;
  carrierCode: string | null;
  orientation: string | null;
  status: string;
  orderNumber: string | null;
  navigationOrderId: string | null;
}

export interface ClientNavigationExpansionContext {
  navigationOrderId: string;
  orderNumber: string;
  clientId: string;
  clientName: string;
  city: string;
  targetName: string;
  targetAddress: string | null;
  targetLatitude: number;
  targetLongitude: number;
  existingBoards: ExistingInstalledMapBoard[];
}

function isValidGps(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) > 0.01 &&
    Math.abs(lng) > 0.01 &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

/**
 * Loads all currently active / hanging navigation boards for a client (and/or specific navigationOrderId),
 * deduplicated across NavigationOrders and active NAVIGATION_SIGN AdvertisingSurfaces.
 */
export async function getClientExistingNavigationBoards(params: {
  organizationId: string;
  clientId?: string | null;
  expandOrderId?: string | null;
}): Promise<{
  clientId: string | null;
  clientName: string | null;
  expansionContext: ClientNavigationExpansionContext | null;
  existingBoards: ExistingInstalledMapBoard[];
}> {
  const { organizationId, expandOrderId } = params;
  let resolvedClientId = params.clientId?.trim() || null;

  let focusedOrder = null;
  if (expandOrderId) {
    focusedOrder = await prisma.navigationOrder.findFirst({
      where: { id: expandOrderId, organizationId },
      include: {
        crmOrder: {
          include: {
            client: { select: { id: true, name: true, tradingName: true, billingCity: true } },
          },
        },
        points: {
          where: { status: { notIn: ['REMOVED', 'CANCELLED'] } },
          orderBy: { sortOrder: 'asc' },
          include: {
            carrier: {
              select: {
                id: true,
                code: true,
                city: true,
                street: true,
                address: true,
                latitude: true,
                longitude: true,
              },
            },
            surface: { select: { id: true, status: true } },
          },
        },
      },
    });
    if (focusedOrder && !resolvedClientId) {
      resolvedClientId = focusedOrder.crmOrder.clientId;
    }
  }

  if (!resolvedClientId) {
    return {
      clientId: null,
      clientName: null,
      expansionContext: null,
      existingBoards: [],
    };
  }

  const [client, clientNavOrders, directNavSurfaces] = await Promise.all([
    prisma.client.findFirst({
      where: { id: resolvedClientId, organizationId },
      select: {
        id: true,
        name: true,
        tradingName: true,
        billingStreet: true,
        billingCity: true,
      },
    }),
    prisma.navigationOrder.findMany({
      where: {
        organizationId,
        crmOrder: {
          clientId: resolvedClientId,
          status: { not: 'CANCELLED' },
        },
      },
      orderBy: { createdAt: 'desc' },
      include: {
        crmOrder: { select: { id: true, orderNumber: true, status: true } },
        points: {
          where: { status: { notIn: ['REMOVED', 'CANCELLED'] } },
          orderBy: { sortOrder: 'asc' },
          include: {
            carrier: {
              select: {
                id: true,
                code: true,
                city: true,
                street: true,
                address: true,
                latitude: true,
                longitude: true,
              },
            },
            surface: { select: { id: true, status: true } },
          },
        },
      },
    }),
    prisma.advertisingSurface.findMany({
      where: {
        organizationId,
        currentClientId: resolvedClientId,
        status: { not: 'OUT_OF_SERVICE' },
        OR: [
          { mediaType: 'NAVIGATION_SIGN' },
          { carrier: { type: 'NAVIGATION' } },
        ],
      },
      include: {
        carrier: {
          select: {
            id: true,
            code: true,
            name: true,
            city: true,
            street: true,
            address: true,
            latitude: true,
            longitude: true,
            placementDescription: true,
          },
        },
      },
    }),
  ]);

  if (!client) {
    return {
      clientId: resolvedClientId,
      clientName: null,
      expansionContext: null,
      existingBoards: [],
    };
  }

  const boards: ExistingInstalledMapBoard[] = [];
  const seenSurfaceIds = new Set<string>();
  const seenCarrierIds = new Set<string>();
  const seenCoordKeys = new Set<string>();

  // Put focusedOrder first if provided so ordering matches that order
  const orderedNavOrders = focusedOrder
    ? [focusedOrder, ...clientNavOrders.filter((o) => o.id !== focusedOrder.id)]
    : clientNavOrders;

  for (const navOrd of orderedNavOrders) {
    for (const pt of navOrd.points) {
      const lat = isValidGps(pt.latitude, pt.longitude)
        ? pt.latitude
        : isValidGps(pt.carrier?.latitude, pt.carrier?.longitude)
        ? (pt.carrier!.latitude as number)
        : null;
      const lng = isValidGps(pt.latitude, pt.longitude)
        ? pt.longitude
        : isValidGps(pt.carrier?.latitude, pt.carrier?.longitude)
        ? (pt.carrier!.longitude as number)
        : null;

      if (lat === null || lng === null) continue;

      if (pt.surfaceId && seenSurfaceIds.has(pt.surfaceId)) continue;
      const coordKey = `${lat.toFixed(5)}:${lng.toFixed(5)}:${(pt.label || '').trim().toLowerCase()}`;
      if (seenCoordKeys.has(coordKey)) continue;

      if (pt.surfaceId) seenSurfaceIds.add(pt.surfaceId);
      if (pt.carrierId) seenCarrierIds.add(pt.carrierId);
      seenCoordKeys.add(coordKey);

      boards.push({
        id: pt.id,
        label: pt.label || (pt.pillarNumber ? `Sloup VO ${pt.pillarNumber}` : 'Navigační tabule'),
        latitude: lat,
        longitude: lng,
        address: pt.address || pt.carrier?.address || pt.carrier?.street || null,
        city: pt.carrier?.city || client.billingCity || 'Ostrava',
        pillarNumber: pt.pillarNumber || null,
        carrierCode: pt.carrier?.code || null,
        orientation: pt.orientation || pt.arrowDirection || null,
        status: pt.status,
        orderNumber: navOrd.crmOrder.orderNumber,
        navigationOrderId: navOrd.id,
      });
    }
  }

  // Fallback: any active NAVIGATION_SIGN AdvertisingSurface not yet in a NavigationOrder point
  for (const surf of directNavSurfaces) {
    if (seenSurfaceIds.has(surf.id)) continue;
    if (surf.carrierId && seenCarrierIds.has(surf.carrierId)) continue;

    const lat = surf.carrier?.latitude ?? null;
    const lng = surf.carrier?.longitude ?? null;
    if (!isValidGps(lat, lng)) continue;

    const label = surf.carrier?.name || surf.name || 'Navigační tabule';
    const coordKey = `${(lat as number).toFixed(5)}:${(lng as number).toFixed(5)}:${label.trim().toLowerCase()}`;
    if (seenCoordKeys.has(coordKey)) continue;

    seenSurfaceIds.add(surf.id);
    if (surf.carrierId) seenCarrierIds.add(surf.carrierId);
    seenCoordKeys.add(coordKey);

    boards.push({
      id: `surf-${surf.id}`,
      label,
      latitude: lat as number,
      longitude: lng as number,
      address: surf.carrier?.address || surf.carrier?.street || null,
      city: surf.carrier?.city || client.billingCity || 'Ostrava',
      pillarNumber: null,
      carrierCode: surf.carrier?.code || null,
      orientation: surf.carrier?.placementDescription || null,
      status: 'INSTALLED',
      orderNumber: null,
      navigationOrderId: null,
    });
  }

  const primaryOrder = focusedOrder || orderedNavOrders[0] || null;
  const clientDisplayName = client.tradingName || client.name;

  if (!primaryOrder && boards.length === 0) {
    return {
      clientId: client.id,
      clientName: clientDisplayName,
      expansionContext: null,
      existingBoards: [],
    };
  }

  const detectedCity =
    boards.map((b) => b.city).find((c): c is string => Boolean(c)) ||
    client.billingCity ||
    'Ostrava';

  // Compute centroid fallback if primaryOrder target coords are missing/zero
  const avgLat =
    boards.length > 0
      ? boards.reduce((sum, b) => sum + b.latitude, 0) / boards.length
      : 49.8346;
  const avgLng =
    boards.length > 0
      ? boards.reduce((sum, b) => sum + b.longitude, 0) / boards.length
      : 18.282;

  const targetLat =
    primaryOrder && isValidGps(primaryOrder.targetLatitude, primaryOrder.targetLongitude)
      ? primaryOrder.targetLatitude
      : avgLat;
  const targetLng =
    primaryOrder && isValidGps(primaryOrder.targetLatitude, primaryOrder.targetLongitude)
      ? primaryOrder.targetLongitude
      : avgLng;

  const expansionContext: ClientNavigationExpansionContext = {
    navigationOrderId: primaryOrder?.id || '',
    orderNumber: primaryOrder?.crmOrder.orderNumber || 'STÁVAJÍCÍ-NAV',
    clientId: client.id,
    clientName: clientDisplayName,
    city: detectedCity,
    targetName: primaryOrder?.targetName || clientDisplayName,
    targetAddress:
      primaryOrder?.targetAddress ||
      [client.billingStreet, client.billingCity].filter(Boolean).join(', ') ||
      detectedCity,
    targetLatitude: targetLat,
    targetLongitude: targetLng,
    existingBoards: boards,
  };

  return {
    clientId: client.id,
    clientName: clientDisplayName,
    expansionContext,
    existingBoards: boards,
  };
}
