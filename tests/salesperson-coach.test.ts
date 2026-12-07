import test from 'node:test';
import assert from 'node:assert/strict';
import {
  renderSalespersonActionPlanEmail,
  sanitizeSalespersonCoachSettings,
  shouldSendSalesCoachOnDate,
  type SalespersonActionPlan,
} from '@/lib/sales/salesperson-coach';

test('sanitizeSalespersonCoachSettings applies safe defaults and canonical salesperson emails', () => {
  const settings = sanitizeSalespersonCoachSettings({});
  assert.equal(settings.enabled, false);
  assert.equal(settings.sendHourLocal, 8);
  assert.equal(settings.frequency, 'MONDAYS_THURS');
  assert.equal(settings.timezone, 'Europe/Prague');
  assert.equal(settings.recipientOverrides.MM, 'mirek.mec@seepoint.cz');
  assert.equal(settings.recipientOverrides.M, 'marek.konecny@seepoint.cz');
  assert.equal(settings.recipientOverrides.V, 'vladka.konecna@seepoint.cz');
  assert.equal(settings.recipientOverrides.S, 'silva@seepoint.cz');

  const customized = sanitizeSalespersonCoachSettings({
    enabled: true,
    sendHourLocal: 9,
    frequency: 'MONDAYS',
    recipientOverrides: {
      S: 'Silva.Test@SeePoint.cz',
    },
  });
  assert.equal(customized.enabled, true);
  assert.equal(customized.sendHourLocal, 9);
  assert.equal(customized.frequency, 'MONDAYS');
  assert.equal(customized.recipientOverrides.S, 'silva.test@seepoint.cz');
});

test('shouldSendSalesCoachOnDate evaluates MONDAYS, MONDAYS_THURS, and WEEKDAYS schedules cleanly', () => {
  // 2026-12-07 = Monday, 2026-12-08 = Tuesday, 2026-12-10 = Thursday, 2026-12-12 = Saturday
  assert.equal(shouldSendSalesCoachOnDate('2026-12-07', 'MONDAYS'), true);
  assert.equal(shouldSendSalesCoachOnDate('2026-12-10', 'MONDAYS'), false);

  assert.equal(shouldSendSalesCoachOnDate('2026-12-07', 'MONDAYS_THURS'), true);
  assert.equal(shouldSendSalesCoachOnDate('2026-12-08', 'MONDAYS_THURS'), false);
  assert.equal(shouldSendSalesCoachOnDate('2026-12-10', 'MONDAYS_THURS'), true);
  assert.equal(shouldSendSalesCoachOnDate('2026-12-12', 'MONDAYS_THURS'), false);

  assert.equal(shouldSendSalesCoachOnDate('2026-12-08', 'WEEKDAYS'), true);
  assert.equal(shouldSendSalesCoachOnDate('2026-12-12', 'WEEKDAYS'), false);
});

test('renderSalespersonActionPlanEmail builds clear HTML and plaintext action plan for a salesperson', () => {
  const samplePlan: SalespersonActionPlan = {
    salespersonCode: 'MM',
    displayCode: 'MM',
    salespersonName: 'Miroslav Mec',
    recipientEmail: 'mirek.mec@seepoint.cz',
    generatedAt: '2026-12-07T07:00:00.000Z',
    date: '2026-12-07',
    usedAi: true,
    stats: {
      openOrdersCount: 2,
      openLeadsCount: 1,
      urgentCount: 1,
      waitingForProductionCount: 1,
      waitingForInvoiceCount: 0,
      completedCount: 5,
      inboxSignalsCount: 1,
      crmClientsCount: 88,
    },
    strategyHeadline: 'Dotáhnout objednávku u Popeyes a založit poptávku z info@ pro Komorní scénu Aréna',
    strategySummary: 'Máte 3 aktivní případy a 1 novou poptávku v AI Inboxu.',
    topPriorities: [
      'Založit do tabulky ZAKÁZKY poptávku Komorní scéna Aréna (20 laviček).',
      'Získat tisková data pro Popeyes (CP + PL).',
    ],
    learnedTipForSalesperson: 'Kombinace CP + PL má nejvyšší konverzi při zaslání mapky ploch do 24 h.',
    inboxSignals: [
      {
        id: 'msg_1',
        receivedDateStr: '3. 12.',
        classification: 'NEW_INQUIRY',
        classificationLabel: 'Nová poptávka',
        fromName: 'Kateřina Neumannová',
        fromEmail: 'katerina.neumannova@divadloarena.cz',
        subject: 'lavičky od 6. 12. 27',
        summary: 'Poptávka na 20 ks reklamních laviček.',
        matchedClientName: 'Komorní scéna Aréna',
        hasOpenSheetOrder: false,
        recommendedAction: 'Zapsat zakázku do tabulky a poslat nabídku volných laviček.',
      },
    ],
    deals: [
      {
        orderId: 'ord_1',
        orderNumber: 'GS-001',
        isLead: false,
        clientName: 'Popeyes',
        carrierLabel: 'CP + PL',
        periodLabel: 'prosinec',
        dateRangeLabel: '1. 12. – 31. 12.',
        currentStageLabel: 'Čeká grafika / tisk',
        progressPct: 60,
        priorityBucket: 'PRODUCTION_BLOCKER',
        priorityBadgeLabel: 'Odblokovat výrobu',
        nextActionDateStr: '8. 12.',
        isOverdueAction: false,
        stagnantDays: 4,
        contactLabel: 'Jan Novák',
        sheetNotes: 'Urgovat podklady pro tisk',
        systemContextNote: 'Nabídka v SeePoint OS: 127 680 Kč (ACCEPTED)',
        missingItems: ['Chybí grafika od klienta', 'Chybí předat do tisku'],
        recommendedSteps: [
          'Vyžádat od klienta tiskové PDF v křivkách.',
          'Po kontrole grafiky předat podklady do tisku a zapsat do Plánu práce.',
        ],
        aiTacticalTip: 'Pošlete klientovi rovnou šablonu rozměrů CP + PL, zkrátí to dodání o 2 dny.',
        href: '/offers/off_1',
        clientHref: '/clients?q=Popeyes',
      },
    ],
    seasonalOpportunities: [],
  };

  const rendered = renderSalespersonActionPlanEmail({
    organizationName: 'SeePOINT s.r.o.',
    plan: samplePlan,
    baseUrl: 'https://seepoint.vercel.app',
    freshness: {
      verifiedAt: '2026-12-07T05:30:00.000Z',
      salesSheetSyncAt: '2026-12-07T05:30:00.000Z',
      workPlanSyncAt: '2026-12-07T05:30:00.000Z',
      inboxLastCheckedAt: '2026-12-07T05:30:00.000Z',
      syncedSheetNow: true,
      syncedWorkPlanNow: true,
      syncedInboxNow: true,
      newInboxEmailsCount: 1,
    },
  });

  assert.ok(rendered.subject.includes('Miroslav Mec'));
  assert.ok(rendered.html.includes('Živá data ověřena z Google Tabulek'));
  assert.ok(rendered.html.includes('Komorní scéna Aréna'));
  assert.ok(rendered.html.includes('Chybí grafika od klienta'));
  assert.ok(rendered.html.includes('Pošlete klientovi rovnou šablonu rozměrů'));
  assert.ok(rendered.text.includes('Popeyes'));
});
