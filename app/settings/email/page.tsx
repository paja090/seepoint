import { AppShell } from '@/components/AppShell';
import { requirePageAccess } from '@/lib/page-auth';
import { prisma } from '@/lib/db';
import { EmailSettingsView } from '@/components/settings/EmailSettingsView';
import { EmailNotificationTogglesCard } from '@/components/settings/EmailNotificationTogglesCard';
import { GmailSendingPanel } from '@/components/settings/GmailSendingPanel';
import { tenantGmailSender } from '@/lib/integrations/gmail-sender';
import { runWithTenantContext } from '@/lib/tenant-context';

export const dynamic = 'force-dynamic';

export default async function EmailSettingsPage() {
  const user = await requirePageAccess('settings');
  let gmailEmail: string | null = null;
  let gmailError: string | null = null;
  try { gmailEmail = (await runWithTenantContext({ organizationId: user.organizationId, userId: user.id, source: 'session' }, () => tenantGmailSender(user.organizationId)))?.accountEmail || null; }
  catch (error) { gmailError = error instanceof Error ? error.message : 'Gmail se nepodařilo načíst.'; }

  const [settings, recentLogs] = await Promise.all([
    prisma.organizationEmailSettings.findUnique({
      where: { organizationId: user.organizationId },
      select: {
        id: true,
        domain: true,
        senderName: true,
        fromEmail: true,
        replyTo: true,
        providerDomainId: true,
        status: true,
        dnsRecords: true,
        lastVerifiedAt: true,
        lastTestedAt: true,
        createdAt: true,
      },
    }),
    prisma.emailLog.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { sentAt: 'desc' },
      take: 15,
      select: {
        id: true,
        recipient: true,
        from: true,
        subject: true,
        template: true,
        status: true,
        error: true,
        sentAt: true,
        deliveredAt: true,
      },
    }),
  ]);

  let currentSettings = settings;

  // Auto-heal: If domain exists in provider but local records were cleared or empty, fetch them from Resend
  if (
    currentSettings?.providerDomainId &&
    (!currentSettings.dnsRecords ||
      (Array.isArray(currentSettings.dnsRecords) && currentSettings.dnsRecords.length === 0))
  ) {
    try {
      const { getResendDomain } = await import('@/lib/resend-service');
      const resendData = await getResendDomain(currentSettings.providerDomainId);
      if (resendData.records && resendData.records.length > 0) {
        const healed = await prisma.organizationEmailSettings.update({
          where: { id: currentSettings.id },
          data: {
            dnsRecords: resendData.records as unknown as object,
            status: resendData.status === 'verified' ? 'VERIFIED' : currentSettings.status,
          },
          select: {
            id: true,
            domain: true,
            senderName: true,
            fromEmail: true,
            replyTo: true,
            providerDomainId: true,
            status: true,
            dnsRecords: true,
            lastVerifiedAt: true,
            lastTestedAt: true,
            createdAt: true,
          },
        });
        currentSettings = healed;
      }
    } catch (healErr) {
      console.warn('[email-settings-page] Auto-heal DNS records failed:', healErr);
    }
  }

  const serializedSettings = currentSettings
    ? {
        ...currentSettings,
        dnsRecords: Array.isArray(currentSettings.dnsRecords) ? currentSettings.dnsRecords.flatMap(record => {
          if (!record || typeof record !== 'object' || Array.isArray(record)) return [];
          if (typeof record.record !== 'string' || typeof record.name !== 'string' || typeof record.type !== 'string' || typeof record.value !== 'string' || typeof record.status !== 'string') return [];
          return [{ record: record.record, name: record.name, type: record.type, value: record.value, status: record.status,
            priority: typeof record.priority === 'number' ? record.priority : undefined, ttl: typeof record.ttl === 'string' ? record.ttl : undefined }];
        }) : null,
        lastVerifiedAt: currentSettings.lastVerifiedAt?.toISOString() || null,
        lastTestedAt: currentSettings.lastTestedAt?.toISOString() || null,
        createdAt: currentSettings.createdAt.toISOString(),

      }
    : null;

  const serializedLogs = recentLogs.map((log) => ({
    ...log,
    sentAt: log.sentAt.toISOString(),
    deliveredAt: log.deliveredAt?.toISOString() || null,
  }));

  return (
    <AppShell>
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        {user.organizationId !== 'org_seepoint_default' && <GmailSendingPanel accountEmail={gmailEmail} error={gmailError} />}
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight">Firemní e-mail & DNS</h1>
          <p className="mt-2 text-sm text-slate-600">
            Správa odesílací domény pro nabídky, klientské zprávy a systémové notifikace s ověřením SPF a DKIM.
          </p>
        </div>

        <EmailNotificationTogglesCard />
        <EmailSettingsView
          initialSettings={serializedSettings}
          initialLogs={serializedLogs}
          userEmail={user.email}
        />
      </div>
    </AppShell>
  );
}
