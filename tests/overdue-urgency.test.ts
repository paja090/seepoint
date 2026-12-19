import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assembleOverdueUrgencies,
  computeCalendarOverdueDays,
  renderOverdueUrgencyEmail,
  sanitizeOverdueUrgencySettings,
} from '../lib/work/overdue-urgency.ts';
import type { BriefingOrderInput, WorkerRecipient } from '../lib/work/daily-briefing.ts';

test('Overdue Urgency: sanitizeOverdueUrgencySettings applies SeePoint defaults and clamps bounds', () => {
  const spDefaults = sanitizeOverdueUrgencySettings(undefined, 'org_seepoint_default');
  assert.equal(spDefaults.enabled, true);
  assert.equal(spDefaults.sendHourLocal, 8);
  assert.equal(spDefaults.skipWeekends, true);
  assert.equal(spDefaults.minOverdueDays, 1);

  const otherTenant = sanitizeOverdueUrgencySettings(undefined, 'org_other');
  assert.equal(otherTenant.enabled, false);

  const custom = sanitizeOverdueUrgencySettings(
    { enabled: true, sendHourLocal: 9, skipWeekends: false, minOverdueDays: 2 },
    'org_other'
  );
  assert.equal(custom.enabled, true);
  assert.equal(custom.sendHourLocal, 9);
  assert.equal(custom.skipWeekends, false);
  assert.equal(custom.minOverdueDays, 2);
});

test('Overdue Urgency: computeCalendarOverdueDays computes accurate Prague calendar day lag', () => {
  assert.equal(computeCalendarOverdueDays('2026-12-04', '2026-12-16'), 12);
  assert.equal(computeCalendarOverdueDays('2026-12-15', '2026-12-16'), 1);
  assert.equal(computeCalendarOverdueDays('2026-12-16', '2026-12-16'), 0);
  assert.equal(computeCalendarOverdueDays('2026-12-18', '2026-12-16'), 0);
});

test('Overdue Urgency: assembleOverdueUrgencies resolves nicknames, ranks critical tasks first, and renders 1-click green completion email', () => {
  const directory: WorkerRecipient[] = [
    {
      key: 'emp-vladka',
      employeeId: 'emp-vladka',
      userId: 'user-vladka',
      fullName: 'Vladimíra Konečná',
      firstName: 'Vladimíra',
      lastName: 'Konečná',
      email: 'vladka@seepoint.cz',
      role: 'MANAGER',
    },
    {
      key: 'emp-sonik',
      employeeId: 'emp-sonik',
      userId: 'user-sonik',
      fullName: 'Marek Šlapnička',
      firstName: 'Marek',
      lastName: 'Šlapnička',
      email: 'sonik@seepoint.cz',
      role: 'WORKER',
    },
    {
      key: 'emp-marek',
      employeeId: 'emp-marek',
      userId: 'user-marek',
      fullName: 'Marek Konečný',
      firstName: 'Marek',
      lastName: 'Konečný',
      email: 'marek@seepoint.cz',
      role: 'ADMIN',
    },
  ];

  const makeOrder = (
    partial: Partial<BriefingOrderInput> & Pick<BriefingOrderInput, 'id' | 'title' | 'clientName' | 'scheduledAt'>
  ): BriefingOrderInput => ({
    description: partial.title,
    workType: 'INSTALLATION',
    priority: 'NORMAL',
    status: 'PLANNED',
    contactName: null,
    contactPhone: null,
    locationNote: null,
    quantity: null,
    mediaLabel: null,
    ftdUrl: null,
    referenceUrl: null,
    pdfUrl: null,
    planningConstraints: { source: 'GOOGLE_SHEETS_PLAN', completedBySheetColor: false },
    assignments: [],
    ...partial,
  });

  const orders: BriefingOrderInput[] = [
    // 6 days overdue for Vlaďka (critical)
    makeOrder({
      id: 'wo-nfs5',
      title: 'NFS5 – Foto a Dopočítat teplo',
      clientName: 'NFS5',
      priority: 'HIGH',
      scheduledAt: new Date('2026-12-10T07:00:00.000Z'),
      assignments: [{ userId: null, workerName: 'Vlaďka' }],
    }),
    // 2 days overdue for Vlaďka + Sonik (warning)
    makeOrder({
      id: 'wo-dvere',
      title: 'Popisky dveří po celé budově',
      clientName: 'SP',
      scheduledAt: new Date('2026-12-14T07:00:00.000Z'),
      assignments: [
        { userId: null, workerName: 'Vlaďka' },
        { userId: null, workerName: 'Sonik' },
      ],
    }),
    // Unassigned overdue task -> attached to MANAGER/ADMIN urgency emails
    makeOrder({
      id: 'wo-geor',
      title: 'SP – Vyklidit kancelář GEOR',
      clientName: 'SP',
      scheduledAt: new Date('2026-12-10T07:00:00.000Z'),
      assignments: [],
    }),
    // Already DONE -> must be ignored
    makeOrder({
      id: 'wo-done',
      title: 'KFC – instalovat 2 ks cedulí',
      clientName: 'KFC',
      status: 'DONE',
      scheduledAt: new Date('2026-12-14T07:00:00.000Z'),
      assignments: [{ userId: null, workerName: 'Vlaďka' }],
    }),
    // Scheduled for today -> not overdue yet, must be ignored
    makeOrder({
      id: 'wo-today',
      title: 'Dnešní zakázka',
      clientName: 'Aréna',
      scheduledAt: new Date('2026-12-16T07:00:00.000Z'),
      assignments: [{ userId: null, workerName: 'Sonik' }],
    }),
  ];

  const assembly = assembleOverdueUrgencies({
    organizationId: 'org_seepoint_default',
    todayDate: '2026-12-16',
    overdueOrders: orders,
    directory,
    baseUrl: 'https://seepoint.cz',
  });

  assert.equal(assembly.totalOverdueOrders, 3);
  assert.equal(assembly.unassignedTasks.length, 1);
  assert.equal(assembly.urgencies.length, 2);

  // Vlaďka has 2 overdue tasks (6d critical + 2d warning) and receives unassigned summary as MANAGER
  const vladkaUrgency = assembly.urgencies.find((u) => u.recipient.email === 'vladka@seepoint.cz');
  assert.ok(vladkaUrgency);
  assert.equal(vladkaUrgency.tasks.length, 2);
  assert.equal(vladkaUrgency.criticalCount, 1);
  assert.equal(vladkaUrgency.maxOverdueDays, 6);
  assert.equal(vladkaUrgency.tasks[0].workOrderId, 'wo-nfs5');
  assert.equal(vladkaUrgency.tasks[0].severity, 'critical');
  assert.equal(vladkaUrgency.tasks[1].workOrderId, 'wo-dvere');
  assert.equal(vladkaUrgency.tasks[1].severity, 'warning');
  assert.equal(vladkaUrgency.unassignedOverdueTasks?.length, 1);
  assert.ok(vladkaUrgency.completeAllUrl?.includes('/api/work-orders/email-action?token='));

  // Sonik -> Marek Šlapnička (not Marek Konečný!) has 1 overdue task and NO manager unassigned block
  const sonikUrgency = assembly.urgencies.find((u) => u.recipient.email === 'sonik@seepoint.cz');
  assert.ok(sonikUrgency);
  assert.equal(sonikUrgency.tasks.length, 1);
  assert.equal(sonikUrgency.unassignedOverdueTasks, undefined);

  const rendered = renderOverdueUrgencyEmail(vladkaUrgency, 'SeePOINT s.r.o.');
  assert.match(rendered.subject, /URGENCE: Nemáš označené úkoly po termínu jako hotové \(2 neoznačené úkoly\)/);
  assert.match(rendered.html, /Vladimíro/);
  assert.match(rendered.html, /Hotovo \(zazelenat\)/);
  assert.match(rendered.html, /automaticky se podbarví zeleně i ve sdílené Google tabulce Plán práce/);
  assert.match(rendered.html, /SP – Vyklidit kancelář GEOR/);
});

test('Overdue Urgency & Briefings: excludes older previous-month tasks and keeps only current-month tasks', async () => {
  const {
    assembleManagerMorningDigest,
    assembleWorkerBriefings,
    getCurrentMonthOverdueFloorIso,
  } = await import('../lib/work/daily-briefing.ts');

  assert.equal(getCurrentMonthOverdueFloorIso('2026-12-19'), '2026-12-01');
  assert.equal(getCurrentMonthOverdueFloorIso('2026-12-04'), '2026-12-01');
  assert.equal(getCurrentMonthOverdueFloorIso('2027-01-01'), '2026-12-29');
  assert.equal(getCurrentMonthOverdueFloorIso('2027-01-04'), '2027-01-01');

  const directory: WorkerRecipient[] = [
    {
      key: 'emp-vladka',
      employeeId: 'emp-vladka',
      userId: 'user-vladka',
      fullName: 'Vladimíra Konečná',
      firstName: 'Vladimíra',
      lastName: 'Konečná',
      email: 'vladka@seepoint.cz',
      role: 'MANAGER',
    },
  ];

  const novemberOldTask: BriefingOrderInput = {
    id: 'wo-nov-old',
    title: 'Starý listopadový úkol',
    description: 'Starý listopadový úkol',
    workType: 'OTHER',
    priority: 'NORMAL',
    status: 'PLANNED',
    scheduledAt: new Date('2026-11-13T07:00:00.000Z'),
    clientName: 'SP',
    contactName: null,
    contactPhone: null,
    locationNote: null,
    quantity: null,
    mediaLabel: null,
    ftdUrl: null,
    referenceUrl: null,
    pdfUrl: null,
    planningConstraints: { source: 'GOOGLE_SHEETS_PLAN' },
    assignments: [{ userId: null, workerName: 'Vlaďka' }],
  };

  const decemberCurrentMonthTask: BriefingOrderInput = {
    ...novemberOldTask,
    id: 'wo-dec-current',
    title: 'Prosincový neuzavřený úkol',
    scheduledAt: new Date('2026-12-10T07:00:00.000Z'),
  };

  // 1. Morning worker urgency excludes November task, keeps December task
  const urgencyRes = assembleOverdueUrgencies({
    organizationId: 'org_seepoint_default',
    todayDate: '2026-12-19',
    overdueOrders: [novemberOldTask, decemberCurrentMonthTask],
    directory,
  });
  assert.equal(urgencyRes.totalOverdueOrders, 1);
  assert.equal(urgencyRes.urgencies[0].tasks.length, 1);
  assert.equal(urgencyRes.urgencies[0].tasks[0].workOrderId, 'wo-dec-current');

  // 2. 17:00 worker briefing check-out excludes November task, keeps December task
  const briefingRes = assembleWorkerBriefings({
    organizationId: 'org_seepoint_default',
    targetDate: '2026-12-20',
    todayDate: '2026-12-19',
    orders: [],
    todayOrders: [novemberOldTask, decemberCurrentMonthTask],
    fieldPlans: [],
    directory,
  });
  assert.equal(briefingRes.briefings[0].todayOpenTasks?.length, 1);
  assert.equal(briefingRes.briefings[0].todayOpenTasks?.[0].workOrderId, 'wo-dec-current');

  // 3. Manager morning digest excludes November task, keeps December task
  const managerRes = assembleManagerMorningDigest({
    auditedDate: '2026-12-18',
    yesterdayOrders: [],
    olderOverdueOrders: [
      { ...novemberOldTask, updatedAt: new Date('2026-11-13T07:00:00.000Z') },
      { ...decemberCurrentMonthTask, updatedAt: new Date('2026-12-10T07:00:00.000Z') },
    ],
  });
  assert.equal(managerRes.olderOverdueItems?.length, 1);
  assert.equal(managerRes.olderOverdueItems?.[0].workOrderId, 'wo-dec-current');
});

