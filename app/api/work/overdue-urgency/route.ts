import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { requireOrganizationRole } from '@/lib/organization';
import { getAppOrigin } from '@/lib/app-url';
import {
  isSeePointOrganization,
  syncGooglePlanToWorkOrders,
} from '@/lib/work/google-sheets-sync';
import {
  getOverdueUrgencySettings,
  loadOverdueUrgenciesForOrganization,
  sendOverdueUrgenciesForOrganization,
} from '@/lib/work/overdue-urgency';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { organizationId } = await requireOrganizationRole('ADMIN', 'MANAGER');
    const baseUrl = getAppOrigin(request);

    const [settings, assembly] = await Promise.all([
      getOverdueUrgencySettings(organizationId),
      loadOverdueUrgenciesForOrganization(organizationId, {
        baseUrl,
        ignoreRecipientFilter: true,
      }),
    ]);

    return NextResponse.json({
      ok: true,
      settings,
      todayDate: assembly.todayDate,
      todayDateLabel: assembly.todayDateLabel,
      totalOverdueOrders: assembly.totalOverdueOrders,
      workers: assembly.urgencies.map((u) => ({
        recipientName: u.recipient.fullName,
        recipientEmail: u.recipient.email,
        taskCount: u.tasks.length,
        criticalCount: u.criticalCount,
        maxOverdueDays: u.maxOverdueDays,
        lastUrgencySentAt:
          u.tasks
            .map((t) => t.lastUrgencySentAt)
            .filter((ts): ts is string => Boolean(ts))
            .sort()
            .pop() || null,
      })),
      unmatchedWorkers: assembly.unmatchedWorkers,
      unassignedCount: assembly.unassignedTasks.length,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Nepodařilo se načíst přehled urgencí.';
    return NextResponse.json({ error: message }, { status: 403 });
  }
}

export async function POST(request: Request) {
  try {
    const { organizationId, user } = await requireOrganizationRole('ADMIN', 'MANAGER');
    const baseUrl = getAppOrigin(request);
    const body = (await request.json().catch(() => ({}))) as {
      mode?: 'all' | 'worker' | 'test';
      recipientEmail?: string;
      testEmail?: string;
    };

    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, slug: true },
    });

    if (org && isSeePointOrganization(org)) {
      try {
        await syncGooglePlanToWorkOrders({ organizationId });
      } catch (err) {
        console.warn('[api/work/overdue-urgency] Pre-urgency Google Sheets sync failed:', err);
      }
    }

    const mode = body.mode || 'all';
    if (mode === 'test') {
      const targetEmail = (body.testEmail || user.email || '').trim();
      const summary = await sendOverdueUrgenciesForOrganization(organizationId, {
        testRecipientEmail: targetEmail,
        baseUrl,
      });
      return NextResponse.json({ ok: true, summary });
    }

    if (mode === 'worker') {
      const recipientEmail = body.recipientEmail?.trim();
      if (!recipientEmail) {
        return NextResponse.json(
          { error: 'Chybí e-mail pracovníka pro odeslání urgence.' },
          { status: 400 }
        );
      }
      const summary = await sendOverdueUrgenciesForOrganization(organizationId, {
        recipientEmail,
        force: true,
        baseUrl,
      });
      return NextResponse.json({ ok: true, summary });
    }

    const summary = await sendOverdueUrgenciesForOrganization(organizationId, {
      force: true,
      baseUrl,
    });
    return NextResponse.json({ ok: true, summary });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Odeslání urgence neoznačených úkolů selhalo.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
