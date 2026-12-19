import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { dayInZone } from '../field-planning/profile';
import { sendTransactionalEmail } from '../email';
import { isValidEmailAddress } from '../email-policy';
import { workPriorityLabels, workTypeLabels } from '../work';
import { czechFirstNameVocative } from './briefing-ack';
import { formatOverdueDaysLabel } from './overdue';
import {
  DEFAULT_BRIEFING_TIMEZONE,
  addCalendarDays,
  buildEmailActionLink,
  formatCzechFullDate,
  getCurrentMonthOverdueFloorIso,
  getCurrentMonthOverdueStartUtc,
  getDayBoundsUtc,
  isBriefingRecipientAllowed,
  getDailyBriefingSettings,
  loadOrganizationWorkerDirectory,
  matchWorkerAssignment,
  normalizeCzechName,
  resolvePublicAppUrl,
  type BriefingOrderInput,
  type WorkerRecipient,
} from './daily-briefing';
import { resolveCanonicalPersonToken } from '../planner/work-projection';

export const DEFAULT_OVERDUE_URGENCY_HOUR = 8;

export type OverdueUrgencySettings = {
  enabled: boolean;
  sendHourLocal: number;
  timezone: string;
  skipWeekends: boolean;
  minOverdueDays: number;
};

export type OverdueUrgencyTaskItem = {
  workOrderId: string;
  title: string;
  clientName: string;
  workTypeLabel: string;
  priority: string;
  priorityLabel: string;
  scheduledDateIso: string;
  scheduledDateLabel: string;
  overdueDays: number;
  severity: 'critical' | 'warning';
  coWorkers: string[];
  workerReportReason: string | null;
  workerReportBy: string | null;
  lastUrgencySentAt: string | null;
  urgencySentCount: number;
  detailUrl: string;
  completeUrl?: string;
  rescheduleUrl?: string;
};

export type WorkerOverdueUrgency = {
  recipient: WorkerRecipient;
  todayDate: string;
  todayDateLabel: string;
  tasks: OverdueUrgencyTaskItem[];
  criticalCount: number;
  maxOverdueDays: number;
  myTasksUrl: string;
  workOverdueUrl: string;
  completeAllUrl?: string;
  rescheduleAllUrl?: string;
  unassignedOverdueTasks?: Array<{
    workOrderId: string;
    title: string;
    clientName: string;
    scheduledDateLabel: string;
    overdueDays: number;
    detailUrl: string;
  }>;
};

export type UnmatchedWorkerOverdueGroup = {
  workerName: string;
  taskCount: number;
  maxOverdueDays: number;
  orderIds: string[];
};

export type OverdueUrgencyAssembly = {
  todayDate: string;
  todayDateLabel: string;
  totalOverdueOrders: number;
  urgencies: WorkerOverdueUrgency[];
  unassignedTasks: Array<{
    workOrderId: string;
    title: string;
    clientName: string;
    scheduledDateIso: string;
    scheduledDateLabel: string;
    overdueDays: number;
    detailUrl: string;
  }>;
  unmatchedWorkers: UnmatchedWorkerOverdueGroup[];
};

function escapeHtml(value: string): string {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return value.replace(/[&<>"']/g, (ch) => entities[ch]);
}

function asPcRecord(input: unknown): Record<string, unknown> {
  return input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

function czechUnmarkedTasksPhrase(count: number): string {
  if (count === 1) return '1 neoznačený úkol';
  if (count >= 2 && count <= 4) return `${count} neoznačené úkoly`;
  return `${count} neoznačených úkolů`;
}

export function sanitizeOverdueUrgencySettings(
  input: unknown,
  organizationId?: string
): OverdueUrgencySettings {
  const obj = asPcRecord(input);
  const defaultEnabled = organizationId === 'org_seepoint_default';
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : defaultEnabled;

  let sendHourLocal = DEFAULT_OVERDUE_URGENCY_HOUR;
  if (typeof obj.sendHourLocal === 'number' && Number.isFinite(obj.sendHourLocal)) {
    sendHourLocal = Math.min(23, Math.max(0, Math.round(obj.sendHourLocal)));
  }

  let timezone = DEFAULT_BRIEFING_TIMEZONE;
  if (typeof obj.timezone === 'string' && obj.timezone.trim()) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: obj.timezone.trim() }).format();
      timezone = obj.timezone.trim();
    } catch {
      timezone = DEFAULT_BRIEFING_TIMEZONE;
    }
  }

  const skipWeekends = typeof obj.skipWeekends === 'boolean' ? obj.skipWeekends : true;
  let minOverdueDays = 1;
  if (typeof obj.minOverdueDays === 'number' && Number.isFinite(obj.minOverdueDays)) {
    minOverdueDays = Math.min(14, Math.max(1, Math.round(obj.minOverdueDays)));
  }

  return {
    enabled,
    sendHourLocal,
    timezone,
    skipWeekends,
    minOverdueDays,
  };
}

export async function getOverdueUrgencySettings(
  organizationId: string
): Promise<OverdueUrgencySettings> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { plannerDefaults: true },
  });
  const defaults = asPcRecord(org?.plannerDefaults);
  return sanitizeOverdueUrgencySettings(defaults.overdueUrgency, organizationId);
}

export async function saveOverdueUrgencySettings(
  organizationId: string,
  input: Partial<OverdueUrgencySettings>
): Promise<OverdueUrgencySettings> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { plannerDefaults: true },
  });
  const defaults = asPcRecord(org?.plannerDefaults);
  const current = sanitizeOverdueUrgencySettings(defaults.overdueUrgency, organizationId);
  const merged = sanitizeOverdueUrgencySettings({ ...current, ...input }, organizationId);

  await prisma.organization.update({
    where: { id: organizationId },
    data: {
      plannerDefaults: {
        ...defaults,
        overdueUrgency: merged,
      } as Prisma.InputJsonValue,
    },
  });

  return merged;
}

export function computeCalendarOverdueDays(
  scheduledDateIso: string,
  todayDateIso: string
): number {
  const schedMs = new Date(`${scheduledDateIso}T00:00:00Z`).getTime();
  const todayMs = new Date(`${todayDateIso}T00:00:00Z`).getTime();
  if (!Number.isFinite(schedMs) || !Number.isFinite(todayMs) || schedMs >= todayMs) {
    return 0;
  }
  return Math.max(1, Math.round((todayMs - schedMs) / (24 * 60 * 60 * 1000)));
}

export function assembleOverdueUrgencies(input: {
  organizationId?: string;
  todayDate: string;
  overdueOrders: BriefingOrderInput[];
  directory: WorkerRecipient[];
  minOverdueDays?: number;
  baseUrl?: string;
  timezone?: string;
}): OverdueUrgencyAssembly {
  const baseUrl = (input.baseUrl || resolvePublicAppUrl()).replace(/\/+$/, '');
  const timezone = input.timezone || DEFAULT_BRIEFING_TIMEZONE;
  const minOverdueDays = Math.max(1, input.minOverdueDays ?? 1);
  const todayDateLabel = formatCzechFullDate(input.todayDate);

  const buckets = new Map<
    string,
    {
      recipient: WorkerRecipient;
      tasks: OverdueUrgencyTaskItem[];
      coveredOrderIds: Set<string>;
    }
  >();

  const unmatchedMap = new Map<
    string,
    { workerName: string; orderIds: Set<string>; maxOverdueDays: number }
  >();
  const unassignedTasks: OverdueUrgencyAssembly['unassignedTasks'] = [];
  let qualifyingOrderCount = 0;

  const currentMonthFloorIso = getCurrentMonthOverdueFloorIso(input.todayDate);

  for (const order of input.overdueOrders) {
    if (order.status === 'DONE' || order.status === 'CANCELLED') continue;
    const schedIso = dayInZone(order.scheduledAt, timezone);
    if (schedIso < currentMonthFloorIso) continue;
    const overdueDays = computeCalendarOverdueDays(schedIso, input.todayDate);
    if (overdueDays < minOverdueDays) continue;

    qualifyingOrderCount++;
    const schedLabel = formatCzechFullDate(schedIso);
    const pc = asPcRecord(order.planningConstraints);
    const workerReportReason =
      typeof pc.lastWorkerReason === 'string' && pc.lastWorkerReason.trim()
        ? pc.lastWorkerReason.trim()
        : typeof pc.lastWorkerNote === 'string' && pc.lastWorkerNote.trim()
        ? pc.lastWorkerNote.trim()
        : null;
    const workerReportBy =
      typeof pc.lastWorkerReportBy === 'string' && pc.lastWorkerReportBy.trim()
        ? pc.lastWorkerReportBy.trim()
        : null;
    const lastUrgencySentAt =
      typeof pc.lastUrgencySentAt === 'string' ? pc.lastUrgencySentAt : null;
    const urgencySentCount =
      typeof pc.urgencySentCount === 'number' && Number.isFinite(pc.urgencySentCount)
        ? pc.urgencySentCount
        : 0;

    const cleanAssignments = order.assignments.filter((a) => a.workerName.trim().length > 0);
    if (cleanAssignments.length === 0) {
      unassignedTasks.push({
        workOrderId: order.id,
        title: order.title,
        clientName: order.clientName,
        scheduledDateIso: schedIso,
        scheduledDateLabel: schedLabel,
        overdueDays,
        detailUrl: `${baseUrl}/work/${order.id}`,
      });
      continue;
    }

    const allWorkerNames = cleanAssignments.map((a) => a.workerName.trim());

    for (const assignment of cleanAssignments) {
      const matches = matchWorkerAssignment(assignment, input.directory);
      if (matches.length === 0) {
        const key = normalizeCzechName(assignment.workerName);
        if (key) {
          const prev = unmatchedMap.get(key) || {
            workerName: assignment.workerName.trim(),
            orderIds: new Set<string>(),
            maxOverdueDays: 0,
          };
          prev.orderIds.add(order.id);
          prev.maxOverdueDays = Math.max(prev.maxOverdueDays, overdueDays);
          unmatchedMap.set(key, prev);
        }
        continue;
      }

      for (const recipient of matches) {
        const emailKey = recipient.email.toLowerCase();
        let bucket = buckets.get(emailKey);
        if (!bucket) {
          bucket = {
            recipient,
            tasks: [],
            coveredOrderIds: new Set<string>(),
          };
          buckets.set(emailKey, bucket);
        }
        if (bucket.coveredOrderIds.has(order.id)) continue;
        bucket.coveredOrderIds.add(order.id);

        const coWorkers = allWorkerNames.filter(
          (w) =>
            normalizeCzechName(w) !== normalizeCzechName(recipient.fullName) &&
            normalizeCzechName(w) !== normalizeCzechName(recipient.firstName)
        );

        bucket.tasks.push({
          workOrderId: order.id,
          title: order.title,
          clientName: order.clientName,
          workTypeLabel:
            workTypeLabels[order.workType as keyof typeof workTypeLabels] || order.workType,
          priority: order.priority,
          priorityLabel:
            workPriorityLabels[order.priority as keyof typeof workPriorityLabels] ||
            order.priority,
          scheduledDateIso: schedIso,
          scheduledDateLabel: schedLabel,
          overdueDays,
          severity: overdueDays >= 3 ? 'critical' : 'warning',
          coWorkers,
          workerReportReason,
          workerReportBy,
          lastUrgencySentAt,
          urgencySentCount,
          detailUrl: `${baseUrl}/work/${order.id}`,
          completeUrl: buildEmailActionLink(
            input.organizationId,
            order.id,
            'complete',
            recipient,
            baseUrl
          ),
          rescheduleUrl: buildEmailActionLink(
            input.organizationId,
            order.id,
            'reschedule',
            recipient,
            baseUrl
          ),
        });
      }
    }
  }

  unassignedTasks.sort((a, b) => b.overdueDays - a.overdueDays || a.title.localeCompare(b.title, 'cs'));

  const urgencies: WorkerOverdueUrgency[] = [...buckets.values()]
    .filter((b) => b.tasks.length > 0)
    .map((b) => {
      b.tasks.sort((a, bTask) => {
        if (bTask.overdueDays !== a.overdueDays) return bTask.overdueDays - a.overdueDays;
        return a.title.localeCompare(bTask.title, 'cs');
      });

      const allOrderIds = b.tasks.map((t) => t.workOrderId);
      if (allOrderIds.length > 1) {
        b.tasks = b.tasks.map((t) => ({
          ...t,
          completeUrl: buildEmailActionLink(
            input.organizationId,
            allOrderIds,
            'complete',
            b.recipient,
            baseUrl,
            t.workOrderId
          ),
          rescheduleUrl: buildEmailActionLink(
            input.organizationId,
            allOrderIds,
            'reschedule',
            b.recipient,
            baseUrl,
            t.workOrderId
          ),
        }));
      }

      const isManager = ['ADMIN', 'MANAGER'].includes(b.recipient.role);
      const criticalCount = b.tasks.filter((t) => t.severity === 'critical').length;
      const maxOverdueDays = b.tasks.reduce((max, t) => Math.max(max, t.overdueDays), 0);

      return {
        recipient: b.recipient,
        todayDate: input.todayDate,
        todayDateLabel,
        tasks: b.tasks,
        criticalCount,
        maxOverdueDays,
        myTasksUrl: `${baseUrl}/my-tasks`,
        workOverdueUrl: `${baseUrl}/work?filter=overdue`,
        completeAllUrl: buildEmailActionLink(
          input.organizationId,
          allOrderIds,
          'complete',
          b.recipient,
          baseUrl
        ),
        rescheduleAllUrl: buildEmailActionLink(
          input.organizationId,
          allOrderIds,
          'reschedule',
          b.recipient,
          baseUrl
        ),
        ...(isManager && unassignedTasks.length > 0
          ? {
              unassignedOverdueTasks: unassignedTasks.map((u) => ({
                workOrderId: u.workOrderId,
                title: u.title,
                clientName: u.clientName,
                scheduledDateLabel: u.scheduledDateLabel,
                overdueDays: u.overdueDays,
                detailUrl: u.detailUrl,
              })),
            }
          : {}),
      };
    })
    .sort((a, b) => b.tasks.length - a.tasks.length || b.maxOverdueDays - a.maxOverdueDays);

  const unmatchedWorkers: UnmatchedWorkerOverdueGroup[] = [...unmatchedMap.values()]
    .map((u) => ({
      workerName: u.workerName,
      taskCount: u.orderIds.size,
      maxOverdueDays: u.maxOverdueDays,
      orderIds: [...u.orderIds],
    }))
    .sort((a, b) => b.taskCount - a.taskCount);

  return {
    todayDate: input.todayDate,
    todayDateLabel,
    totalOverdueOrders: qualifyingOrderCount,
    urgencies,
    unassignedTasks,
    unmatchedWorkers,
  };
}

export function renderOverdueUrgencyEmail(
  urgency: WorkerOverdueUrgency,
  organizationName: string,
  options?: { isTest?: boolean }
): { subject: string; html: string; text: string } {
  const prefix = options?.isTest ? '[TEST] ' : '';
  const countPhrase = czechUnmarkedTasksPhrase(urgency.tasks.length);
  const vocativeName = czechFirstNameVocative(urgency.recipient.firstName);
  const isManager = ['ADMIN', 'MANAGER'].includes(urgency.recipient.role);
  const primaryAppUrl = isManager ? urgency.workOverdueUrl : urgency.myTasksUrl;

  const subject = `${prefix}🚨 URGENCE: Nemáš označené úkoly po termínu jako hotové (${countPhrase})`;

  const batchBarHtml =
    urgency.completeAllUrl || urgency.rescheduleAllUrl
      ? `<div style="margin:0 0 16px;padding:14px 16px;border-radius:14px;background:#fef2f2;border:1px solid #fca5a5;">
          <div style="font-size:12px;font-weight:900;color:#991b1b;margin-bottom:8px;text-transform:uppercase;letter-spacing:0.04em;">
            ⚡ Rychlé vyřešení všech úkolů po termínu jedním kliknutím:
          </div>
          <div>
            ${
              urgency.completeAllUrl
                ? `<a href="${escapeHtml(urgency.completeAllUrl)}" style="display:inline-block;margin:0 8px 6px 0;padding:11px 16px;border-radius:10px;background:#059669;color:#ffffff;font-size:13px;font-weight:800;text-decoration:none;">✅ Označit vybrané / VŠECHNY jako HOTOVÉ (${urgency.tasks.length})</a>`
                : ''
            }
            ${
              urgency.rescheduleAllUrl
                ? `<a href="${escapeHtml(urgency.rescheduleAllUrl)}" style="display:inline-block;margin:0 0 6px 0;padding:11px 14px;border-radius:10px;background:#d97706;color:#ffffff;font-size:12.5px;font-weight:800;text-decoration:none;">📝 Nahlásit důvod (nestihlo se)</a>`
                : ''
            }
          </div>
        </div>`
      : '';

  const cardsHtml = urgency.tasks
    .map((task, idx) => {
      const isCrit = task.severity === 'critical';
      const cardBorder = isCrit ? '#fca5a5' : '#fcd34d';
      const cardBg = isCrit ? '#fff1f2' : '#fffbeb';
      const badgeBg = isCrit ? '#dc2626' : '#d97706';
      const overdueLabel = formatOverdueDaysLabel(task.overdueDays);

      const metaParts: string[] = [
        `Klient: <strong>${escapeHtml(task.clientName)}</strong>`,
        `Původní termín: <strong>${escapeHtml(task.scheduledDateLabel)}</strong>`,
      ];
      if (task.coWorkers.length > 0) {
        metaParts.push(`Spolu s: ${escapeHtml(task.coWorkers.join(', '))}`);
      }

      const btns: string[] = [];
      if (task.completeUrl) {
        btns.push(
          `<a href="${escapeHtml(task.completeUrl)}" style="display:inline-block;margin:6px 6px 0 0;padding:9px 14px;border-radius:9px;background:#059669;color:#ffffff;font-size:12.5px;font-weight:800;text-decoration:none;">✅ Hotovo (zazelenat)</a>`
        );
      }
      if (task.rescheduleUrl) {
        btns.push(
          `<a href="${escapeHtml(task.rescheduleUrl)}" style="display:inline-block;margin:6px 6px 0 0;padding:9px 14px;border-radius:9px;background:#d97706;color:#ffffff;font-size:12.5px;font-weight:800;text-decoration:none;">📝 Nestihlo se / Důvod</a>`
        );
      }
      btns.push(
        `<a href="${escapeHtml(task.detailUrl)}" style="display:inline-block;margin:6px 0 0 0;padding:9px 12px;border-radius:9px;background:#ffffff;border:1px solid #cbd5e1;color:#334155;font-size:12px;font-weight:700;text-decoration:none;">Detail →</a>`
      );

      return `
        <div style="margin:0 0 12px;border:1px solid ${cardBorder};border-radius:14px;padding:14px 16px;background:${cardBg};">
          <div style="margin:0 0 6px;">
            <span style="display:inline-block;padding:3px 9px;border-radius:999px;background:${badgeBg};color:#ffffff;font-size:11px;font-weight:900;margin-right:6px;text-transform:uppercase;">
              ${isCrit ? '🔴 Kritické' : '🟠 Po termínu'} · ${escapeHtml(overdueLabel)} po termínu
            </span>
            <span style="display:inline-block;padding:3px 9px;border-radius:999px;background:#ffffff;color:#475569;border:1px solid #e2e8f0;font-size:11px;font-weight:700;">
              ${escapeHtml(task.workTypeLabel)}
            </span>
          </div>
          <div style="font-size:15.5px;font-weight:900;color:#0f172a;margin:0 0 5px;">
            ${idx + 1}. ${escapeHtml(task.title)}
          </div>
          <div style="font-size:12.5px;color:#334155;line-height:1.5;">
            ${metaParts.join(' · ')}
          </div>
          ${
            task.workerReportReason
              ? `<div style="margin-top:7px;padding:7px 10px;border-radius:8px;background:#ffffff;border:1px solid #e2e8f0;font-size:12px;color:#475569;">📝 Poslední poznámka${
                  task.workerReportBy ? ` (${escapeHtml(task.workerReportBy)})` : ''
                }: ${escapeHtml(task.workerReportReason)}</div>`
              : `<div style="margin-top:6px;font-size:11.5px;font-weight:700;color:#991b1b;">⚠️ Zatím bez označení „Hotovo“ (v tabulce Plán práce není zeleně).</div>`
          }
          <div style="margin-top:8px;">
            ${btns.join('')}
          </div>
        </div>
      `;
    })
    .join('');

  const unassignedBlockHtml =
    urgency.unassignedOverdueTasks && urgency.unassignedOverdueTasks.length > 0
      ? `<div style="margin:18px 0 6px;border:1px solid #cbd5e1;border-radius:14px;padding:14px 16px;background:#f8fafc;">
          <div style="font-size:11.5px;font-weight:900;text-transform:uppercase;color:#475569;margin-bottom:8px;">
            📋 Nepřiřazené úkoly po termínu v tabulce Plán práce (${urgency.unassignedOverdueTasks.length})
          </div>
          ${urgency.unassignedOverdueTasks
            .map(
              (u) => `
              <div style="margin:0 0 6px;font-size:12.5px;color:#1e293b;">
                • <a href="${escapeHtml(u.detailUrl)}" style="color:#0284c7;font-weight:800;text-decoration:none;">${escapeHtml(u.title)}</a>
                <span style="color:#64748b;"> (${escapeHtml(u.scheduledDateLabel)} · ${escapeHtml(formatOverdueDaysLabel(u.overdueDays))} po termínu)</span>
              </div>`
            )
            .join('')}
        </div>`
      : '';

  const html = `
    <div style="margin:0;background:#f1f5f9;padding:24px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
      <div style="max-width:640px;margin:0 auto;border-radius:18px;overflow:hidden;background:#ffffff;border:1px solid #fecaca;box-shadow:0 6px 18px rgba(153,27,27,0.08);">
        <div style="background:linear-gradient(135deg,#7f1d1d 0%,#991b1b 55%,#b45309 100%);padding:24px 24px 20px;color:#ffffff;">
          <div style="font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#fde68a;margin-bottom:6px;">
            ${escapeHtml(organizationName)} · Urgence neoznačených úkolů${options?.isTest ? ' (TEST)' : ''}
          </div>
          <h1 style="margin:0 0 8px;font-size:21px;line-height:1.25;font-weight:900;color:#ffffff;">
            🚨 Chybí označit ${escapeHtml(countPhrase)} po termínu
          </h1>
          <p style="margin:0 0 14px;font-size:14px;line-height:1.55;color:#fee2e2;">
            Ahoj <strong style="color:#ffffff;">${escapeHtml(vocativeName)}</strong>, v systému SeePoint OS i ve sdílené tabulce <strong>Plán práce</strong> zůstávají u tvého jména neuzavřené úkoly po termínu (nejsou označené zeleně jako hotové).
          </p>
          <div style="padding:10px 14px;border-radius:10px;background:rgba(0,0,0,0.22);font-size:12.5px;color:#ffffff;font-weight:700;">
            📌 Celkem po termínu: ${urgency.tasks.length}${
              urgency.criticalCount > 0 ? `  ·  🔴 Kritické (3+ dny): ${urgency.criticalCount}` : ''
            }  ·  Nejstarší: ${escapeHtml(formatOverdueDaysLabel(urgency.maxOverdueDays))}
          </div>
          <div style="margin-top:12px;">
            <a href="${escapeHtml(primaryAppUrl)}" style="display:inline-block;padding:10px 16px;border-radius:10px;background:#ffffff;color:#991b1b;font-size:13px;font-weight:900;text-decoration:none;">
              Otevřít úkoly po termínu v SeePoint OS →
            </a>
          </div>
        </div>
        <div style="padding:18px 18px 8px;">
          ${batchBarHtml}
          ${cardsHtml}
          ${unassignedBlockHtml}
        </div>
        <div style="padding:14px 24px 22px;font-size:11.5px;line-height:1.55;color:#64748b;text-align:center;">
          Kliknutím na <strong>„✅ Hotovo (zazelenat)“</strong> se úkol okamžitě uzavře v SeePoint OS a <strong>automaticky se podbarví zeleně i ve sdílené Google tabulce Plán práce</strong>. Pokud se úkol nestihl, klikni na <strong>„📝 Nestihlo se / Důvod“</strong>.
        </div>
      </div>
    </div>
  `;

  const textLines = [
    subject,
    `Ahoj ${vocativeName}, v SeePoint OS i v tabulce Plán práce ti zůstává ${countPhrase} po termínu (bez zeleného označení Hotovo):`,
    '',
    ...urgency.tasks.flatMap((t, idx) => [
      `${idx + 1}. [${t.overdueDays} d. po termínu | původně ${t.scheduledDateLabel}] ${t.title} (${t.clientName})`,
      t.completeUrl ? `   Označit HOTOVO (zazelenat): ${t.completeUrl}` : null,
      t.rescheduleUrl ? `   Nestihlo se / Důvod: ${t.rescheduleUrl}` : null,
      `   Detail: ${t.detailUrl}`,
      '',
    ]),
    `Otevřít v SeePoint OS: ${primaryAppUrl}`,
  ].filter((l): l is string => l !== null);

  return {
    subject,
    html,
    text: textLines.join('\n'),
  };
}

const URGENCY_ORDER_SELECT = {
  id: true,
  title: true,
  description: true,
  workType: true,
  priority: true,
  status: true,
  scheduledAt: true,
  clientName: true,
  contactName: true,
  contactPhone: true,
  locationNote: true,
  quantity: true,
  mediaLabel: true,
  ftdUrl: true,
  referenceUrl: true,
  pdfUrl: true,
  planningConstraints: true,
  assignments: { select: { userId: true, workerName: true } },
} as const;

export async function loadOverdueUrgenciesForOrganization(
  organizationId: string,
  options?: {
    now?: Date;
    baseUrl?: string;
    ignoreRecipientFilter?: boolean;
  }
): Promise<OverdueUrgencyAssembly> {
  const [urgencySettings, briefingSettings, directory] = await Promise.all([
    getOverdueUrgencySettings(organizationId),
    getDailyBriefingSettings(organizationId),
    loadOrganizationWorkerDirectory(organizationId),
  ]);

  const now = options?.now ?? new Date();
  const timezone = urgencySettings.timezone || DEFAULT_BRIEFING_TIMEZONE;
  const todayDate = dayInZone(now, timezone);
  const { start: todayStart } = getDayBoundsUtc(todayDate, timezone);
  const lookbackStart = getCurrentMonthOverdueStartUtc(todayDate, timezone);

  const overdueOrders = await prisma.workOrder.findMany({
    where: {
      organizationId,
      status: { notIn: ['DONE', 'CANCELLED'] },
      scheduledAt: { gte: lookbackStart, lt: todayStart },
    },
    select: URGENCY_ORDER_SELECT,
    orderBy: [{ scheduledAt: 'asc' }, { priority: 'desc' }],
  });

  const assembled = assembleOverdueUrgencies({
    organizationId,
    todayDate,
    overdueOrders,
    directory,
    minOverdueDays: urgencySettings.minOverdueDays,
    baseUrl: options?.baseUrl,
    timezone,
  });

  if (options?.ignoreRecipientFilter) {
    return assembled;
  }

  return {
    ...assembled,
    urgencies: assembled.urgencies.filter((u) =>
      isBriefingRecipientAllowed(u.recipient.email, briefingSettings)
    ),
  };
}

export type SendOverdueUrgencyResult = {
  todayDate: string;
  todayDateLabel: string;
  totalOverdueOrders: number;
  recipientsCount: number;
  sentCount: number;
  skippedAlreadySentCount: number;
  skippedEnvCount: number;
  failedCount: number;
  unmatchedWorkers: UnmatchedWorkerOverdueGroup[];
  unassignedCount: number;
  deliveries: Array<{
    recipientEmail: string;
    recipientName: string;
    taskCount: number;
    maxOverdueDays: number;
    status: 'sent' | 'already_sent' | 'skipped_env' | 'failed';
    error?: string;
  }>;
};

export async function sendOverdueUrgenciesForOrganization(
  organizationId: string,
  options?: {
    now?: Date;
    force?: boolean;
    recipientEmail?: string;
    testRecipientEmail?: string;
    baseUrl?: string;
  }
): Promise<SendOverdueUrgencyResult> {
  const now = options?.now ?? new Date();
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { name: true },
  });
  const organizationName = org?.name || 'SeePoint OS';

  const assembly = await loadOverdueUrgenciesForOrganization(organizationId, {
    now,
    baseUrl: options?.baseUrl,
    ignoreRecipientFilter: Boolean(options?.recipientEmail || options?.testRecipientEmail),
  });

  const deliveries: SendOverdueUrgencyResult['deliveries'] = [];
  let sentCount = 0;
  let skippedAlreadySentCount = 0;
  let skippedEnvCount = 0;
  let failedCount = 0;

  // Test preview mode
  if (options?.testRecipientEmail) {
    const testEmail = options.testRecipientEmail.trim().toLowerCase();
    if (!isValidEmailAddress(testEmail)) {
      throw new Error('Zadaný testovací e-mail nemá platný formát.');
    }
    const baseUrl = (options.baseUrl || resolvePublicAppUrl()).replace(/\/+$/, '');
    const own = assembly.urgencies.find((u) => u.recipient.email === testEmail);
    const sampleSource = own || assembly.urgencies[0];
    const isOwn = Boolean(own);

    const sampleUrgency: WorkerOverdueUrgency = sampleSource
      ? {
          ...sampleSource,
          completeAllUrl: isOwn ? sampleSource.completeAllUrl : undefined,
          rescheduleAllUrl: isOwn ? sampleSource.rescheduleAllUrl : undefined,
          tasks: isOwn
            ? sampleSource.tasks
            : sampleSource.tasks.map((t) => ({
                ...t,
                completeUrl: undefined,
                rescheduleUrl: undefined,
              })),
          recipient: { ...sampleSource.recipient, email: testEmail },
        }
      : {
          recipient: {
            key: 'test-urgency',
            fullName: 'Testovací příjemce',
            firstName: 'Testovací',
            lastName: 'příjemce',
            email: testEmail,
            role: 'ADMIN',
          },
          todayDate: assembly.todayDate,
          todayDateLabel: assembly.todayDateLabel,
          criticalCount: 1,
          maxOverdueDays: 4,
          myTasksUrl: `${baseUrl}/my-tasks`,
          workOverdueUrl: `${baseUrl}/work?filter=overdue`,
          tasks: [
            {
              workOrderId: 'sample-overdue-1',
              title: 'Ukázkový neoznačený úkol po termínu (chybí zelená v tabulce)',
              clientName: organizationName,
              workTypeLabel: 'Instalace',
              priority: 'HIGH',
              priorityLabel: 'Vysoká',
              scheduledDateIso: addCalendarDays(assembly.todayDate, -4),
              scheduledDateLabel: formatCzechFullDate(addCalendarDays(assembly.todayDate, -4)),
              overdueDays: 4,
              severity: 'critical',
              coWorkers: [],
              workerReportReason: null,
              workerReportBy: null,
              lastUrgencySentAt: null,
              urgencySentCount: 0,
              detailUrl: `${baseUrl}/work?filter=overdue`,
            },
          ],
        };

    const rendered = renderOverdueUrgencyEmail(sampleUrgency, organizationName, { isTest: true });
    const result = await sendTransactionalEmail({
      to: testEmail,
      bcc: [],
      subject: rendered.subject,
      message: rendered.text,
      customHtml: rendered.html,
      template: 'worker-overdue-urgency',
      organizationId,
      allowPlatformFallback: true,
      metadata: {
        todayDate: assembly.todayDate,
        isTest: true,
        taskCount: sampleUrgency.tasks.length,
      },
    });

    if (result.status === 'sent') sentCount = 1;
    else skippedEnvCount = 1;

    deliveries.push({
      recipientEmail: testEmail,
      recipientName: sampleUrgency.recipient.fullName,
      taskCount: sampleUrgency.tasks.length,
      maxOverdueDays: sampleUrgency.maxOverdueDays,
      status: result.status === 'sent' ? 'sent' : 'skipped_env',
    });

    return {
      todayDate: assembly.todayDate,
      todayDateLabel: assembly.todayDateLabel,
      totalOverdueOrders: assembly.totalOverdueOrders,
      recipientsCount: 1,
      sentCount,
      skippedAlreadySentCount,
      skippedEnvCount,
      failedCount,
      unmatchedWorkers: assembly.unmatchedWorkers,
      unassignedCount: assembly.unassignedTasks.length,
      deliveries,
    };
  }

  const targetFilterEmail = options?.recipientEmail?.trim().toLowerCase() || null;
  const targetUrgencies = targetFilterEmail
    ? assembly.urgencies.filter((u) => u.recipient.email.toLowerCase() === targetFilterEmail)
    : assembly.urgencies;

  const alreadySentEmails = new Set<string>();
  if (!options?.force && targetUrgencies.length > 0) {
    const recentLogs = await prisma.emailLog.findMany({
      where: {
        organizationId,
        template: 'worker-overdue-urgency',
        status: 'SENT',
        sentAt: { gte: new Date(now.getTime() - 20 * 60 * 60 * 1000) },
      },
      select: { recipient: true, metadata: true },
    });
    for (const log of recentLogs) {
      const meta = asPcRecord(log.metadata);
      if (meta.todayDate === assembly.todayDate && meta.isTest !== true) {
        alreadySentEmails.add(log.recipient.trim().toLowerCase());
      }
    }
  }

  const nudgedOrderIds = new Set<string>();

  for (const urgency of targetUrgencies) {
    const emailLower = urgency.recipient.email.toLowerCase();
    if (alreadySentEmails.has(emailLower)) {
      skippedAlreadySentCount++;
      deliveries.push({
        recipientEmail: urgency.recipient.email,
        recipientName: urgency.recipient.fullName,
        taskCount: urgency.tasks.length,
        maxOverdueDays: urgency.maxOverdueDays,
        status: 'already_sent',
      });
      continue;
    }

    const rendered = renderOverdueUrgencyEmail(urgency, organizationName);
    const idempHash = crypto
      .createHash('sha256')
      .update(`${organizationId}:overdue-urgency:${assembly.todayDate}:${emailLower}`)
      .digest('hex')
      .slice(0, 16);

    try {
      const result = await sendTransactionalEmail({
        to: urgency.recipient.email,
        bcc: [],
        subject: rendered.subject,
        message: rendered.text,
        customHtml: rendered.html,
        template: 'worker-overdue-urgency',
        organizationId,
        allowPlatformFallback: true,
        idempotencyKey: options?.force
          ? undefined
          : `overdue-urgency/${assembly.todayDate}/${idempHash}`,
        metadata: {
          todayDate: assembly.todayDate,
          recipientName: urgency.recipient.fullName,
          taskCount: urgency.tasks.length,
          criticalCount: urgency.criticalCount,
          maxOverdueDays: urgency.maxOverdueDays,
          isManual: Boolean(options?.force),
          isTest: false,
        },
      });

      if (result.status === 'sent') {
        sentCount++;
        urgency.tasks.forEach((t) => nudgedOrderIds.add(t.workOrderId));
        deliveries.push({
          recipientEmail: urgency.recipient.email,
          recipientName: urgency.recipient.fullName,
          taskCount: urgency.tasks.length,
          maxOverdueDays: urgency.maxOverdueDays,
          status: 'sent',
        });
      } else {
        skippedEnvCount++;
        deliveries.push({
          recipientEmail: urgency.recipient.email,
          recipientName: urgency.recipient.fullName,
          taskCount: urgency.tasks.length,
          maxOverdueDays: urgency.maxOverdueDays,
          status: 'skipped_env',
        });
      }
    } catch (err) {
      failedCount++;
      deliveries.push({
        recipientEmail: urgency.recipient.email,
        recipientName: urgency.recipient.fullName,
        taskCount: urgency.tasks.length,
        maxOverdueDays: urgency.maxOverdueDays,
        status: 'failed',
        error: err instanceof Error ? err.message : 'Odeslání urgence selhalo.',
      });
    }
  }

  // Stamp lastUrgencySentAt & urgencySentCount on nudged WorkOrders
  if (nudgedOrderIds.size > 0) {
    const stampIso = now.toISOString();
    const ordersToStamp = await prisma.workOrder.findMany({
      where: { organizationId, id: { in: [...nudgedOrderIds] } },
      select: { id: true, planningConstraints: true },
    });
    for (const ord of ordersToStamp) {
      const prevPc = asPcRecord(ord.planningConstraints);
      const prevCount =
        typeof prevPc.urgencySentCount === 'number' && Number.isFinite(prevPc.urgencySentCount)
          ? prevPc.urgencySentCount
          : 0;
      await prisma.workOrder
        .update({
          where: { id: ord.id },
          data: {
            planningConstraints: {
              ...prevPc,
              lastUrgencySentAt: stampIso,
              urgencySentCount: prevCount + 1,
            } as Prisma.InputJsonValue,
          },
        })
        .catch(() => undefined);
    }
  }

  return {
    todayDate: assembly.todayDate,
    todayDateLabel: assembly.todayDateLabel,
    totalOverdueOrders: assembly.totalOverdueOrders,
    recipientsCount: targetUrgencies.length,
    sentCount,
    skippedAlreadySentCount,
    skippedEnvCount,
    failedCount,
    unmatchedWorkers: assembly.unmatchedWorkers,
    unassignedCount: assembly.unassignedTasks.length,
    deliveries,
  };
}

/**
 * Lightweight personal overdue counter for the currently logged-in user so AppShell
 * can surface a persistent urgency strip whenever a team member has overdue unmarked tasks.
 */
export async function getPersonalOverdueSummaryForUser(params: {
  organizationId: string;
  userId: string;
  userFullName: string;
  userFirstName?: string | null;
  now?: Date;
}): Promise<{ count: number; maxOverdueDays: number }> {
  const now = params.now ?? new Date();
  const todayDate = dayInZone(now, DEFAULT_BRIEFING_TIMEZONE);
  const { start: todayStart } = getDayBoundsUtc(todayDate, DEFAULT_BRIEFING_TIMEZONE);
  const lookbackStart = getCurrentMonthOverdueStartUtc(todayDate, DEFAULT_BRIEFING_TIMEZONE);

  const openOverdue = await prisma.workOrder.findMany({
    where: {
      organizationId: params.organizationId,
      status: { notIn: ['DONE', 'CANCELLED'] },
      scheduledAt: { gte: lookbackStart, lt: todayStart },
    },
    select: {
      id: true,
      scheduledAt: true,
      assignments: { select: { userId: true, workerName: true } },
    },
  });

  if (openOverdue.length === 0) {
    return { count: 0, maxOverdueDays: 0 };
  }

  const normFull = normalizeCzechName(params.userFullName);
  const normFirst = normalizeCzechName(params.userFirstName || params.userFullName.split(/\s+/)[0] || '');
  const singleRecipient: WorkerRecipient = {
    key: params.userId,
    userId: params.userId,
    fullName: params.userFullName,
    firstName: params.userFirstName || params.userFullName.split(/\s+/)[0] || '',
    lastName: params.userFullName.split(/\s+/).slice(1).join(' '),
    email: `${normFirst || 'user'}@local.check`,
    role: 'WORKER',
  };

  let count = 0;
  let maxOverdueDays = 0;

  for (const order of openOverdue) {
    const isMine = order.assignments.some((a) => {
      if (a.userId && a.userId === params.userId) return true;
      const canonical = resolveCanonicalPersonToken(a.workerName);
      if (canonical && normFull && canonical !== normalizeCzechName(a.workerName)) {
        return canonical === normFull;
      }
      return matchWorkerAssignment(a, [singleRecipient]).length > 0;
    });

    if (!isMine) continue;
    const schedIso = dayInZone(order.scheduledAt, DEFAULT_BRIEFING_TIMEZONE);
    const days = computeCalendarOverdueDays(schedIso, todayDate);
    if (days >= 1) {
      count++;
      if (days > maxOverdueDays) maxOverdueDays = days;
    }
  }

  return { count, maxOverdueDays };
}
