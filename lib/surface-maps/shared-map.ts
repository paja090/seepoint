import * as crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';

export interface SharedSurfaceMapDefinition {
  id: string;
  title: string;
  note: string | null;
  surfaceIds: string[];
  carrierIds: string[];
  showPrices: boolean;
  showOccupancy: boolean;
  createdAt: string;
  createdByUserId?: string | null;
}

function getSecret(): string {
  return (
    process.env.NEXTAUTH_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.CRON_SECRET ||
    'seepoint-surface-map-salt-2026'
  );
}

function getCandidateSecrets(): string[] {
  const list = [
    process.env.NEXTAUTH_SECRET,
    process.env.AUTH_SECRET,
    process.env.CRON_SECRET,
    'seepoint-surface-map-salt-2026',
  ].filter(Boolean) as string[];
  return Array.from(new Set(list));
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function getSurfaceMapSignature(
  organizationId: string,
  mapId: string,
  secret = getSecret()
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`surface-map:${organizationId}:${mapId}`)
    .digest('hex')
    .slice(0, 32);
}

/**
 * Builds public share token: smap.<organizationId>.<mapId>.<signature>
 */
export function buildSurfaceMapToken(organizationId: string, mapId: string): string {
  const sig = getSurfaceMapSignature(organizationId, mapId);
  return `smap.${organizationId}.${mapId}.${sig}`;
}

/**
 * Verifies a public surface map token and extracts { organizationId, mapId }.
 */
export function verifySurfaceMapToken(
  token: string
): { organizationId: string; mapId: string } | null {
  if (!token || typeof token !== 'string' || !token.startsWith('smap.')) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 4) return null;
  const [, organizationId, mapId, signature] = parts;
  if (!organizationId || !mapId || !signature) return null;
  if (!/^[a-z0-9_-]{3,80}$/i.test(organizationId)) return null;
  if (!/^[a-z0-9_-]{4,40}$/i.test(mapId)) return null;

  for (const secret of getCandidateSecrets()) {
    const expected = getSurfaceMapSignature(organizationId, mapId, secret);
    if (signature === expected) {
      return { organizationId, mapId };
    }
  }
  return null;
}

function sanitizeStoredMaps(raw: unknown): SharedSurfaceMapDefinition[] {
  if (!Array.isArray(raw)) return [];
  const out: SharedSurfaceMapDefinition[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.id !== 'string' || !obj.id) continue;
    const surfaceIds = Array.isArray(obj.surfaceIds)
      ? obj.surfaceIds.filter((s): s is string => typeof s === 'string' && Boolean(s.trim()))
      : [];
    const carrierIds = Array.isArray(obj.carrierIds)
      ? obj.carrierIds.filter((c): c is string => typeof c === 'string' && Boolean(c.trim()))
      : [];
    if (surfaceIds.length === 0 && carrierIds.length === 0) continue;

    out.push({
      id: obj.id,
      title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : 'Výběr reklamních ploch',
      note: typeof obj.note === 'string' && obj.note.trim() ? obj.note.trim() : null,
      surfaceIds,
      carrierIds,
      showPrices: Boolean(obj.showPrices),
      showOccupancy: Boolean(obj.showOccupancy),
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
      createdByUserId: typeof obj.createdByUserId === 'string' ? obj.createdByUserId : null,
    });
  }
  return out;
}

export async function createSharedSurfaceMap(params: {
  organizationId: string;
  title?: string | null;
  note?: string | null;
  surfaceIds?: string[];
  carrierIds?: string[];
  showPrices?: boolean;
  showOccupancy?: boolean;
  createdByUserId?: string | null;
}): Promise<{
  map: SharedSurfaceMapDefinition;
  token: string;
  publicUrl: string;
}> {
  const cleanSurfaceIds = Array.from(
    new Set((params.surfaceIds || []).map((s) => s.trim()).filter(Boolean))
  ).slice(0, 300);
  const cleanCarrierIds = Array.from(
    new Set((params.carrierIds || []).map((c) => c.trim()).filter(Boolean))
  ).slice(0, 300);

  if (cleanSurfaceIds.length === 0 && cleanCarrierIds.length === 0) {
    throw new Error('Vyberte alespoň jednu reklamní plochu nebo nosič.');
  }

  const mapId = `m_${crypto.randomBytes(6).toString('hex')}`;
  const mapDef: SharedSurfaceMapDefinition = {
    id: mapId,
    title:
      params.title && params.title.trim()
        ? params.title.trim().slice(0, 160)
        : 'Mapa vybraných reklamních ploch',
    note: params.note && params.note.trim() ? params.note.trim().slice(0, 1000) : null,
    surfaceIds: cleanSurfaceIds,
    carrierIds: cleanCarrierIds,
    showPrices: Boolean(params.showPrices),
    showOccupancy: Boolean(params.showOccupancy),
    createdAt: new Date().toISOString(),
    createdByUserId: params.createdByUserId ?? null,
  };

  const org = await prisma.organization.findUnique({
    where: { id: params.organizationId },
    select: { plannerDefaults: true },
  });

  const defaults = asObject(org?.plannerDefaults);
  const existingMaps = sanitizeStoredMaps(defaults.sharedSurfaceMaps);
  const nextMaps = [mapDef, ...existingMaps.filter((m) => m.id !== mapId)].slice(0, 250);

  await prisma.organization.update({
    where: { id: params.organizationId },
    data: {
      plannerDefaults: {
        ...defaults,
        sharedSurfaceMaps: nextMaps,
      } as unknown as Prisma.InputJsonValue,
    },
  });

  const token = buildSurfaceMapToken(params.organizationId, mapId);
  return {
    map: mapDef,
    token,
    publicUrl: `/client/mapa/${encodeURIComponent(token)}`,
  };
}

export async function loadSharedSurfaceMap(token: string): Promise<{
  organizationId: string;
  organizationName: string;
  map: SharedSurfaceMapDefinition;
} | null> {
  const verified = verifySurfaceMapToken(token);
  if (!verified) return null;

  const org = await prisma.organization.findUnique({
    where: { id: verified.organizationId },
    select: { id: true, name: true, isActive: true, plannerDefaults: true },
  });

  if (!org || org.isActive === false) return null;

  const defaults = asObject(org.plannerDefaults);
  const maps = sanitizeStoredMaps(defaults.sharedSurfaceMaps);
  const found = maps.find((m) => m.id === verified.mapId);
  if (!found) return null;

  return {
    organizationId: org.id,
    organizationName: org.name,
    map: found,
  };
}
