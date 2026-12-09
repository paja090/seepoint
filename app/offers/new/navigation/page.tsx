import { AppShell } from '@/components/AppShell';
import { NavigationOfferForm } from '@/components/offers/NavigationOfferForm';
import { prisma } from '@/lib/db';
import { getSpecializedOfferOptions } from '@/lib/offers/specialized';
import { requirePageAccess } from '@/lib/page-auth';

export const dynamic = 'force-dynamic';

export default async function NewNavigationOfferPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string; expandOrderId?: string }>;
}) {
  const user = await requirePageAccess('offers');
  const { clients } = await getSpecializedOfferOptions();
  const { clientId, expandOrderId } = await searchParams;

  let expansionContext: {
    navigationOrderId: string;
    orderNumber: string;
    clientId: string;
    clientName: string;
    city: string;
    targetName: string;
    targetAddress: string | null;
    targetLatitude: number;
    targetLongitude: number;
    existingBoards: Array<{ id: string; label: string; address: string | null; pillarNumber: string | null; status: string }>;
  } | null = null;

  if (expandOrderId && user.organizationId) {
    const navOrder = await prisma.navigationOrder.findFirst({
      where: { id: expandOrderId, organizationId: user.organizationId },
      include: {
        crmOrder: {
          include: {
            client: { select: { id: true, name: true, tradingName: true, billingCity: true } },
          },
        },
        points: {
          orderBy: { sortOrder: 'asc' },
          include: {
            carrier: { select: { city: true } },
          },
        },
      },
    });

    if (navOrder) {
      const detectedCity =
        navOrder.points.map((p) => p.carrier?.city).find((c): c is string => Boolean(c)) ||
        navOrder.crmOrder.client.billingCity ||
        'Ostrava';

      expansionContext = {
        navigationOrderId: navOrder.id,
        orderNumber: navOrder.crmOrder.orderNumber,
        clientId: navOrder.crmOrder.clientId,
        clientName: navOrder.crmOrder.client.tradingName || navOrder.crmOrder.client.name,
        city: detectedCity,
        targetName: navOrder.targetName,
        targetAddress: navOrder.targetAddress,
        targetLatitude: navOrder.targetLatitude || 49.8346,
        targetLongitude: navOrder.targetLongitude || 18.282,
        existingBoards: navOrder.points.map((p) => ({
          id: p.id,
          label: p.label,
          address: p.address,
          pillarNumber: p.pillarNumber,
          status: p.status,
        })),
      };
    }
  }

  return (
    <AppShell>
      <NavigationOfferForm
        organizationId={user.organizationId ?? undefined}
        clients={clients}
        initialClientId={expansionContext?.clientId || clientId}
        expansionContext={expansionContext}
      />
    </AppShell>
  );
}
