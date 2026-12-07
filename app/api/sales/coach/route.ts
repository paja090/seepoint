import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { requireApiAccess, isApiDenied } from '@/lib/api-auth';
import { enterTenantContext } from '@/lib/tenant-context';
import { prisma } from '@/lib/db';
import { syncGoogleSalesToCrm } from '@/lib/sales/google-sales-sync';
import { isSeePointOrganization } from '@/lib/work/google-sheets-sync';
import {
  buildAllSalespersonActionPlans,
  sanitizeSalespersonCoachSettings,
  sendSalespersonActionPlans,
} from '@/lib/sales/salesperson-coach';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

function asObject(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function resolveAppBaseUrl(request: Request): string {
  const envUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (envUrl && !envUrl.includes('localhost')) {
    return envUrl.replace(/\/+$/, '');
  }
  try {
    const origin = new URL(request.url).origin;
    if (origin && !origin.includes('localhost')) {
      return origin;
    }
  } catch {
    // ignore
  }
  return 'https://seepoint.vercel.app';
}

export async function GET(request: Request) {
  try {
    const user = await requireApiAccess(['clients', 'work', 'tasks', 'planner']);
    if (isApiDenied(user)) return user;
    if (!user || !user.organizationId) {
      return NextResponse.json({ ok: false, error: 'Uživatel nemá aktivní organizaci.' }, { status: 403 });
    }

    const organizationId = user.organizationId;
    enterTenantContext({ organizationId, userId: user.id, source: 'session' });

    const url = new URL(request.url);
    const useAi = url.searchParams.get('useAi') === 'true';
    const salespersonCode = url.searchParams.get('salespersonCode')?.trim() || null;

    const result = await buildAllSalespersonActionPlans({
      organizationId,
      actorUserId: user.id,
      useAi,
      targetSalespersonCode: salespersonCode,
    });

    return NextResponse.json({
      ok: true,
      ...result,
      currentUserEmail: user.email || '',
    });
  } catch (error: unknown) {
    const err = error as Error;
    return NextResponse.json(
      { ok: false, error: err.message || 'Nepodařilo se načíst akční plány obchodníků.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiAccess(['clients', 'work', 'tasks', 'planner']);
    if (isApiDenied(user)) return user;
    if (!user || !user.organizationId) {
      return NextResponse.json({ ok: false, error: 'Uživatel nemá aktivní organizaci.' }, { status: 403 });
    }

    const organizationId = user.organizationId;
    enterTenantContext({ organizationId, userId: user.id, source: 'session' });

    const body = (await request.json().catch(() => ({}))) as {
      action?: 'refresh_ai' | 'send_email' | 'save_settings';
      salespersonCode?: string | null;
      overrideEmail?: string | null;
      syncSheet?: boolean;
      useAi?: boolean;
      settings?: Record<string, unknown>;
    };

    const action = body.action || 'refresh_ai';

    if (action === 'refresh_ai') {
      if (body.syncSheet) {
        const org = await prisma.organization.findUnique({
          where: { id: organizationId },
          select: { id: true, name: true, slug: true },
        });
        if (isSeePointOrganization(org)) {
          try {
            await syncGoogleSalesToCrm({ organizationId });
          } catch (syncErr) {
            console.warn('[api/sales/coach] Google Sales sync before AI refresh failed:', syncErr);
          }
        }
      }

      const result = await buildAllSalespersonActionPlans({
        organizationId,
        actorUserId: user.id,
        useAi: true,
        targetSalespersonCode: body.salespersonCode?.trim() || null,
      });

      return NextResponse.json({
        ok: true,
        ...result,
        message: 'AI strategie, signály z info@ a akční plány obchodníků byly přepočítány.',
      });
    }

    if (action === 'send_email') {
      const targetCode = body.salespersonCode?.trim() || null;
      const overrideEmail = body.overrideEmail?.trim() || null;
      const baseUrl = resolveAppBaseUrl(request);

      const sendResult = await sendSalespersonActionPlans({
        organizationId,
        actorUserId: user.id,
        targetSalespersonCode: targetCode,
        overrideRecipientEmail: overrideEmail,
        isManual: true,
        useAi: body.useAi !== false,
        baseUrl,
      });

      const failedItem = sendResult.results.find((r) => r.status === 'failed');
      if (sendResult.sentCount === 0 && failedItem) {
        return NextResponse.json(
          {
            ok: false,
            ...sendResult,
            error: failedItem.error || 'Odeslání e-mailu selhalo.',
          },
          { status: 500 }
        );
      }

      const sentRecipients = sendResult.results
        .filter((r) => r.status === 'sent' && r.recipient)
        .map((r) => `${r.salespersonName} (${r.recipient})`);

      const message =
        sendResult.sentCount > 0
          ? `Osobní akční plán odeslán (${sendResult.sentCount}×): ${sentRecipients.join(', ')}`
          : 'Žádný e-mail nebyl odeslán (zkontrolujte e-mailovou adresu nebo otevřené zakázky obchodníka).';

      return NextResponse.json({
        ok: true,
        ...sendResult,
        message,
      });
    }

    if (action === 'save_settings') {
      if (!['OWNER', 'ADMIN', 'MANAGER'].includes(user.role)) {
        return NextResponse.json(
          { ok: false, error: 'Změnu automatického rozesílání může provést jen administrátor nebo manažer.' },
          { status: 403 }
        );
      }

      const org = await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { plannerDefaults: true },
      });
      const defaults = asObject(org?.plannerDefaults);
      const existingCoach = sanitizeSalespersonCoachSettings(defaults.salespersonCoach);
      const incoming = asObject(body.settings);

      const nextSettings = sanitizeSalespersonCoachSettings({
        ...existingCoach,
        ...incoming,
        recipientOverrides: {
          ...existingCoach.recipientOverrides,
          ...asObject(incoming.recipientOverrides),
        },
      });

      const existingEmailNotifs = asObject(defaults.emailNotificationSettings);

      await prisma.organization.update({
        where: { id: organizationId },
        data: {
          plannerDefaults: {
            ...defaults,
            salespersonCoach: nextSettings,
            emailNotificationSettings: {
              ...existingEmailNotifs,
              salespersonActionPlanEmails: nextSettings.enabled,
            },
          } as unknown as Prisma.InputJsonValue,
        },
      });

      return NextResponse.json({
        ok: true,
        settings: nextSettings,
        message: nextSettings.enabled
          ? 'Automatické rozesílání osobních plánů obchodníkům bylo zapnuto a uloženo.'
          : 'Nastavení e-mailů obchodníků uloženo (automatický rozvrh je vypnutý).',
      });
    }

    return NextResponse.json({ ok: false, error: 'Neznámá akce.' }, { status: 400 });
  } catch (error: unknown) {
    const err = error as Error;
    return NextResponse.json(
      { ok: false, error: err.message || 'Chyba při zpracování AI akčního plánu obchodníků.' },
      { status: 500 }
    );
  }
}
