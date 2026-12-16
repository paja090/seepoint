import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';
import { hasModuleAccess } from '@/lib/module-policy';
import { isModuleEnabled } from '@/lib/organization-modules';
import { runWithTenantContext, requireTenantContext } from '@/lib/tenant-context';
import { dayInZone } from '@/lib/field-planning/profile';
import {
  getDailyBriefingSettings,
  getManagerDigestSettings,
  getLocalHour,
  getTomorrowDateStr,
  isWeekendDate,
  notifyWorkerPlanChangesForOrganization,
  sendDailyBriefingsForOrganization,
  sendManagerMorningDigestForOrganization,
} from '@/lib/work/daily-briefing';
import {
  isSeePointOrganization,
  syncGooglePlanToWorkOrders,
} from '@/lib/work/google-sheets-sync';
import { syncGoogleSalesToCrm } from '@/lib/sales/google-sales-sync';
import {
  sanitizeSalespersonCoachSettings,
  sendSalespersonActionPlans,
  shouldSendSalesCoachOnDate,
} from '@/lib/sales/salesperson-coach';
import {
  sanitizeOwnerEmailDigestSettings,
} from '@/lib/planner/owner-reports';
import { sendOwnerExecutiveDigestForOrganization } from '@/lib/planner/owner-digest-delivery';
import {
  getOverdueUrgencySettings,
  sendOverdueUrgenciesForOrganization,
} from '@/lib/work/overdue-urgency';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Automated Cron Endpoint for:
 * 1) Combined Next-Day Worker Daily Plan + Today Check-out E-mails (default 17:00 Prague)
 * 2) Morning Manager Recap Digest of yesterday's open/rescheduled/completed tasks (default 07:00 Prague)
 * 3) Morning Worker Overdue Urgency Nudge for unmarked overdue tasks (default 08:00 Prague, Mon-Fri)
 * 4) Hourly plan-change alerts for later edits to today's/tomorrow's work plan
 *
 * Scheduled hourly in vercel.json ("0 * * * *") and stays idempotent via EmailLog.
 */
async function handleCronExecution(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get('authorization');
  const isCronAuthorized = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

  let isAuthorized = isCronAuthorized;
  let callerUserId: string | undefined;
  let callerOrganizationId: string | undefined;

  if (!isAuthorized) {
    const user = await getCurrentUser();
    if (user && ['ADMIN', 'MANAGER'].includes(user.role) && hasModuleAccess(user, 'work')) {
      isAuthorized = true;
      callerUserId = user.id;
      callerOrganizationId = user.organizationId;
    }
  }

  if (!isAuthorized) {
    return NextResponse.json({ error: 'Neautorizovaný přístup k rozesílači plánů.' }, { status: 401 });
  }

  const url = new URL(request.url);
  const forceParam = url.searchParams.get('force') === 'true';
  const targetDateParam = url.searchParams.get('targetDate') || undefined;
  const typeParam = url.searchParams.get('type') || undefined;
  const isForceRun = !isCronAuthorized && forceParam;

  const organizations = await prisma.organization.findMany({
    where: {
      isActive: true,
      ...(isCronAuthorized ? {} : { id: callerOrganizationId }),
    },
    select: {
      id: true,
      name: true,
      slug: true,
      plan: true,
      enabledModules: true,
      plannerDefaults: true,
    },
  });

  const now = new Date();
  const results: Array<{
    organizationId: string;
    organizationName: string;
    status: string;
    reason?: string;
    sentCount?: number;
    skippedAlreadySentCount?: number;
    recipientsCount?: number;
    targetDate?: string;
    planChanges?: {
      checkedDates: string[];
      sentCount: number;
      failedCount: number;
    };
    managerDigest?: {
      auditedDate: string;
      sentCount: number;
      skippedAlreadySentCount: number;
      skippedEmpty: boolean;
    };
    overdueUrgency?: {
      todayDate: string;
      sentCount: number;
      skippedAlreadySentCount: number;
      recipientsCount: number;
      totalOverdueOrders: number;
    };
    ownerDigest?: {
      date: string;
      sentCount: number;
      skippedAlreadySentCount: number;
      recipientsCount: number;
    };
    salesCoach?: {
      date: string;
      sentCount: number;
      skippedCount: number;
    };
  }> = [];

  for (const org of organizations) {
    const hasWorkOrPlanner = isModuleEnabled(org, 'work') || isModuleEnabled(org, 'planner');
    if (!hasWorkOrPlanner) {
      results.push({
        organizationId: org.id,
        organizationName: org.name,
        status: 'skipped',
        reason: 'module_disabled',
      });
      continue;
    }

    const orgResult = await runWithTenantContext(
      {
        organizationId: org.id,
        source: isCronAuthorized ? 'script' : 'session',
        userId: callerUserId,
      },
      async () => {
        requireTenantContext();
        const [settings, managerSettings, urgencySettings] = await Promise.all([
          getDailyBriefingSettings(org.id),
          getManagerDigestSettings(org.id),
          getOverdueUrgencySettings(org.id),
        ]);
        const ownerDefaults =
          org.plannerDefaults && typeof org.plannerDefaults === 'object' && !Array.isArray(org.plannerDefaults)
            ? (org.plannerDefaults as Record<string, unknown>)
            : {};
        const isSeePoint = isSeePointOrganization(org);
        const ownerEmailSettings = sanitizeOwnerEmailDigestSettings(ownerDefaults.ownerEmailDigest, isSeePoint);
        const salesCoachSettings = sanitizeSalespersonCoachSettings(ownerDefaults.salespersonCoach);

        const targetDate = targetDateParam || getTomorrowDateStr(now, settings.timezone);
        const workerLocalHour = getLocalHour(now, settings.timezone);
        const managerLocalHour = getLocalHour(now, managerSettings.timezone);
        const managerTodayDate = dayInZone(now, managerSettings.timezone);
        const urgencyLocalHour = getLocalHour(now, urgencySettings.timezone);
        const urgencyTodayDate = dayInZone(now, urgencySettings.timezone);
        const ownerLocalHour = getLocalHour(now, ownerEmailSettings.timezone);
        const ownerTodayDate = dayInZone(now, ownerEmailSettings.timezone);
        const coachLocalHour = getLocalHour(now, salesCoachSettings.timezone);
        const coachTodayDate = dayInZone(now, salesCoachSettings.timezone);

        const canWork = isModuleEnabled(org, 'work');
        const shouldRunWorkers =
          canWork &&
          (isForceRun
            ? typeParam !== 'manager' &&
              typeParam !== 'owner' &&
              typeParam !== 'sales_coach' &&
              typeParam !== 'overdue_urgency'
            : settings.enabled &&
              workerLocalHour === settings.sendHourLocal &&
              !(settings.skipWeekends && isWeekendDate(targetDate)));

        const shouldRunManager =
          canWork &&
          (isForceRun
            ? typeParam === 'manager'
            : managerSettings.enabled &&
              managerLocalHour === managerSettings.sendHourLocal &&
              !(managerSettings.skipWeekends && isWeekendDate(managerTodayDate)));

        const shouldRunOverdueUrgency =
          canWork &&
          (isForceRun
            ? typeParam === 'overdue_urgency'
            : urgencySettings.enabled &&
              urgencyLocalHour === urgencySettings.sendHourLocal &&
              !(urgencySettings.skipWeekends && isWeekendDate(urgencyTodayDate)));

        const shouldRunOwner = isForceRun
          ? typeParam === 'owner'
          : ownerEmailSettings.enabled &&
            ownerLocalHour === ownerEmailSettings.sendHourLocal &&
            !(ownerEmailSettings.skipWeekends && isWeekendDate(ownerTodayDate));

        const shouldRunSalesCoach =
          isSeePoint &&
          (isForceRun
            ? typeParam === 'sales_coach'
            : salesCoachSettings.enabled &&
              coachLocalHour === salesCoachSettings.sendHourLocal &&
              shouldSendSalesCoachOnDate(coachTodayDate, salesCoachSettings.frequency));

        const shouldCheckPlanChanges =
          canWork && !isForceRun && settings.enabled && settings.notifyChanges;

        if (
          !shouldRunWorkers &&
          !shouldRunManager &&
          !shouldRunOverdueUrgency &&
          !shouldRunOwner &&
          !shouldRunSalesCoach
        ) {
          const changeSummary = shouldCheckPlanChanges
            ? await notifyWorkerPlanChangesForOrganization(org.id, { now }).catch((err) => {
                console.warn('[cron/daily-briefing] Plan change alerts failed:', err);
                return null;
              })
            : null;
          return {
            organizationId: org.id,
            organizationName: org.name,
            status: changeSummary && changeSummary.sentCount > 0 ? 'plan_changes_notified' : 'skipped',
            reason:
              !settings.enabled &&
              !managerSettings.enabled &&
              !urgencySettings.enabled &&
              !ownerEmailSettings.enabled &&
              !salesCoachSettings.enabled
                ? 'briefing_disabled'
                : `outside_hour_${workerLocalHour}_expected_${settings.sendHourLocal}`,
            ...(changeSummary
              ? {
                  planChanges: {
                    checkedDates: changeSummary.checkedDates,
                    sentCount: changeSummary.sentCount,
                    failedCount: changeSummary.failedCount,
                  },
                }
              : {}),
          };
        }

        // Keep SeePoint Google Sheets plan & sales fresh right before dispatching briefings, urgencies, or manager recap
        if (isSeePointOrganization(org)) {
          if (canWork) {
            try {
              await syncGooglePlanToWorkOrders({ organizationId: org.id });
            } catch (syncErr) {
              console.warn('[cron/daily-briefing] Pre-send Google Sheets plan sync failed:', syncErr);
            }
          }
          try {
            await syncGoogleSalesToCrm({ organizationId: org.id });
          } catch (salesSyncErr) {
            console.warn('[cron/daily-briefing] Pre-send Google Sales sync failed:', salesSyncErr);
          }
        }

        const workerSummary = shouldRunWorkers
          ? await sendDailyBriefingsForOrganization(org.id, {
              targetDate,
              force: isForceRun,
            })
          : null;

        const managerSummary = shouldRunManager
          ? await sendManagerMorningDigestForOrganization(org.id, {
              force: isForceRun,
            })
          : undefined;

        const urgencySummary = shouldRunOverdueUrgency
          ? await sendOverdueUrgenciesForOrganization(org.id, {
              now,
              force: isForceRun,
            }).catch((err) => {
              console.warn('[cron/daily-briefing] Overdue urgency send failed:', err);
              return undefined;
            })
          : undefined;

        const ownerSummary = shouldRunOwner
          ? await sendOwnerExecutiveDigestForOrganization(org.id, {
              date: ownerTodayDate,
              force: isForceRun,
            })
          : undefined;

        const salesCoachSummary = shouldRunSalesCoach
          ? await sendSalespersonActionPlans({
              organizationId: org.id,
              isManual: isForceRun,
              useAi: true,
            }).catch((err) => {
              console.warn('[cron/daily-briefing] Salesperson coach email send failed:', err);
              return undefined;
            })
          : undefined;

        const changeSummary = shouldCheckPlanChanges
          ? await notifyWorkerPlanChangesForOrganization(org.id, { now }).catch((err) => {
              console.warn('[cron/daily-briefing] Post-briefing plan change alerts failed:', err);
              return null;
            })
          : null;

        return {
          organizationId: org.id,
          organizationName: org.name,
          status: 'processed',
          ...(workerSummary
            ? {
                targetDate: workerSummary.targetDate,
                recipientsCount: workerSummary.recipientsCount,
                sentCount: workerSummary.sentCount,
                skippedAlreadySentCount: workerSummary.skippedAlreadySentCount,
              }
            : {}),
          ...(changeSummary
            ? {
                planChanges: {
                  checkedDates: changeSummary.checkedDates,
                  sentCount: changeSummary.sentCount,
                  failedCount: changeSummary.failedCount,
                },
              }
            : {}),
          ...(managerSummary
            ? {
                managerDigest: {
                  auditedDate: managerSummary.auditedDate,
                  sentCount: managerSummary.sentCount,
                  skippedAlreadySentCount: managerSummary.skippedAlreadySentCount,
                  skippedEmpty: managerSummary.skippedEmpty,
                },
              }
            : {}),
          ...(urgencySummary
            ? {
                overdueUrgency: {
                  todayDate: urgencySummary.todayDate,
                  sentCount: urgencySummary.sentCount,
                  skippedAlreadySentCount: urgencySummary.skippedAlreadySentCount,
                  recipientsCount: urgencySummary.recipientsCount,
                  totalOverdueOrders: urgencySummary.totalOverdueOrders,
                },
              }
            : {}),
          ...(ownerSummary
            ? {
                ownerDigest: {
                  date: ownerSummary.date,
                  sentCount: ownerSummary.sentCount,
                  skippedAlreadySentCount: ownerSummary.skippedAlreadySentCount,
                  recipientsCount: ownerSummary.recipientsCount,
                },
              }
            : {}),
          ...(salesCoachSummary
            ? {
                salesCoach: {
                  date: salesCoachSummary.date,
                  sentCount: salesCoachSummary.sentCount,
                  skippedCount: salesCoachSummary.skippedCount,
                },
              }
            : {}),
        };
      }
    );

    results.push(orgResult);
  }

  return NextResponse.json({
    ok: true,
    executedAt: now.toISOString(),
    results,
  });
}

export async function GET(request: Request) {
  return handleCronExecution(request);
}

export async function POST(request: Request) {
  return handleCronExecution(request);
}
