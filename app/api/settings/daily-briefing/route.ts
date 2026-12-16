import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { requireOrganizationRole } from '@/lib/organization';
import { getAppOrigin } from '@/lib/app-url';
import {
  getDailyBriefingSettings,
  saveDailyBriefingSettings,
  getManagerDigestSettings,
  saveManagerDigestSettings,
  loadDailyBriefingsForOrganization,
  loadManagerMorningDigestForOrganization,
  loadOrganizationWorkerDirectory,
  sendDailyBriefingsForOrganization,
  sendManagerMorningDigestForOrganization,
} from '@/lib/work/daily-briefing';
import {
  isSeePointOrganization,
  syncGooglePlanToWorkOrders,
} from '@/lib/work/google-sheets-sync';
import {
  getOverdueUrgencySettings,
  loadOverdueUrgenciesForOrganization,
  saveOverdueUrgencySettings,
  sendOverdueUrgenciesForOrganization,
} from '@/lib/work/overdue-urgency';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { organizationId } = await requireOrganizationRole('ADMIN', 'MANAGER');
    const baseUrl = getAppOrigin(request);
    const [settings, managerSettings, urgencySettings] = await Promise.all([
      getDailyBriefingSettings(organizationId),
      getManagerDigestSettings(organizationId),
      getOverdueUrgencySettings(organizationId),
    ]);

    const [preview, managerPreview, urgencyPreview, directory, recentLogs] = await Promise.all([
      loadDailyBriefingsForOrganization(organizationId, { baseUrl }),
      loadManagerMorningDigestForOrganization(organizationId, { baseUrl }),
      loadOverdueUrgenciesForOrganization(organizationId, { baseUrl }),
      loadOrganizationWorkerDirectory(organizationId),
      prisma.emailLog.findMany({
        where: {
          organizationId,
          template: {
            in: [
              'worker-daily-briefing',
              'worker-plan-change',
              'manager-morning-digest',
              'worker-overdue-urgency',
            ],
          },
        },
        orderBy: { sentAt: 'desc' },
        take: 30,
        select: {
          id: true,
          template: true,
          recipient: true,
          subject: true,
          status: true,
          sentAt: true,
          metadata: true,
        },
      }),
    ]);

    return NextResponse.json({
      settings,
      managerSettings,
      urgencySettings,
      directory: directory
        .map((d) => ({
          fullName: d.fullName,
          email: d.email,
          role: d.role,
        }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'cs')),
      managerPreview: {
        auditedDate: managerPreview.auditedDate,
        auditedDateLabel: managerPreview.auditedDateLabel,
        unfinishedCount: managerPreview.unfinishedItems.length,
        rescheduledCount: managerPreview.rescheduledItems.length,
        completedCount: managerPreview.completedItems.length,
      },
      urgencyPreview: {
        todayDate: urgencyPreview.todayDate,
        todayDateLabel: urgencyPreview.todayDateLabel,
        totalOverdueOrders: urgencyPreview.totalOverdueOrders,
        recipientsCount: urgencyPreview.urgencies.length,
        unassignedCount: urgencyPreview.unassignedTasks.length,
      },
      preview: {
        targetDate: preview.targetDate,
        targetDateLabel: preview.targetDateLabel,
        todayDate: preview.todayDate,
        todayDateLabel: preview.todayDateLabel,
        unmatchedWorkerNames: preview.unmatchedWorkerNames,
        briefings: preview.briefings.map((b) => ({
          recipientName: b.recipient.fullName,
          recipientEmail: b.recipient.email,
          taskCount: b.tasks.length,
          todayOpenCount: b.todayOpenTasks?.length ?? 0,
          vehicles: b.vehicles,
          crewMates: b.crewMates,
          tasks: b.tasks.slice(0, 6).map((t) => ({
            title: t.title,
            clientName: t.clientName,
            workTypeLabel: t.workTypeLabel,
            scheduledTimeLabel: t.scheduledTimeLabel,
          })),
        })),
      },
      recentLogs: recentLogs.map((l) => ({
        id: l.id,
        template: l.template,
        recipient: l.recipient,
        subject: l.subject,
        status: l.status,
        sentAt: l.sentAt.toISOString(),
        metadata: l.metadata,
      })),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Nepodařilo se načíst nastavení.';
    return NextResponse.json({ error: message }, { status: 403 });
  }
}

export async function PUT(request: Request) {
  try {
    const { organizationId } = await requireOrganizationRole('ADMIN', 'MANAGER');
    const body = (await request.json().catch(() => null)) as {
      enabled?: boolean;
      sendHourLocal?: number;
      timezone?: string;
      skipWeekends?: boolean;
      recipientMode?: 'ALL' | 'SELECTED';
      allowedRecipientEmails?: string[];
      notifyChanges?: boolean;
      managerSettings?: {
        enabled?: boolean;
        sendHourLocal?: number;
        timezone?: string;
        skipWeekends?: boolean;
      };
      urgencySettings?: {
        enabled?: boolean;
        sendHourLocal?: number;
        timezone?: string;
        skipWeekends?: boolean;
        minOverdueDays?: number;
      };
    } | null;

    if (!body) {
      return NextResponse.json({ error: 'Neplatný formát požadavku.' }, { status: 400 });
    }

    const { managerSettings: managerInput, urgencySettings: urgencyInput, ...workerInput } = body;
    const [settings, managerSettings, urgencySettings] = await Promise.all([
      saveDailyBriefingSettings(organizationId, workerInput),
      managerInput
        ? saveManagerDigestSettings(organizationId, managerInput)
        : getManagerDigestSettings(organizationId),
      urgencyInput
        ? saveOverdueUrgencySettings(organizationId, urgencyInput)
        : getOverdueUrgencySettings(organizationId),
    ]);
    return NextResponse.json({ ok: true, settings, managerSettings, urgencySettings });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Změnu se nepodařilo uložit.';
    return NextResponse.json({ error: message }, { status: 403 });
  }
}

export async function POST(request: Request) {
  try {
    const { organizationId, user } = await requireOrganizationRole('ADMIN', 'MANAGER');
    const baseUrl = getAppOrigin(request);
    const body = (await request.json().catch(() => null)) as {
      action?:
        | 'send_test'
        | 'send_now'
        | 'sync_and_preview'
        | 'send_test_manager_digest'
        | 'send_test_overdue_urgency'
        | 'send_overdue_urgency_now';
      testEmail?: string;
      targetDate?: string;
      force?: boolean;
    } | null;

    if (!body?.action) {
      return NextResponse.json({ error: 'Chybí typ akce.' }, { status: 400 });
    }

    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, slug: true },
    });

    if (org && isSeePointOrganization(org)) {
      try {
        await syncGooglePlanToWorkOrders({ organizationId });
      } catch (err) {
        console.warn('[settings/daily-briefing] Pre-action Google Sheets sync failed:', err);
      }
    }

    if (body.action === 'sync_and_preview') {
      const preview = await loadDailyBriefingsForOrganization(organizationId, { baseUrl });
      return NextResponse.json({ ok: true, preview });
    }

    if (body.action === 'send_test') {
      const targetEmail = (body.testEmail || user.email || '').trim();
      const summary = await sendDailyBriefingsForOrganization(organizationId, {
        targetDate: body.targetDate,
        testRecipientEmail: targetEmail,
        baseUrl,
      });
      return NextResponse.json({ ok: true, summary });
    }

    if (body.action === 'send_test_manager_digest') {
      const targetEmail = (body.testEmail || user.email || '').trim();
      const digestSummary = await sendManagerMorningDigestForOrganization(organizationId, {
        testRecipientEmail: targetEmail,
        baseUrl,
      });
      return NextResponse.json({ ok: true, digestSummary });
    }

    if (body.action === 'send_test_overdue_urgency') {
      const targetEmail = (body.testEmail || user.email || '').trim();
      const urgencySummary = await sendOverdueUrgenciesForOrganization(organizationId, {
        testRecipientEmail: targetEmail,
        baseUrl,
      });
      return NextResponse.json({ ok: true, urgencySummary });
    }

    if (body.action === 'send_overdue_urgency_now') {
      const urgencySummary = await sendOverdueUrgenciesForOrganization(organizationId, {
        force: true,
        baseUrl,
      });
      return NextResponse.json({ ok: true, urgencySummary });
    }

    if (body.action === 'send_now') {
      const summary = await sendDailyBriefingsForOrganization(organizationId, {
        targetDate: body.targetDate,
        force: Boolean(body.force),
        baseUrl,
      });
      return NextResponse.json({ ok: true, summary });
    }

    return NextResponse.json({ error: 'Neznámá akce.' }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Akce se nezdařila.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
