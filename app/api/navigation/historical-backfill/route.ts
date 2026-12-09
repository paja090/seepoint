import { NextRequest, NextResponse } from 'next/server';
import { requireApiAccess, isApiDenied } from '@/lib/api-auth';
import { enterTenantContext } from '@/lib/tenant-context';
import { syncHistoricalNavigationOrdersToCrm } from '@/lib/navigation/historical-crm-backfill';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const authResult = await requireApiAccess(['clients', 'navigationProjects', 'offers'], 'navigation');
  if (isApiDenied(authResult)) return authResult;
  const user = authResult;

  if (!user.organizationId) {
    return NextResponse.json({ ok: false, error: 'Uživatel nemá aktivní organizaci.' }, { status: 403 });
  }
  if (!['OWNER', 'ADMIN', 'MANAGER'].includes(user.role)) {
    return NextResponse.json(
      { ok: false, error: 'Synchronizaci historických navigačních zakázek může spustit pouze administrátor nebo manažer.' },
      { status: 403 }
    );
  }

  enterTenantContext({
    organizationId: user.organizationId,
    userId: user.id,
    source: 'session',
  });

  try {
    const body = (await req.json().catch(() => ({}))) as { dryRun?: boolean };
    const result = await syncHistoricalNavigationOrdersToCrm({
      organizationId: user.organizationId,
      actorUserId: user.id,
      actorEmail: user.email,
      dryRun: Boolean(body.dryRun),
    });

    return NextResponse.json({
      ok: true,
      ...result,
      message: body.dryRun
        ? `Náhled: nalezeno ${result.clientsProcessedCount} klientů s ${result.totalActiveHistoricalBoardsLinked} aktivními historickými tabulemi.`
        : `Synchronizováno ${result.clientsProcessedCount} klientů (${result.createdOrdersCount} nových a ${result.updatedOrdersCount} aktualizovaných zakázek, celkem ${result.totalActiveHistoricalBoardsLinked} aktivních navigačních tabulí).`,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Chyba při párování historických navigačních zakázek.',
      },
      { status: 500 }
    );
  }
}
