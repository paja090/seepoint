import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { runWithTenantContext } from '@/lib/tenant-context';
import { createSharedSurfaceMap } from '@/lib/surface-maps/shared-map';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user || !['ADMIN', 'MANAGER', 'SALES'].includes(user.role)) {
      return NextResponse.json({ error: 'Nemáte oprávnění vytvářet sdílené mapy ploch.' }, { status: 403 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      title?: string;
      note?: string;
      surfaceIds?: unknown[];
      carrierIds?: unknown[];
      showPrices?: boolean;
      showOccupancy?: boolean;
    };

    const rawSurfaceIds = Array.isArray(body.surfaceIds)
      ? body.surfaceIds.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
      : [];
    const rawCarrierIds = Array.isArray(body.carrierIds)
      ? body.carrierIds.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
      : [];

    if (rawSurfaceIds.length === 0 && rawCarrierIds.length === 0) {
      return NextResponse.json(
        { error: 'Vyberte alespoň jednu reklamní plochu nebo nosič.' },
        { status: 400 }
      );
    }

    // Verify ownership within tenant context
    const { validSurfaceIds, validCarrierIds } = await runWithTenantContext(
      { organizationId: user.organizationId, userId: user.id, source: 'session' },
      async () => {
        const [surfaces, carriers] = await Promise.all([
          rawSurfaceIds.length > 0
            ? prisma.advertisingSurface.findMany({
                where: { id: { in: rawSurfaceIds }, organizationId: user.organizationId },
                select: { id: true, carrierId: true },
              })
            : Promise.resolve([]),
          rawCarrierIds.length > 0
            ? prisma.advertisingCarrier.findMany({
                where: { id: { in: rawCarrierIds }, organizationId: user.organizationId },
                select: { id: true },
              })
            : Promise.resolve([]),
        ]);

        // Some basket entries store carrier.id as fallback id when carrier has 0 surfaces
        const matchedSurfaceSet = new Set(surfaces.map((s) => s.id));
        const unmatchedIds = rawSurfaceIds.filter((id) => !matchedSurfaceSet.has(id));
        const fallbackCarriers =
          unmatchedIds.length > 0
            ? await prisma.advertisingCarrier.findMany({
                where: { id: { in: unmatchedIds }, organizationId: user.organizationId },
                select: { id: true },
              })
            : [];

        return {
          validSurfaceIds: surfaces.map((s) => s.id),
          validCarrierIds: Array.from(
            new Set([...carriers.map((c) => c.id), ...fallbackCarriers.map((c) => c.id)])
          ),
        };
      }
    );

    if (validSurfaceIds.length === 0 && validCarrierIds.length === 0) {
      return NextResponse.json(
        { error: 'Žádná z vybraných ploch nebyla nalezena ve vaší organizaci.' },
        { status: 404 }
      );
    }

    const result = await createSharedSurfaceMap({
      organizationId: user.organizationId,
      title: body.title,
      note: body.note,
      surfaceIds: validSurfaceIds,
      carrierIds: validCarrierIds,
      showPrices: Boolean(body.showPrices),
      showOccupancy: Boolean(body.showOccupancy),
      createdByUserId: user.id,
    });

    return NextResponse.json(
      {
        ok: true,
        token: result.token,
        publicUrl: result.publicUrl,
        map: result.map,
      },
      { status: 201 }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Nepodařilo se vytvořit sdílenou mapu.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
