import { NextResponse } from 'next/server';
import { requireOrganizationRole } from '@/lib/organization';
import {
  EMAIL_NOTIFICATION_CATEGORIES,
  getEmailNotificationSettings,
  saveEmailNotificationSettings,
  type EmailNotificationSettings,
} from '@/lib/settings/email-notifications';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { organizationId } = await requireOrganizationRole('ADMIN', 'MANAGER');
    const settings = await getEmailNotificationSettings(organizationId);
    return NextResponse.json({
      settings,
      categories: EMAIL_NOTIFICATION_CATEGORIES,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Nepodařilo se načíst nastavení upozornění.';
    return NextResponse.json({ error: message }, { status: 403 });
  }
}

export async function PUT(request: Request) {
  try {
    const { organizationId } = await requireOrganizationRole('ADMIN', 'MANAGER');
    const body = (await request.json().catch(() => ({}))) as Partial<EmailNotificationSettings>;
    const patch: Partial<EmailNotificationSettings> = {};

    for (const cat of EMAIL_NOTIFICATION_CATEGORIES) {
      if (typeof body[cat.key] === 'boolean') {
        patch[cat.key] = body[cat.key];
      }
    }

    const settings = await saveEmailNotificationSettings(organizationId, patch);
    return NextResponse.json({
      ok: true,
      settings,
      categories: EMAIL_NOTIFICATION_CATEGORIES,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Nepodařilo se uložit nastavení upozornění.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
