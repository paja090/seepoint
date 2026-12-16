import { roleLabel } from '@/lib/rbac';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { redirect } from 'next/navigation';
import { ResponsiveAppShell } from './ResponsiveAppShell';
import { SubscriptionStatusBanner } from './SubscriptionStatusBanner';
import { getVisibleNavigation } from '@/lib/navigation';
import { hasModuleAccess } from '@/lib/module-policy';
import { evaluateSubscriptionState } from '@/lib/subscription';
import { getPersonalOverdueSummaryForUser } from '@/lib/work/overdue-urgency';
import { PersonalOverdueUrgencyStrip } from './work/PersonalOverdueUrgencyStrip';

export async function AppShell({ children, allowPasswordChange = false }: { children: React.ReactNode; allowPasswordChange?: boolean }) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  if (user.mustChangePassword && !allowPasswordChange) redirect('/profile?firstLogin=1');

  const subscription = user.organization ? evaluateSubscriptionState(user.organization) : null;
  const visibleHubs = getVisibleNavigation(user);
  const canAccessWork = hasModuleAccess(user, 'work', 'work');
  const canAccessMyTasks = hasModuleAccess(user, 'myTasks', 'myTasks');
  const canUseTeamCamera = Boolean(
    user.organizationId &&
      user.organization?.isActive &&
      user.membership?.isActive &&
      ['ADMIN', 'MANAGER', 'SALES', 'TECHNICIAN', 'WORKER'].includes(user.role) &&
      (hasModuleAccess(user, 'photoDocumentation', 'photoDocumentation') ||
        hasModuleAccess(user, 'navigation', 'navigationProjects') ||
        hasModuleAccess(user, 'carriers', 'carriers') ||
        canAccessWork)
  );
  const utilityAccess = { team: hasModuleAccess(user, 'employees', 'team'), photos: canUseTeamCamera };

  const userName = user.employee
    ? `${user.employee.firstName} ${user.employee.lastName}`.trim()
    : user.name || user.email || 'Uživatel';

  const [employeePhoto, employees, personalOverdue] = await Promise.all([
    user.employee?.id
      ? prisma.photo
          .findFirst({
            where: { employeeId: user.employee.id, isPrimary: true },
            select: { url: true },
            orderBy: { createdAt: 'desc' },
          })
          .catch(() => null)
      : Promise.resolve(null),
    user.organizationId
      ? prisma.employee
          .findMany({
            where: { isActive: true },
            select: { id: true, firstName: true, lastName: true, position: true },
            orderBy: { firstName: 'asc' },
          })
          .catch(() => [])
      : Promise.resolve([]),
    user.organizationId && !allowPasswordChange && (canAccessWork || canAccessMyTasks)
      ? getPersonalOverdueSummaryForUser({
          organizationId: user.organizationId,
          userId: user.id,
          userFullName: userName,
          userFirstName: user.employee?.firstName || userName.split(/\s+/)[0] || null,
        }).catch(() => ({ count: 0, maxOverdueDays: 0 }))
      : Promise.resolve({ count: 0, maxOverdueDays: 0 }),
  ]);

  const avatarUrl = employeePhoto?.url || null;
  const overdueActionHref =
    ['ADMIN', 'MANAGER'].includes(user.role) && canAccessWork
      ? '/work?filter=overdue'
      : '/my-tasks?filter=overdue';

  return (
    <ResponsiveAppShell
      user={{
        id: user.id,
        name: userName,
        email: user.email || '',
        role: user.role,
        allowedRoles: user.allowedRoles || [user.role],
        organizationRoleLabel: user.membership?.role === 'OWNER' ? 'Vlastník organizace' : roleLabel(user.primaryRole),
        isPlatformSuperAdmin: user.platformRole === 'SUPER_ADMIN',
        avatarUrl,
        organizationId: user.organizationId || '',
        organizationName: user.organization?.name || 'Pracovní prostor',
        organizationLogoUrl: user.organization?.logoUrl || (user.organizationId === 'org_seepoint_default' ? '/seepoint-logo.svg' : null),
        organizations: (user.memberships || []).map((membership) => ({
          id: membership.organization.id,
          name: membership.organization.name,
          slug: membership.organization.slug,
        })),
      }}
      employees={employees}
      visibleHubs={visibleHubs}
      utilityAccess={utilityAccess}
    >
      {subscription?.banner && ['ADMIN', 'MANAGER'].includes(user.role) ? (
        <SubscriptionStatusBanner banner={subscription.banner} />
      ) : null}
      {personalOverdue.count > 0 ? (
        <PersonalOverdueUrgencyStrip
          overdueCount={personalOverdue.count}
          maxOverdueDays={personalOverdue.maxOverdueDays}
          actionHref={overdueActionHref}
        />
      ) : null}
      {children}
    </ResponsiveAppShell>
  );
}
