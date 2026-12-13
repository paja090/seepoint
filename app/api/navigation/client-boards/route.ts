import { NextRequest, NextResponse } from 'next/server';
import { requireApiAccess, isApiDenied } from '@/lib/api-auth';
import { enterTenantContext } from '@/lib/tenant-context';
import { getClientExistingNavigationBoards } from '@/lib/navigation/client-existing-boards';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const authResult = await requireApiAccess(['offers', 'navigationProjects', 'clients'], 'navigation');
  if (isApiDenied(authResult)) return authResult;
  const user = authResult;

  if (!user.organizationId) {
    return NextResponse.json({ error: 'Není aktivní organizace.' }, { status: 403 });
  }

  enterTenantContext({
    organizationId: user.organizationId,
    userId: user.id,
    source: 'session',
  });

  const clientId = req.nextUrl.searchParams.get('clientId')?.trim() || null;
  const expandOrderId = req.nextUrl.searchParams.get('expandOrderId')?.trim() || null;

  if (!clientId && !expandOrderId) {
    return NextResponse.json(
      { error: 'Chybí parametr clientId nebo expandOrderId.' },
      { status: 400 }
    );
  }

  try {
    const result = await getClientExistingNavigationBoards({
      organizationId: user.organizationId,
      clientId,
      expandOrderId,
    });
    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Chyba při načítání visících tabulí klienta.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
