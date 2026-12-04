import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { enterTenantContext, runWithTenantContext } from '@/lib/tenant-context';
import { loadSharedSurfaceMap } from '@/lib/surface-maps/shared-map';
import { readStoredPhoto } from '@/lib/storage/photo-storage';
import { generateWebpThumbnail, getCachedThumbnail } from '@/lib/storage/thumbnail-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string; photoId: string }> }
) {
  try {
    const { token, photoId } = await params;
    const loaded = await loadSharedSurfaceMap(token);
    if (!loaded) {
      return NextResponse.json({ error: 'Sdílená mapa nebyla nalezena.' }, { status: 404 });
    }

    const { organizationId, map } = loaded;
    enterTenantContext({ organizationId, source: 'public-token' });

    const allowed = await runWithTenantContext(
      { organizationId, source: 'public-token' },
      async () => {
        // Resolve carrierIds of selected surfaces so neutral carrier photos also work
        const selectedSurfaces =
          map.surfaceIds.length > 0
            ? await prisma.advertisingSurface.findMany({
                where: { id: { in: map.surfaceIds }, organizationId },
                select: { id: true, carrierId: true },
              })
            : [];

        const allowedSurfaceIds = new Set(selectedSurfaces.map((s) => s.id));
        const allowedCarrierIds = new Set([
          ...map.carrierIds,
          ...selectedSurfaces.map((s) => s.carrierId),
        ]);

        const photoMeta = await prisma.photo.findFirst({
          where: {
            id: photoId,
            organizationId,
            isPrivate: false,
          },
          select: {
            id: true,
            surfaceId: true,
            carrierId: true,
          },
        });

        if (!photoMeta) return false;
        if (photoMeta.surfaceId && allowedSurfaceIds.has(photoMeta.surfaceId)) return true;
        if (
          photoMeta.carrierId &&
          allowedCarrierIds.has(photoMeta.carrierId) &&
          (!photoMeta.surfaceId || allowedSurfaceIds.has(photoMeta.surfaceId))
        ) {
          return true;
        }
        return false;
      }
    );

    if (!allowed) {
      return NextResponse.json({ error: 'Fotografie není dostupná.' }, { status: 404 });
    }

    const urlObj = new URL(request.url);
    const isThumbnail = urlObj.searchParams.get('thumbnail') === '1';
    const cacheKey = `photo:${photoId}`;

    if (isThumbnail) {
      const cachedThumb = getCachedThumbnail(cacheKey);
      if (cachedThumb) {
        return new Response(new Uint8Array(cachedThumb), {
          status: 200,
          headers: {
            'Content-Type': 'image/webp',
            'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
    }

    const photo = await runWithTenantContext(
      { organizationId, source: 'public-token' },
      () =>
        prisma.photo.findFirst({
          where: {
            id: photoId,
            organizationId,
            isPrivate: false,
          },
        })
    );

    if (!photo) {
      return NextResponse.json({ error: 'Fotografie nebyla nalezena.' }, { status: 404 });
    }

    const file = await readStoredPhoto(photo);
    if (!file) {
      return NextResponse.json({ error: 'Soubor fotografie není dostupný.' }, { status: 404 });
    }

    if (isThumbnail) {
      let inputBuffer: Buffer | null = null;
      if (file.body) {
        if (Buffer.isBuffer(file.body)) {
          inputBuffer = file.body;
        } else if (file.body instanceof ArrayBuffer) {
          inputBuffer = Buffer.from(file.body);
        } else if (file.body instanceof Uint8Array) {
          inputBuffer = Buffer.from(file.body);
        } else {
          const ab = await new Response(file.body as BodyInit).arrayBuffer();
          inputBuffer = Buffer.from(ab);
        }
      } else if (file.redirectUrl) {
        try {
          const remoteRes = await fetch(file.redirectUrl, { cache: 'no-store' });
          if (remoteRes.ok) {
            inputBuffer = Buffer.from(await remoteRes.arrayBuffer());
          }
        } catch {
          // ignore thumbnail remote fetch failure and fall back below
        }
      }

      if (inputBuffer) {
        try {
          const resized = await generateWebpThumbnail(cacheKey, inputBuffer);
          return new Response(new Uint8Array(resized), {
            status: 200,
            headers: {
              'Content-Type': 'image/webp',
              'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
              'X-Content-Type-Options': 'nosniff',
            },
          });
        } catch {
          // fall back to original image
        }
      }
    }

    if (file.redirectUrl) {
      return NextResponse.redirect(file.redirectUrl, 307);
    }

    const contentType = file.contentType || photo.mimeType || 'image/jpeg';
    return new Response(file.body, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('[client surface map photo] Failed serving photo:', error);
    return NextResponse.json({ error: 'Chyba při načítání fotografie.' }, { status: 500 });
  }
}
