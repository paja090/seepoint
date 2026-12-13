import { AppShell } from '@/components/AppShell';
import { NavigationOfferForm } from '@/components/offers/NavigationOfferForm';
import { getClientExistingNavigationBoards } from '@/lib/navigation/client-existing-boards';
import { getSpecializedOfferOptions } from '@/lib/offers/specialized';
import { requirePageAccess } from '@/lib/page-auth';

export const dynamic = 'force-dynamic';

export default async function NewNavigationOfferPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string; expandOrderId?: string; step?: string }>;
}) {
  const user = await requirePageAccess('offers');
  const { clients } = await getSpecializedOfferOptions();
  const { clientId, expandOrderId, step } = await searchParams;

  const existingData =
    user.organizationId && (expandOrderId || clientId)
      ? await getClientExistingNavigationBoards({
          organizationId: user.organizationId,
          clientId: clientId || null,
          expandOrderId: expandOrderId || null,
        })
      : null;

  const expansionContext = existingData?.expansionContext ?? null;
  const initialExistingBoards = existingData?.existingBoards ?? [];
  const openDirectlyOnMap =
    Boolean(expandOrderId) ||
    step === 'map' ||
    Boolean(clientId && initialExistingBoards.length > 0);

  return (
    <AppShell>
      <NavigationOfferForm
        organizationId={user.organizationId ?? undefined}
        clients={clients}
        initialClientId={expansionContext?.clientId || clientId}
        expansionContext={expansionContext}
        initialExistingBoards={initialExistingBoards}
        openDirectlyOnMap={openDirectlyOnMap}
      />
    </AppShell>
  );
}
