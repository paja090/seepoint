import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { requireApiAccess, isApiDenied } from '@/lib/api-auth';
import { enterTenantContext } from '@/lib/tenant-context';
import { prisma } from '@/lib/db';
import { getNavigationOrderDetail } from '@/lib/navigation/navigation-service';
import { syncNavigationPointToCarrierAndSurface } from '@/lib/navigation/navigation-carrier-sync';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export type NewNavigationBoardInput = {
  label: string;
  city?: string | null;
  address?: string | null;
  pillarNumber?: string | null;
  mountingType?: 'LIGHT_POLE' | 'COLUMN' | 'TRACTION' | string | null;
  variant?: string | null;
  arrowDirection?: string | null;
  distanceMeters?: number | string | null;
  gpsOrMapInput?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  unitPrice?: number | string | null;
  productionPrice?: number | string | null;
  installationPrice?: number | string | null;
  framePrice?: number | string | null;
  note?: string | null;
  existingCarrierId?: string | null;
  existingSurfaceId?: string | null;
};

/**
 * Extracts GPS coordinates from either explicit lat/lng or a pasted Google Maps link / "lat, lng" string.
 */
function resolveBoardCoordinates(
  board: NewNavigationBoardInput,
  fallbackLat: number,
  fallbackLng: number
): { latitude: number; longitude: number } {
  const explicitLat =
    board.latitude !== undefined && board.latitude !== null && String(board.latitude).trim() !== ''
      ? Number(String(board.latitude).replace(',', '.'))
      : Number.NaN;
  const explicitLng =
    board.longitude !== undefined && board.longitude !== null && String(board.longitude).trim() !== ''
      ? Number(String(board.longitude).replace(',', '.'))
      : Number.NaN;

  if (
    Number.isFinite(explicitLat) &&
    Number.isFinite(explicitLng) &&
    Math.abs(explicitLat) <= 90 &&
    Math.abs(explicitLng) <= 180
  ) {
    return { latitude: explicitLat, longitude: explicitLng };
  }

  const raw = (board.gpsOrMapInput || '').trim();
  if (raw) {
    // 1. Google Maps !3dLAT!4dLNG pin coords
    const pinMatch = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(raw);
    if (pinMatch) {
      return { latitude: Number(pinMatch[1]), longitude: Number(pinMatch[2]) };
    }
    // 2. Google Maps /@LAT,LNG
    const atMatch = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(raw);
    if (atMatch) {
      return { latitude: Number(atMatch[1]), longitude: Number(atMatch[2]) };
    }
    // 3. Plain "49.8567, 18.2595" or "49.8567N 18.2595E"
    const pairMatch = /(-?\d{1,2}[.,]\d+)\s*[°NSEW,; ]+\s*(-?\d{1,3}[.,]\d+)/i.exec(raw);
    if (pairMatch) {
      const lat = Number(pairMatch[1].replace(',', '.'));
      const lng = Number(pairMatch[2].replace(',', '.'));
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return { latitude: lat, longitude: lng };
      }
    }
  }

  return {
    latitude: Number.isFinite(fallbackLat) && fallbackLat !== 0 ? fallbackLat : 49.8346,
    longitude: Number.isFinite(fallbackLng) && fallbackLng !== 0 ? fallbackLng : 18.282,
  };
}

function mapMountingLabel(mountingType?: string | null): string {
  const m = (mountingType || '').toUpperCase();
  if (m === 'COLUMN' || m.includes('SLOUPEK')) return 'Samostatný sloupek';
  if (m === 'TRACTION' || m.includes('TRAKC')) return 'Trakční vedení';
  return 'Sloup VO';
}

function mapArrowEnum(
  arrow?: string | null
): 'STRAIGHT' | 'LEFT' | 'RIGHT' | 'STRAIGHT_LEFT' | 'STRAIGHT_RIGHT' {
  const norm = (arrow || '').toLowerCase();
  const hasLeft = norm.includes('left') || norm.includes('vlevo') || norm.includes('doleva');
  const hasRight = norm.includes('right') || norm.includes('vpravo') || norm.includes('doprava');
  const hasStraight = norm.includes('straight') || norm.includes('rovn');
  if (hasStraight && hasLeft) return 'STRAIGHT_LEFT';
  if (hasStraight && hasRight) return 'STRAIGHT_RIGHT';
  if (hasLeft) return 'LEFT';
  if (hasRight) return 'RIGHT';
  return 'STRAIGHT';
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authResult = await requireApiAccess(['offers', 'navigationProjects', 'clients'], 'navigation');
  if (isApiDenied(authResult)) return authResult;
  const user = authResult;
  if (!user.organizationId) {
    return NextResponse.json({ error: 'Uživatel nemá aktivní organizaci.' }, { status: 403 });
  }

  const organizationId = user.organizationId;
  enterTenantContext({ organizationId, userId: user.id, source: 'session' });

  const navigationOrderId = (await params).id;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      boards?: NewNavigationBoardInput[];
      switchToActiveWorkflow?: boolean;
    };

    const rawBoards = Array.isArray(body.boards) ? body.boards : [];
    const validBoards = rawBoards.filter((b) => b && typeof b.label === 'string' && b.label.trim().length > 0);

    if (validBoards.length === 0) {
      return NextResponse.json(
        { error: 'Zadejte alespoň jednu novou navigační tabuli (název / pozici).' },
        { status: 400 }
      );
    }

    const navOrder = await prisma.navigationOrder.findFirst({
      where: { id: navigationOrderId, organizationId },
      include: {
        crmOrder: {
          include: {
            client: { select: { id: true, name: true, tradingName: true } },
          },
        },
        targets: { orderBy: { sortOrder: 'asc' } },
        points: { orderBy: { sortOrder: 'asc' } },
      },
    });

    if (!navOrder) {
      return NextResponse.json({ error: 'Navigační zakázka nebyla nalezena.' }, { status: 404 });
    }

    if (
      user.role === 'SALES' &&
      navOrder.crmOrder.assignedUserId &&
      navOrder.crmOrder.assignedUserId !== user.id
    ) {
      return NextResponse.json(
        { error: 'K úpravě této navigační zakázky nemáte oprávnění.' },
        { status: 403 }
      );
    }

    const switchToActive = body.switchToActiveWorkflow !== false;

    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      let primaryTarget = navOrder.targets[0] || null;
      if (!primaryTarget) {
        primaryTarget = await tx.navigationTarget.create({
          data: {
            organizationId,
            navigationOrderId: navOrder.id,
            stableKey: randomUUID(),
            name: navOrder.targetName,
            address: navOrder.targetAddress,
            latitude: navOrder.targetLatitude || 49.8346,
            longitude: navOrder.targetLongitude || 18.282,
            sortOrder: 0,
          },
        });
      }

      let nextSortOrder = navOrder.points.length;
      let addedSubtotal = 0;

      for (const b of validBoards) {
        const cleanLabel = b.label.trim();
        const city = (b.city || '').trim() || 'Ostrava';
        const address = [b.address?.trim(), city].filter(Boolean).join(', ');
        const pillarNumber = b.pillarNumber?.trim() || null;
        const navType = mapMountingLabel(b.mountingType);
        const variant = b.variant?.trim() || '670 × 900 mm';
        const arrowDir = b.arrowDirection?.trim() || 'Rovně';
        const arrowEnum = mapArrowEnum(arrowDir);
        const distNum =
          b.distanceMeters !== undefined && b.distanceMeters !== null && String(b.distanceMeters).trim() !== ''
            ? Math.max(0, Math.round(Number(String(b.distanceMeters).replace(',', '.'))))
            : null;

        const coords = resolveBoardCoordinates(
          b,
          navOrder.targetLatitude || 49.8346,
          navOrder.targetLongitude || 18.282
        );

        const unitPrice = Math.max(0, Number(String(b.unitPrice ?? 0).replace(/\s+/g, '').replace(',', '.')) || 0);
        const productionPrice = Math.max(
          0,
          Number(String(b.productionPrice ?? 0).replace(/\s+/g, '').replace(',', '.')) || 0
        );
        const installationPrice = Math.max(
          0,
          Number(String(b.installationPrice ?? 0).replace(/\s+/g, '').replace(',', '.')) || 0
        );
        const framePrice = Math.max(
          0,
          Number(String(b.framePrice ?? 0).replace(/\s+/g, '').replace(',', '.')) || 0
        );
        const pointSubtotal = unitPrice + productionPrice + installationPrice + framePrice;
        addedSubtotal += pointSubtotal;

        const stableKey = randomUUID();

        const carrierSync = await syncNavigationPointToCarrierAndSurface(
          tx,
          {
            stableKey,
            carrierId: b.existingCarrierId || null,
            surfaceId: b.existingSurfaceId || null,
            label: cleanLabel,
            latitude: coords.latitude,
            longitude: coords.longitude,
            address,
            pillarNumber,
            pillarType: b.mountingType || 'LIGHT_POLE',
            navigationType: navType,
            variant,
            arrowDirection: distNum ? `${distNum} m ${arrowDir.toLowerCase()}` : arrowDir,
            calculatedDistanceMeters: distNum,
            targetName: navOrder.targetName,
            targetAddress: navOrder.targetAddress,
          },
          {
            organizationId,
            clientId: navOrder.crmOrder.clientId,
            targetName: navOrder.targetName,
            city,
            rentStart: navOrder.rentStart,
            rentEnd: navOrder.rentEnd,
          }
        );

        await tx.navigationPoint.create({
          data: {
            organizationId,
            navigationOrderId: navOrder.id,
            navigationTargetId: primaryTarget.id,
            carrierId: carrierSync.carrierId,
            surfaceId: carrierSync.surfaceId,
            stableKey,
            sortOrder: nextSortOrder,
            routeOrder: nextSortOrder,
            latitude: coords.latitude,
            longitude: coords.longitude,
            address,
            label: cleanLabel,
            navigationType: navType,
            variant,
            orientation: distNum ? `${distNum} m · ${arrowDir}` : arrowDir,
            arrowDirection: arrowDir,
            arrowDirectionEnum: arrowEnum,
            pillarNumber,
            pillarType: b.mountingType || 'LIGHT_POLE',
            calculatedDistanceMeters: distNum,
            distanceValue: distNum,
            distanceUnit: 'm',
            targetLatitude: navOrder.targetLatitude || coords.latitude,
            targetLongitude: navOrder.targetLongitude || coords.longitude,
            quantity: 1,
            unitPrice,
            productionPrice,
            installationPrice,
            framePrice,
            subtotal: pointSubtotal,
            internalNote: b.note?.trim()
              ? `Rozšíření navigace: ${b.note.trim()}`
              : 'Rozšíření navigace – nově přidaná tabule',
            status: 'PLANNED',
            qcStatus: 'PENDING',
          },
        });

        await tx.crmRealization.create({
          data: {
            organizationId,
            crmOrderId: navOrder.crmOrderId,
            branchId: navOrder.crmOrder.branchId || null,
            carrierId: carrierSync.carrierId,
            surfaceId: carrierSync.surfaceId,
            status: 'WAITING_FOR_MATERIALS',
            note: `Rozšíření navigace: ${cleanLabel}${pillarNumber ? ` (sloup ${pillarNumber})` : ''}`,
          },
        });

        nextSortOrder++;
      }

      // Update CrmOrder totalPrice & board count in title if present
      const prevTotal = Number(navOrder.crmOrder.totalPrice ?? 0) || 0;
      const nextTotal = prevTotal + addedSubtotal;
      const totalBoardsCount = navOrder.points.length + validBoards.length;
      const boardsWord =
        totalBoardsCount === 1
          ? '1 tabule'
          : totalBoardsCount >= 2 && totalBoardsCount <= 4
          ? `${totalBoardsCount} tabule`
          : `${totalBoardsCount} tabulí`;

      const updatedTitle = navOrder.crmOrder.title.replace(
        /\d+\s+tabul(e|í)/i,
        boardsWord
      );

      await tx.crmOrder.update({
        where: { id: navOrder.crmOrderId },
        data: {
          title: updatedTitle,
          totalPrice: nextTotal > 0 ? nextTotal : navOrder.crmOrder.totalPrice,
          status: switchToActive ? 'IN_REALIZATION' : navOrder.crmOrder.status,
        },
      });

      if (switchToActive && ['DOKONCENO', 'FAKTUROVANO'].includes(navOrder.status)) {
        await tx.navigationOrder.update({
          where: { id: navOrder.id },
          data: {
            status: 'GRAFICKE_PODKLADY',
            blockStatus: 'CEKA_NA_GRAFIKU',
          },
        });
      }

      await tx.crmAuditLog.create({
        data: {
          organizationId,
          userId: user.id,
          userEmail: user.email,
          action: 'EXPAND_NAVIGATION_ORDER_BOARDS',
          entityType: 'NavigationOrder',
          entityId: navOrder.id,
          detailsJson: JSON.stringify({
            orderNumber: navOrder.crmOrder.orderNumber,
            addedBoardsCount: validBoards.length,
            addedLabels: validBoards.map((b) => b.label.trim()),
            addedSubtotal,
            switchToActive,
          }),
        },
      });
    }, { timeout: 25_000 });

    const updatedOrder = await getNavigationOrderDetail(navigationOrderId, user);

    return NextResponse.json({
      success: true,
      addedCount: validBoards.length,
      order: updatedOrder,
      message: `Zakázka byla úspěšně rozšířena o ${validBoards.length} ${
        validBoards.length === 1 ? 'novou navigační tabuli' : validBoards.length <= 4 ? 'nové navigační tabule' : 'nových navigačních tabulí'
      }.`,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Nepodařilo se přidat nové navigační tabule do zakázky.',
      },
      { status: 500 }
    );
  }
}
