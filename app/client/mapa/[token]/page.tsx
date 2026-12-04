import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import { mediaTypeLabel, carrierTypeLabel } from '@/lib/carrier-filters';
import { runWithTenantContext } from '@/lib/tenant-context';
import { loadSharedSurfaceMap } from '@/lib/surface-maps/shared-map';
import {
  PublicSurfaceMapView,
  type PublicSurfaceMapItem,
} from '@/components/surface-maps/PublicSurfaceMapView';

export const dynamic = 'force-dynamic';

export default async function PublicSurfaceMapPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const loaded = await loadSharedSurfaceMap(token);
  if (!loaded) notFound();

  const { organizationId, organizationName, map } = loaded;

  const { surfaces, standaloneCarriers } = await runWithTenantContext(
    { organizationId, source: 'public-token' },
    async () => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const fetchedSurfaces =
        map.surfaceIds.length > 0
          ? await prisma.advertisingSurface.findMany({
              where: {
                id: { in: map.surfaceIds },
                organizationId,
              },
              include: {
                carrier: {
                  include: {
                    photos: {
                      where: { organizationId, isPrivate: false },
                      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }],
                      take: 2,
                      select: { id: true, capturedLatitude: true, capturedLongitude: true },
                    },
                  },
                },
                photos: {
                  where: { organizationId, isPrivate: false },
                  orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }],
                  take: 2,
                  select: { id: true, capturedLatitude: true, capturedLongitude: true },
                },
                occupancies: {
                  where: {
                    organizationId,
                    status: { in: ['OCCUPIED', 'RESERVED'] },
                    dateTo: { gte: today },
                  },
                  orderBy: { dateTo: 'asc' },
                  take: 1,
                  select: { id: true, status: true, dateFrom: true, dateTo: true },
                },
              },
            })
          : [];

      const coveredCarrierIds = new Set(fetchedSurfaces.map((s) => s.carrierId));
      const remainingCarrierIds = map.carrierIds.filter((cid) => !coveredCarrierIds.has(cid));

      const fetchedCarriers =
        remainingCarrierIds.length > 0
          ? await prisma.advertisingCarrier.findMany({
              where: {
                id: { in: remainingCarrierIds },
                organizationId,
              },
              include: {
                surfaces: {
                  where: { organizationId },
                  take: 1,
                },
                photos: {
                  where: { organizationId, isPrivate: false },
                  orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }],
                  take: 2,
                  select: { id: true, capturedLatitude: true, capturedLongitude: true },
                },
              },
            })
          : [];

      return { surfaces: fetchedSurfaces, standaloneCarriers: fetchedCarriers };
    }
  );

  // Keep user's original selection order
  const surfaceOrder = new Map(map.surfaceIds.map((id, idx) => [id, idx]));
  const sortedSurfaces = [...surfaces].sort(
    (a, b) => (surfaceOrder.get(a.id) ?? 9999) - (surfaceOrder.get(b.id) ?? 9999)
  );

  const items: PublicSurfaceMapItem[] = [];

  for (const s of sortedSurfaces) {
    const chosenPhoto = s.photos[0] || s.carrier.photos[0] || null;
    const carrierLat =
      s.carrier.latitude != null && Number(s.carrier.latitude) !== 0
        ? Number(s.carrier.latitude)
        : chosenPhoto?.capturedLatitude != null && Number(chosenPhoto.capturedLatitude) !== 0
        ? Number(chosenPhoto.capturedLatitude)
        : null;
    const carrierLng =
      s.carrier.longitude != null && Number(s.carrier.longitude) !== 0
        ? Number(s.carrier.longitude)
        : chosenPhoto?.capturedLongitude != null && Number(chosenPhoto.capturedLongitude) !== 0
        ? Number(chosenPhoto.capturedLongitude)
        : null;

    const dims = s.size || null;

    const activeOcc = s.occupancies[0] || null;
    const isAvailable = !activeOcc && s.status !== 'OUT_OF_SERVICE';
    const occupancyStatusLabel =
      s.status === 'OUT_OF_SERVICE'
        ? 'Mimo provoz'
        : activeOcc
        ? `Obsazeno do ${new Date(activeOcc.dateTo).toLocaleDateString('cs-CZ')}`
        : 'Volné';

    const priceNum = s.price != null && Number(s.price) > 0 ? Number(s.price) : null;

    items.push({
      id: s.id,
      code: s.carrier.code,
      surfaceName: s.name || s.carrier.name,
      carrierName: s.carrier.name,
      mediaTypeLabel: mediaTypeLabel(s.mediaType),
      dimensionsLabel: dims,
      directionLabel: s.directionDescription || s.orientation || null,
      city: s.carrier.city || '',
      address: [s.carrier.street || s.carrier.address, s.carrier.locality]
        .filter(Boolean)
        .join(', ') || null,
      latitude: carrierLat,
      longitude: carrierLng,
      photoUrl: chosenPhoto
        ? `/api/client/mapa/${encodeURIComponent(token)}/photos/${encodeURIComponent(chosenPhoto.id)}`
        : null,
      priceMonthly: priceNum,
      occupancyStatusLabel,
      isAvailable,
    });
  }

  for (const c of standaloneCarriers) {
    const chosenPhoto = c.photos[0] || null;
    const lat =
      c.latitude != null && Number(c.latitude) !== 0
        ? Number(c.latitude)
        : chosenPhoto?.capturedLatitude != null && Number(chosenPhoto.capturedLatitude) !== 0
        ? Number(chosenPhoto.capturedLatitude)
        : null;
    const lng =
      c.longitude != null && Number(c.longitude) !== 0
        ? Number(c.longitude)
        : chosenPhoto?.capturedLongitude != null && Number(chosenPhoto.capturedLongitude) !== 0
        ? Number(chosenPhoto.capturedLongitude)
        : null;

    const firstSurface = c.surfaces[0] || null;
    items.push({
      id: c.id,
      code: c.code,
      surfaceName: firstSurface?.name || c.name,
      carrierName: c.name,
      mediaTypeLabel: firstSurface ? mediaTypeLabel(firstSurface.mediaType) : carrierTypeLabel(c.type),
      dimensionsLabel: firstSurface?.size || null,
      directionLabel: firstSurface?.directionDescription || firstSurface?.orientation || null,
      city: c.city || '',
      address: [c.street || c.address, c.locality].filter(Boolean).join(', ') || null,
      latitude: lat,
      longitude: lng,
      photoUrl: chosenPhoto
        ? `/api/client/mapa/${encodeURIComponent(token)}/photos/${encodeURIComponent(chosenPhoto.id)}`
        : null,
      priceMonthly:
        firstSurface?.price != null && Number(firstSurface.price) > 0
          ? Number(firstSurface.price)
          : null,
      occupancyStatusLabel: c.status === 'ACTIVE' ? 'Aktivní' : null,
      isAvailable: c.status === 'ACTIVE',
    });
  }

  return (
    <PublicSurfaceMapView
      organizationName={organizationName}
      title={map.title}
      note={map.note}
      createdAt={map.createdAt}
      showPrices={map.showPrices}
      showOccupancy={map.showOccupancy}
      items={items}
    />
  );
}
