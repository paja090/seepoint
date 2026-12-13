import { notFound } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { requirePageAccess } from '@/lib/page-auth';
import { prisma } from '@/lib/db';
import { getNavigationOrderDetail } from '@/lib/navigation/navigation-service';
import { NavigationOrderDetailView } from '@/components/navigation/NavigationOrderDetailView';
import { canInvoiceNavigationOrderRole } from '@/lib/navigation/permissions';

export const dynamic = 'force-dynamic';

export default async function NavigationOrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ tab?: string; expand?: string }>;
}) {
  const user = await requirePageAccess('navigationProjects');
  const id = (await params).id;
  const resolvedSearch = searchParams ? await searchParams : {};

  try {
    const [order, salesUsers] = await Promise.all([
      getNavigationOrderDetail(id, user),
      prisma.user.findMany({
        where: user.organizationId
          ? { organizationMemberships: { some: { organizationId: user.organizationId, isActive: true } } }
          : {},
        select: { id: true, name: true, email: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    return (
      <AppShell>
        <NavigationOrderDetailView
          order={order}
          canInvoice={canInvoiceNavigationOrderRole(user.role)}
          currentDate={new Date().toISOString().slice(0, 10)}
          salesUsers={salesUsers}
          initialTab={resolvedSearch.tab}
          initialExpandOpen={resolvedSearch.expand === '1' || resolvedSearch.expand === 'true'}
        />
      </AppShell>
    );
  } catch (err) {
    console.error('[NavigationOrderDetailPage] Error loading navigation order:', id, err);
    notFound();
  }
}
