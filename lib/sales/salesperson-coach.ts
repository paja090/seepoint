import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { getGeminiApiKey } from '@/lib/ai-gemini';
import { logAIUsage } from '@/lib/ai-usage';
import { sendTransactionalEmail } from '@/lib/email';
import { dateInZone } from '@/lib/planner/time';
import { isSeePointOrganization, syncGooglePlanToWorkOrders } from '@/lib/work/google-sheets-sync';
import {
  CANONICAL_SALESPEOPLE,
  DEFAULT_GOOGLE_SALES_SHEET_URL,
  getGoogleSalesSheetSummary,
  simplifySalesCompanyBrand,
  stripDiacriticsLower,
  syncGoogleSalesToCrm,
  type SalespersonCrmSummary,
} from './google-sales-sync';

export type SalesCoachFrequency = 'MONDAYS' | 'MONDAYS_THURS' | 'WEEKDAYS';

export type SalespersonCoachSettings = {
  enabled: boolean;
  sendHourLocal: number;
  frequency: SalesCoachFrequency;
  timezone: string;
  recipientOverrides: Record<string, string>;
};

export type SalespersonInboxSignal = {
  id: string;
  receivedDateStr: string;
  classification: string;
  classificationLabel: string;
  fromName: string | null;
  fromEmail: string;
  subject: string;
  summary: string;
  matchedClientName: string | null;
  hasOpenSheetOrder: boolean;
  recommendedAction: string;
};

export type SeasonalCrmOpportunity = {
  clientId: string;
  clientName: string;
  href: string;
  outreachTiming: string | null;
  eventTiming: string | null;
  pricingAgreement: string | null;
  lastBudgetLabel: string | null;
  pastOccupanciesCount: number;
  recommendedAction: string;
};

export type DealPriorityBucket =
  | 'URGENT_FOLLOWUP'
  | 'CLOSE_OR_INVOICE'
  | 'PRODUCTION_BLOCKER'
  | 'NEW_LEAD_OR_OFFER';

export type SalesDealActionItem = {
  orderId: string;
  orderNumber: string;
  isLead: boolean;
  clientName: string;
  carrierLabel: string;
  periodLabel: string;
  dateRangeLabel: string | null;
  currentStageLabel: string;
  progressPct: number;
  priorityBucket: DealPriorityBucket;
  priorityBadgeLabel: string;
  nextActionDateStr: string | null;
  isOverdueAction: boolean;
  stagnantDays: number;
  contactLabel: string | null;
  sheetNotes: string | null;
  systemContextNote: string | null;
  missingItems: string[];
  recommendedSteps: string[];
  aiTacticalTip: string | null;
  href: string;
  clientHref: string;
};

export type SalespersonActionPlan = {
  salespersonCode: string;
  displayCode: string;
  salespersonName: string;
  recipientEmail: string | null;
  generatedAt: string;
  date: string;
  usedAi: boolean;
  stats: {
    openOrdersCount: number;
    openLeadsCount: number;
    urgentCount: number;
    waitingForProductionCount: number;
    waitingForInvoiceCount: number;
    completedCount: number;
    inboxSignalsCount: number;
    crmClientsCount: number;
  };
  strategyHeadline: string;
  strategySummary: string;
  topPriorities: string[];
  learnedTipForSalesperson: string;
  inboxSignals: SalespersonInboxSignal[];
  deals: SalesDealActionItem[];
  seasonalOpportunities: SeasonalCrmOpportunity[];
};

export type SalesPlaybookMemory = {
  updatedAt: string;
  runsCount: number;
  learnedPatterns: string[];
  progressedRecently: Array<{
    orderNumber: string;
    clientName: string;
    salespersonCode: string;
    fromStage: string;
    toStage: string;
  }>;
  orderStageHistory: Record<
    string,
    {
      stage: string;
      firstSeenAt: string;
      lastMovedAt: string;
      clientName: string;
      salespersonCode: string;
    }
  >;
};

const CZECH_MONTHS = [
  'leden',
  'únor',
  'březen',
  'duben',
  'květen',
  'červen',
  'červenec',
  'srpen',
  'září',
  'říjen',
  'listopad',
  'prosinec',
];

const PREFERRED_AI_MODELS = ['gemini-3.6-flash', 'gemini-flash-latest', 'gemini-3.5-flash'];

function asObject(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeSalespersonCoachSettings(raw: unknown): SalespersonCoachSettings {
  const o = asObject(raw);
  const enabled = typeof o.enabled === 'boolean' ? o.enabled : false;

  let sendHourLocal = 8;
  if (typeof o.sendHourLocal === 'number' && Number.isFinite(o.sendHourLocal)) {
    sendHourLocal = Math.min(22, Math.max(5, Math.round(o.sendHourLocal)));
  }

  const validFreqs = new Set<SalesCoachFrequency>(['MONDAYS', 'MONDAYS_THURS', 'WEEKDAYS']);
  const frequency: SalesCoachFrequency = validFreqs.has(o.frequency as SalesCoachFrequency)
    ? (o.frequency as SalesCoachFrequency)
    : 'MONDAYS_THURS';

  let timezone = 'Europe/Prague';
  if (typeof o.timezone === 'string' && o.timezone.trim()) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: o.timezone.trim() }).format();
      timezone = o.timezone.trim();
    } catch {
      timezone = 'Europe/Prague';
    }
  }

  const recipientOverrides: Record<string, string> = {};
  for (const sp of CANONICAL_SALESPEOPLE) {
    if (sp.email) {
      recipientOverrides[sp.code] = sp.email.toLowerCase();
    }
  }

  const rawOverrides = asObject(o.recipientOverrides);
  for (const [code, val] of Object.entries(rawOverrides)) {
    if (typeof val === 'string') {
      const clean = val.trim().toLowerCase();
      if (!clean) {
        delete recipientOverrides[code];
      } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
        recipientOverrides[code] = clean;
      }
    }
  }

  return {
    enabled,
    sendHourLocal,
    frequency,
    timezone,
    recipientOverrides,
  };
}

export function shouldSendSalesCoachOnDate(dateStr: string, frequency: SalesCoachFrequency): boolean {
  const d = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  const day = d.getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  if (frequency === 'MONDAYS') return day === 1;
  if (frequency === 'MONDAYS_THURS') return day === 1 || day === 4;
  return day >= 1 && day <= 5;
}

function formatCzDateShort(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });
}

function parseCrmBlockFields(note?: string | null): {
  salespersonCode: string | null;
  industry: string | null;
  outreachTiming: string | null;
  eventTiming: string | null;
  pricingAgreement: string | null;
  lastBudgetLabel: string | null;
} | null {
  if (!note || !note.includes('--- [Google Tabulka CRM] ---')) return null;
  const start = note.indexOf('--- [Google Tabulka CRM] ---');
  const end = note.indexOf('--- [/Google Tabulka CRM] ---');
  const block = end > start ? note.slice(start, end) : note.slice(start);

  const spMatch = block.match(/Obchodník:.*\(([A-Z0-9]+)\)/i);
  const indMatch = block.match(/Odvětví:\s*([^·\n]+)/i);
  const outMatch = block.match(/Termín oslovení:\s*([^\n·]+)/i);
  const evtMatch = block.match(/Termíny akcí:\s*([^·\n]+)/i);
  const agrMatch = block.match(/Ujednání \/ informace:\s*([^\n]+)/i);
  const budMatch = block.match(/Poslední budget \/ ceny:\s*([^\n]+)/i);

  return {
    salespersonCode: spMatch?.[1]?.toUpperCase() || null,
    industry: indMatch?.[1]?.trim() || null,
    outreachTiming: outMatch?.[1]?.trim() || null,
    eventTiming: evtMatch?.[1]?.trim() || null,
    pricingAgreement: agrMatch?.[1]?.trim() || null,
    lastBudgetLabel: budMatch?.[1]?.trim() || null,
  };
}

function classificationLabelCz(cls: string): string {
  switch (cls) {
    case 'NEW_INQUIRY':
      return '🔥 Nová poptávka';
    case 'EXISTING_PROJECT_REPLY':
      return '💬 Odpověď klienta k zakázce';
    case 'GENERAL_COMMUNICATION':
      return '📩 Zpráva od klienta';
    case 'DOCUMENTS':
      return '📎 Podklady / dokumenty';
    case 'INVOICE_BILLING':
      return '🧾 Fakturace';
    default:
      return '📩 E-mail z info@';
  }
}

const IGNORED_AUTOMATED_SENDERS = new Set([
  'neodpovidat@idoklad.cz',
  'payments-noreply@google.com',
  'samofakturace@ppl.cz',
  'notifikace@datovka.gov.cz',
  'cpp-lpu@cpp.cz',
]);

const GENERIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'seznam.cz',
  'email.cz',
  'centrum.cz',
  'icloud.com',
  'volny.cz',
  'post.cz',
  'outlook.com',
  'hotmail.com',
  'seepoint.cz',
]);

type LiveMatchedWorkOrder = {
  id: string;
  status: string;
  scheduledAt: Date;
  ftdUrl: string | null;
  ftdSent: boolean;
  invoiced: boolean;
};

export type SalesCoachFreshnessInfo = {
  verifiedAt: string;
  salesSheetSyncAt: string | null;
  workPlanSyncAt: string | null;
  inboxLastCheckedAt: string | null;
  syncedSheetNow: boolean;
  syncedWorkPlanNow: boolean;
  syncedInboxNow: boolean;
  newInboxEmailsCount: number;
};

export async function ensureFreshSalesCoachSources(params: {
  organizationId: string;
  force?: boolean;
  maxSheetAgeMs?: number;
  maxWorkPlanAgeMs?: number;
  maxInboxAgeMs?: number;
}): Promise<SalesCoachFreshnessInfo> {
  const {
    organizationId,
    force = false,
    maxSheetAgeMs = 90_000, // 90 seconds
    maxWorkPlanAgeMs = 180_000, // 3 minutes
    maxInboxAgeMs = 120_000, // 2 minutes
  } = params;

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true, slug: true, plannerDefaults: true },
  });

  const defaults = asObject(org?.plannerDefaults);
  const salesMeta = asObject(defaults.googleSalesSheetSync);
  const workMeta = asObject(defaults.googleSheetPlanSync);

  let salesSheetSyncAt = typeof salesMeta.lastSyncAt === 'string' ? salesMeta.lastSyncAt : null;
  let workPlanSyncAt = typeof workMeta.lastSyncAt === 'string' ? workMeta.lastSyncAt : null;
  let syncedSheetNow = false;
  let syncedWorkPlanNow = false;
  let syncedInboxNow = false;
  let newInboxEmailsCount = 0;

  const nowMs = Date.now();

  if (isSeePointOrganization(org)) {
    const salesAge = salesSheetSyncAt ? nowMs - Date.parse(salesSheetSyncAt) : Number.POSITIVE_INFINITY;
    const workAge = workPlanSyncAt ? nowMs - Date.parse(workPlanSyncAt) : Number.POSITIVE_INFINITY;

    await Promise.all([
      (async () => {
        if (force || !Number.isFinite(salesAge) || salesAge > maxSheetAgeMs) {
          try {
            const res = await syncGoogleSalesToCrm({ organizationId });
            salesSheetSyncAt = res.lastSyncAt ?? new Date().toISOString();
            syncedSheetNow = true;
          } catch (err) {
            console.warn('[salesperson-coach] Live Google Sales Sheet sync warning:', err);
          }
        }
      })(),
      (async () => {
        if (force || !Number.isFinite(workAge) || workAge > maxWorkPlanAgeMs) {
          try {
            const res = await syncGooglePlanToWorkOrders({ organizationId });
            workPlanSyncAt = res.lastSyncAt ?? new Date().toISOString();
            syncedWorkPlanNow = true;
          } catch (err) {
            console.warn('[salesperson-coach] Live Google Work Plan sync warning:', err);
          }
        }
      })(),
    ]);
  }

  let inboxLastCheckedAt: string | null = null;
  try {
    const connections = await prisma.integrationConnection.findMany({
      where: {
        organizationId,
        provider: 'GMAIL',
        status: { in: ['CONNECTED', 'ERROR'] },
      },
      select: { id: true, lastCheckedAt: true },
    });

    for (const conn of connections) {
      if (conn.lastCheckedAt) {
        const iso = conn.lastCheckedAt.toISOString();
        if (!inboxLastCheckedAt || iso > inboxLastCheckedAt) {
          inboxLastCheckedAt = iso;
        }
      }
      const inboxAge = conn.lastCheckedAt ? nowMs - conn.lastCheckedAt.getTime() : Number.POSITIVE_INFINITY;
      if (force || !Number.isFinite(inboxAge) || inboxAge > maxInboxAgeMs) {
        try {
          const { syncMailbox, processAiInboxMessage } = await import('@/lib/ai-inbox/service');
          const syncRes = await syncMailbox(organizationId, conn.id);
          syncedInboxNow = true;
          inboxLastCheckedAt = new Date().toISOString();
          const freshItems = syncRes.ingested
            .filter((it) => it.message.id && (!it.isDuplicate || it.message.processingStatus === 'INGESTED'))
            .slice(0, 6);
          for (const item of freshItems) {
            newInboxEmailsCount++;
            await processAiInboxMessage(organizationId, item.message.id).catch(() => {});
          }
        } catch (inboxErr) {
          console.warn('[salesperson-coach] Live AI Inbox sync warning:', inboxErr);
        }
      }
    }
  } catch {
    // Non-fatal if integrationConnection table is unavailable in mock context
  }

  return {
    verifiedAt: new Date().toISOString(),
    salesSheetSyncAt,
    workPlanSyncAt,
    inboxLastCheckedAt,
    syncedSheetNow,
    syncedWorkPlanNow,
    syncedInboxNow,
    newInboxEmailsCount,
  };
}

function computeMissingChecklistItems(
  ord: SalespersonCrmSummary['activeOrders'][number],
  chk: Record<string, boolean>,
  matchedOfferInfo?: { status: string; totalPrice: number; isRecent: boolean } | null,
  matchedWorkOrder?: LiveMatchedWorkOrder | null
): string[] {
  const missing: string[] = [];
  const isDone = Boolean(ord.isCompletedOrder || ord.status === 'COMPLETED');
  if (isDone || ord.status === 'CANCELLED') return missing;

  const woDone = matchedWorkOrder?.status === 'DONE';
  const woHasFtd = Boolean(matchedWorkOrder?.ftdUrl || matchedWorkOrder?.ftdSent);
  const postInstall = Boolean(chk.instalace || chk.nahranaFtd || chk.odeslFtd || chk.fakturace || woDone);
  const inPrint = Boolean(chk.grafikaOdKlienta || chk.grafikaDoTisku || chk.vytisteno || matchedWorkOrder);
  const offerAcceptedLive = Boolean(matchedOfferInfo?.isRecent && matchedOfferInfo.status === 'ACCEPTED');
  const offerSentLive = Boolean(
    matchedOfferInfo?.isRecent && (matchedOfferInfo.status === 'SENT' || matchedOfferInfo.status === 'ACCEPTED')
  );

  if (postInstall) {
    if (!chk.nahranaFtd && !chk.odeslFtd && !woHasFtd) {
      missing.push('Nahrát fotodokumentaci na disk (FTD DISK)');
    }
    if (!chk.odeslFtd && !matchedWorkOrder?.ftdSent) {
      missing.push('Odeslat fotodokumentaci klientovi (FTD KLIENT)');
    }
    if (!chk.fakturace && !matchedWorkOrder?.invoiced) {
      missing.push('Vystavit fakturu za kampaň (FAKTURACE)');
    }
    if (!chk.odeslFakt) {
      missing.push(
        matchedWorkOrder?.invoiced
          ? 'V Plánu práce už je vyfakturováno – označit FAKT KLIENT / HOTOVÁ ZAKÁZKA v tabulce'
          : 'Odeslat fakturu klientovi a uzavřít zakázku (FAKT KLIENT)'
      );
    }
    return missing;
  }

  if (ord.isConfirmed || offerAcceptedLive || inPrint) {
    if (offerAcceptedLive && !ord.isConfirmed) {
      missing.push('Nabídka je v SeePoint OS potvrzená (ACCEPTED) – odškrtnout POTV. KAMPAŇ v tabulce');
    }
    if (!ord.dateFromStr || !ord.dateToStr) {
      missing.push('Doplnit přesný termín kampaně OD–DO');
    }
    if (!ord.orderCode) {
      missing.push('Zajistit písemnou objednávku / smlouvu (OBJ)');
    }
    if (!chk.planPrace && !matchedWorkOrder) {
      missing.push('Zapsat realizaci do Plánu práce (PP)');
    }
    if (!chk.slozkaFtd && !woHasFtd) {
      missing.push('Založit složku fotodokumentace (složka FTD)');
    }
    if (!chk.grafikaOdKlienta && !chk.grafikaDoTisku && !chk.vytisteno) {
      missing.push('Vyžádat grafické podklady od klienta (GG Klient)');
    } else if (chk.grafikaOdKlienta && !chk.grafikaDoTisku && !chk.vytisteno) {
      missing.push('Předat schválenou grafiku do tisku (GG v tisku)');
    } else if (chk.grafikaDoTisku && !chk.vytisteno) {
      missing.push('Ověřit dokončení tisku (GG vytištěno)');
    } else if (chk.vytisteno && !chk.instalace) {
      missing.push('Zkontrolovat termín výlepu / instalace v terénu (INST)');
    }
    return missing;
  }

  // Pipeline / Lead stage
  if (!ord.hasOffer && !offerSentLive) {
    missing.push('Připravit a odeslat cenovou nabídku (NAB)');
  } else {
    if (!ord.hasOffer && offerSentLive) {
      missing.push('Nabídka už odešla ze SeePoint OS – odškrtnout NAB v tabulce');
    }
    missing.push('Získat vyjádření klienta a potvrzení kampaně (POTV. KAMPAŇ)');
  }
  if (!ord.dateFromStr) {
    missing.push('Upřesnit s klientem plánovaný termín spuštění (OD–DO)');
  }
  if (!ord.contactPerson && !ord.contactDetail) {
    missing.push('Doplnit kontaktní osobu a e-mail / telefon');
  }
  if (!ord.nextActionDateStr) {
    missing.push('Nastavit konkrétní datum dalšího kroku (Další Akční krok termín)');
  }

  return missing;
}

function buildDeterministicStepsForDeal(params: {
  ord: SalespersonCrmSummary['activeOrders'][number];
  chk: Record<string, boolean>;
  clientHistoryNote: string | null;
  matchedOfferInfo: { status: string; totalPrice: number; isRecent: boolean } | null;
  matchedWorkOrder: LiveMatchedWorkOrder | null;
  pastOccupanciesCount: number;
  matchingInboxSubject: string | null;
}): {
  priorityBucket: DealPriorityBucket;
  priorityBadgeLabel: string;
  isOverdueAction: boolean;
  systemContextNote: string | null;
  recommendedSteps: string[];
} {
  const {
    ord,
    chk,
    clientHistoryNote,
    matchedOfferInfo,
    matchedWorkOrder,
    pastOccupanciesCount,
    matchingInboxSubject,
  } = params;
  const todayIso = new Date().toISOString().slice(0, 10);
  const isOverdueAction = Boolean(ord.nextActionDateStr && ord.nextActionDateStr <= todayIso);
  const hasUrgentKeyword = Boolean(ord.actionNote && /urgenc|ihned|dnes|hoří/i.test(ord.actionNote));

  const woDone = matchedWorkOrder?.status === 'DONE';
  const offerAcceptedLive = Boolean(matchedOfferInfo?.isRecent && matchedOfferInfo.status === 'ACCEPTED');
  const offerSentLive = Boolean(
    matchedOfferInfo?.isRecent && (matchedOfferInfo.status === 'SENT' || matchedOfferInfo.status === 'ACCEPTED')
  );

  const postInstall = Boolean(chk.instalace || chk.nahranaFtd || chk.odeslFtd || chk.fakturace || woDone);
  const inPrintOrConfirmed = Boolean(
    ord.isConfirmed || offerAcceptedLive || chk.grafikaOdKlienta || chk.grafikaDoTisku || chk.vytisteno || matchedWorkOrder
  );

  let priorityBucket: DealPriorityBucket = 'NEW_LEAD_OR_OFFER';
  let priorityBadgeLabel = ord.isLead ? '🎯 Lead k oslovení' : '📝 Příprava nabídky';

  if (isOverdueAction || hasUrgentKeyword) {
    priorityBucket = 'URGENT_FOLLOWUP';
    priorityBadgeLabel = isOverdueAction ? '🔥 Akční krok po termínu / dnes' : '🔥 Urgentní priorita';
  } else if (postInstall) {
    priorityBucket = 'CLOSE_OR_INVOICE';
    priorityBadgeLabel = '💰 K dofakturování / FTD';
  } else if (inPrintOrConfirmed) {
    priorityBucket = 'PRODUCTION_BLOCKER';
    priorityBadgeLabel = '⚙️ Zajistit podklady pro výrobu';
  } else if (ord.hasOffer || offerSentLive) {
    priorityBucket = 'CLOSE_OR_INVOICE';
    priorityBadgeLabel = '📞 Nabídka odeslána – dotáhnout';
  }

  const contextParts: string[] = [];
  if (matchedOfferInfo) {
    const priceStr =
      matchedOfferInfo.totalPrice > 0
        ? ` (${Math.round(matchedOfferInfo.totalPrice).toLocaleString('cs-CZ')} Kč)`
        : '';
    contextParts.push(`Nabídka v SeePoint OS: ${matchedOfferInfo.status}${priceStr}`);
  }
  if (matchedWorkOrder) {
    const woDate = formatCzDateShort(matchedWorkOrder.scheduledAt.toISOString()) || '';
    const woFlags = [
      matchedWorkOrder.status === 'DONE' ? 'realizace HOTOVO' : `Plán práce ${woDate}`,
      matchedWorkOrder.ftdSent ? 'FTD odesláno' : matchedWorkOrder.ftdUrl ? 'FTD nahráno' : null,
      matchedWorkOrder.invoiced ? 'vyfakturováno' : null,
    ]
      .filter(Boolean)
      .join(', ');
    contextParts.push(`Provoz v SeePoint OS: ${woFlags}`);
  }
  if (pastOccupanciesCount > 0) {
    contextParts.push(`Historie v síti: ${pastOccupanciesCount}× pronajatá plocha`);
  }
  if (clientHistoryNote) {
    contextParts.push(clientHistoryNote);
  }
  if (matchingInboxSubject) {
    contextParts.push(`E-mail v info@: „${matchingInboxSubject.slice(0, 65)}“`);
  }
  const systemContextNote = contextParts.length ? contextParts.join(' · ') : null;

  const steps: string[] = [];

  if (ord.actionNote) {
    steps.push(`Navázat na poznámku z tabulky: „${ord.actionNote.replace(/^[-–•\s]+/, '')}“.`);
  }

  if (postInstall) {
    if (!chk.odeslFtd && !matchedWorkOrder?.ftdSent) {
      steps.push(
        chk.nahranaFtd || matchedWorkOrder?.ftdUrl
          ? 'Fotodokumentace už je nahraná – odešlete klientovi veřejný odkaz na FTD a zaškrtněte FTD KLIENT.'
          : 'Zkontrolujte nahrání fotek z výlepu do složky FTD a odešlete klientovi fotodokumentaci.'
      );
    }
    if (!chk.fakturace || !chk.odeslFakt) {
      steps.push(
        matchedWorkOrder?.invoiced
          ? 'V Plánu práce už je zakázka označena jako vyfakturovaná – ověřte odeslání faktury a uzavřete řádek v tabulce obchodníků.'
          : 'Vystavte a odešlete fakturu (příp. předejte podklady k fakturaci) a po odeslání označte HOTOVÁ ZAKÁZKA.'
      );
    }
  } else if (inPrintOrConfirmed) {
    if ((!chk.planPrace && !matchedWorkOrder) || (!chk.slozkaFtd && !matchedWorkOrder?.ftdUrl)) {
      steps.push(
        `Zapište kampaň (${ord.carrierTypeLabel}) do Plánu práce pro montážníky a založte složku FTD, ať se nezdrží výlep.`
      );
    }
    if (!chk.grafikaOdKlienta && !chk.grafikaDoTisku && !chk.vytisteno) {
      steps.push(
        `Vyžádejte od klienta (${ord.contactPerson || 'kontaktní osoby'}) tisková data v rozměrech pro ${ord.carrierTypeLabel} a potvrďte termín dodání grafiky.`
      );
    } else if (chk.grafikaOdKlienta && !chk.grafikaDoTisku && !chk.vytisteno) {
      steps.push('Zkontrolujte přijatou grafiku od klienta a ihned ji předejte do tisku (GG v tisku).');
    } else if (chk.grafikaDoTisku && !chk.vytisteno) {
      steps.push('Ověřte u tisku hotové plachty/plakáty, ať může proběhnout instalace v termínu.');
    }
    if (!ord.orderCode) {
      steps.push('Doplňte potvrzenou objednávku / smlouvu (sloupec OBJ), aby byla zakázka krytá před výlepem.');
    }
  } else if (ord.hasOffer || offerSentLive) {
    steps.push(
      `Zavolejte / napište klientovi (${ord.contactPerson || ord.contactDetail || 'kontakt v CRM'}) k odeslané nabídce na ${ord.carrierTypeLabel} – ověřte rozpočet, případně nabídněte kombinaci ploch / zvýhodnění při delším období.`
    );
    if (!ord.dateFromStr) {
      steps.push('Domluvte konkrétní termín spuštění kampaně (OD–DO) a zamkněte vybrané plochy v rezervaci.');
    }
    if (!ord.nextActionDateStr) {
      steps.push('Zapište do sloupce „Další Akční krok termín“ datum příštího kontaktu.');
    }
  } else {
    if (matchingInboxSubject) {
      steps.push(
        `Zpracujte příchozí poptávku z info@ („${matchingInboxSubject.slice(0, 60)}“) a sestavte v SeePoint OS nabídku s mapou vybraných ploch.`
      );
    } else {
      steps.push(
        `Sestavte a odešlete klientovi konkrétní nabídku ploch (včetně odkazu na interaktivní mapu nosičů) a zaškrtněte NAB – Nabídka.`
      );
    }
    if (clientHistoryNote) {
      steps.push(`Využijte historii klienta z CRM: ${clientHistoryNote}.`);
    } else if (!ord.nextActionDateStr) {
      steps.push('Po odeslání nabídky nastavte termín follow-upu do 3 pracovních dnů.');
    }
  }

  return {
    priorityBucket,
    priorityBadgeLabel,
    isOverdueAction,
    systemContextNote,
    recommendedSteps: steps.slice(0, 3),
  };
}

export async function buildAllSalespersonActionPlans(params: {
  organizationId: string;
  actorUserId?: string | null;
  useAi?: boolean;
  targetSalespersonCode?: string | null;
  ensureFresh?: boolean;
  forceFresh?: boolean;
}): Promise<{
  date: string;
  freshness: SalesCoachFreshnessInfo;
  settings: SalespersonCoachSettings;
  playbookMemory: SalesPlaybookMemory;
  plans: SalespersonActionPlan[];
}> {
  const {
    organizationId,
    actorUserId,
    useAi = false,
    targetSalespersonCode,
    ensureFresh = true,
    forceFresh = false,
  } = params;

  const freshness = ensureFresh
    ? await ensureFreshSalesCoachSources({ organizationId, force: forceFresh })
    : {
        verifiedAt: new Date().toISOString(),
        salesSheetSyncAt: null,
        workPlanSyncAt: null,
        inboxLastCheckedAt: null,
        syncedSheetNow: false,
        syncedWorkPlanNow: false,
        syncedInboxNow: false,
        newInboxEmailsCount: 0,
      };

  const recentWorkCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  const recentOfferCutoffMs = Date.now() - 120 * 24 * 60 * 60 * 1000;

  const [org, salesSummary, rawOrdersMeta, crmClients, orgOffers, recentWorkOrders, recentInboxMessages] =
    await Promise.all([
      prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, name: true, plannerDefaults: true },
      }),
      getGoogleSalesSheetSummary(organizationId),
      prisma.crmOrder.findMany({
        where: {
          organizationId,
          OR: [
            { clientOrderCode: { startsWith: 'gsheet_sales_' } },
            { clientOrderCode: { startsWith: 'gsheet_lead_' } },
          ],
        },
        select: {
          id: true,
          orderNumber: true,
          clientId: true,
          internalNote: true,
        },
        take: 300,
      }),
      prisma.client.findMany({
        where: { organizationId, active: true },
        select: {
          id: true,
          name: true,
          tradingName: true,
          email: true,
          assignedUserId: true,
          pricingSegment: true,
          note: true,
          contacts: { select: { email: true } },
          _count: { select: { occupancies: true, offers: true, crmOrders: true } },
        },
        take: 600,
      }),
      prisma.offer.findMany({
        where: { organizationId, archivedAt: null },
        select: {
          id: true,
          clientId: true,
          title: true,
          status: true,
          totalPrice: true,
          subtotal: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 250,
      }),
      prisma.workOrder.findMany({
        where: {
          organizationId,
          status: { not: 'CANCELLED' },
          scheduledAt: { gte: recentWorkCutoff },
        },
        select: {
          id: true,
          crmOrderId: true,
          clientId: true,
          clientName: true,
          status: true,
          scheduledAt: true,
          ftdUrl: true,
          ftdSent: true,
          invoiced: true,
        },
        orderBy: { scheduledAt: 'desc' },
        take: 300,
      }),
      prisma.aiInboxMessage.findMany({
        where: {
          organizationId,
          classification: { not: 'SPAM_IRRELEVANT' },
          receivedAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
        },
        select: {
          id: true,
          fromEmail: true,
          fromName: true,
          subject: true,
          classification: true,
          aiSummary: true,
          clientId: true,
          receivedAt: true,
        },
        orderBy: { receivedAt: 'desc' },
        take: 80,
      }),
    ]);

  const defaults = asObject(org?.plannerDefaults);
  if (!freshness.salesSheetSyncAt) {
    const sMeta = asObject(defaults.googleSalesSheetSync);
    if (typeof sMeta.lastSyncAt === 'string') freshness.salesSheetSyncAt = sMeta.lastSyncAt;
  }
  if (!freshness.workPlanSyncAt) {
    const wMeta = asObject(defaults.googleSheetPlanSync);
    if (typeof wMeta.lastSyncAt === 'string') freshness.workPlanSyncAt = wMeta.lastSyncAt;
  }
  const settings = sanitizeSalespersonCoachSettings(defaults.salespersonCoach);
  const todayDate = dateInZone(new Date(), settings.timezone);
  const nowIso = new Date().toISOString();

  // Index raw checklists by orderId
  const checklistByOrderId = new Map<string, Record<string, boolean>>();
  for (const ro of rawOrdersMeta) {
    try {
      const m = ro.internalNote ? (JSON.parse(ro.internalNote) as Record<string, unknown>) : {};
      if (m.checklist && typeof m.checklist === 'object') {
        checklistByOrderId.set(ro.id, m.checklist as Record<string, boolean>);
      }
    } catch {
      // ignore
    }
  }

  // Index clients, live offers & live field work orders
  const clientById = new Map(crmClients.map((c) => [c.id, c]));
  const latestOfferByClientId = new Map<
    string,
    { status: string; totalPrice: number; title: string; isRecent: boolean }
  >();
  for (const off of orgOffers) {
    if (off.clientId && !latestOfferByClientId.has(off.clientId)) {
      latestOfferByClientId.set(off.clientId, {
        status: off.status,
        totalPrice: Number(off.totalPrice ?? off.subtotal ?? 0) || 0,
        title: off.title,
        isRecent: off.createdAt.getTime() >= recentOfferCutoffMs,
      });
    }
  }

  const workOrderByCrmOrderId = new Map<string, LiveMatchedWorkOrder>();
  const latestWorkOrderByClientId = new Map<string, LiveMatchedWorkOrder>();
  for (const wo of recentWorkOrders) {
    if (wo.crmOrderId && !workOrderByCrmOrderId.has(wo.crmOrderId)) {
      workOrderByCrmOrderId.set(wo.crmOrderId, wo);
    }
    if (wo.clientId && !latestWorkOrderByClientId.has(wo.clientId)) {
      latestWorkOrderByClientId.set(wo.clientId, wo);
    }
  }

  // Update Self-Learning Playbook Memory
  const prevMemory = asObject(defaults.salesPlaybookMemory);
  const prevStageHistory = asObject(prevMemory.orderStageHistory) as SalesPlaybookMemory['orderStageHistory'];
  const nextStageHistory: SalesPlaybookMemory['orderStageHistory'] = {};
  const progressedRecently: SalesPlaybookMemory['progressedRecently'] = [];

  const carrierSuccessCounts = new Map<string, number>();
  let totalOpenAcrossOrg = 0;
  let missingNextDateCount = 0;
  let waitingArtworkCount = 0;
  let waitingInvoiceCount = 0;

  for (const sp of Object.values(salesSummary.bySalesperson)) {
    for (const ord of sp.activeOrders) {
      const stage = ord.currentStageLabel || ord.status;
      const prevEntry = prevStageHistory[ord.id];
      const moved = Boolean(prevEntry && prevEntry.stage !== stage);

      if (moved && prevEntry) {
        progressedRecently.push({
          orderNumber: ord.orderNumber,
          clientName: ord.clientName,
          salespersonCode: sp.code,
          fromStage: prevEntry.stage,
          toStage: stage,
        });
      }

      nextStageHistory[ord.id] = {
        stage,
        firstSeenAt: prevEntry?.firstSeenAt || nowIso,
        lastMovedAt: moved || !prevEntry ? nowIso : prevEntry.lastMovedAt,
        clientName: ord.clientName,
        salespersonCode: sp.code,
      };

      if (ord.isConfirmed || ord.isCompletedOrder) {
        const key = ord.carrierTypeLabel || 'Ostatní';
        carrierSuccessCounts.set(key, (carrierSuccessCounts.get(key) || 0) + 1);
      }

      const isDone = Boolean(ord.isCompletedOrder || ord.status === 'COMPLETED' || ord.status === 'CANCELLED');
      if (!isDone) {
        totalOpenAcrossOrg++;
        const chk = checklistByOrderId.get(ord.id) || {};
        if (!ord.isConfirmed && !ord.nextActionDateStr) missingNextDateCount++;
        if (ord.isConfirmed && !chk.grafikaOdKlienta && !chk.grafikaDoTisku && !chk.vytisteno) {
          waitingArtworkCount++;
        }
        if ((chk.instalace || chk.nahranaFtd || chk.odeslFtd) && !chk.odeslFakt) {
          waitingInvoiceCount++;
        }
      }
    }
  }

  // Mine learned insights from historical offers, CRM notes, and pipeline bottlenecks
  const topCarriers = [...carrierSuccessCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([label, cnt]) => `${label} (${cnt}×)`);

  const acceptedOrSentOffers = orgOffers.filter(
    (o) => (o.status === 'ACCEPTED' || o.status === 'SENT') && Number(o.totalPrice ?? o.subtotal ?? 0) > 0
  );
  const avgOfferValue =
    acceptedOrSentOffers.length > 0
      ? Math.round(
          acceptedOrSentOffers.reduce((acc, o) => acc + (Number(o.totalPrice ?? o.subtotal ?? 0) || 0), 0) /
            acceptedOrSentOffers.length
        )
      : 0;

  let crmBudgetsSum = 0;
  let crmBudgetsCount = 0;
  for (const c of crmClients) {
    const parsed = parseCrmBlockFields(c.note);
    if (parsed?.lastBudgetLabel) {
      const num = Number.parseInt(parsed.lastBudgetLabel.replace(/[^\d]/g, ''), 10);
      if (Number.isFinite(num) && num > 0) {
        crmBudgetsSum += num;
        crmBudgetsCount++;
      }
    }
  }
  const avgCrmBudget = crmBudgetsCount > 0 ? Math.round(crmBudgetsSum / crmBudgetsCount) : 0;

  const learnedPatterns: string[] = [];
  if (topCarriers.length > 0) {
    learnedPatterns.push(
      `Nejvyšší úspěšnost potvrzení v SeePointu drží formáty: ${topCarriers.join(', ')}${
        avgOfferValue > 0 ? ` · průměrná hodnota aktivní nabídky v systému je ${avgOfferValue.toLocaleString('cs-CZ')} Kč.` : '.'
      }`
    );
  }
  if (avgCrmBudget > 0) {
    learnedPatterns.push(
      `Z ${crmClients.filter((c) => c.note?.includes('Google Tabulka CRM')).length} firem v CRM vychází průměrný realizovaný budget ${avgCrmBudget.toLocaleString('cs-CZ')} Kč – u komerčních klientů nejlépe konvertuje akce „2+1 měsíc“, u kultury a sportu kombinace CP + lavičky s předstihem 1–2 měsíce před akcí.`
    );
  }
  if (totalOpenAcrossOrg > 0) {
    const bottleneckParts: string[] = [];
    if (missingNextDateCount > 0) {
      bottleneckParts.push(`${missingNextDateCount} rozjednaných zakázek nemá vyplněný termín dalšího kroku`);
    }
    if (waitingArtworkCount > 0) {
      bottleneckParts.push(`${waitingArtworkCount} potvrzených kampaní stojí na dodání grafiky od klienta`);
    }
    if (waitingInvoiceCount > 0) {
      bottleneckParts.push(`${waitingInvoiceCount} zrealizovaných kampaní čeká na FTD nebo vyfakturování`);
    }
    if (bottleneckParts.length > 0) {
      learnedPatterns.push(`Aktuální úzká hrdla v procesu: ${bottleneckParts.join(' · ')}.`);
    }
  }
  if (progressedRecently.length > 0) {
    learnedPatterns.push(
      `Posun od poslední analýzy: ${progressedRecently
        .slice(0, 4)
        .map((p) => `${p.clientName} (${p.fromStage} → ${p.toStage})`)
        .join(', ')}.`
    );
  }

  const playbookMemory: SalesPlaybookMemory = {
    updatedAt: nowIso,
    runsCount: (typeof prevMemory.runsCount === 'number' ? prevMemory.runsCount : 0) + 1,
    learnedPatterns,
    progressedRecently: progressedRecently.slice(0, 15),
    orderStageHistory: nextStageHistory,
  };

  // Persist updated self-learning memory cleanly
  if (org) {
    try {
      await prisma.organization.update({
        where: { id: organizationId },
        data: {
          plannerDefaults: {
            ...defaults,
            salesPlaybookMemory: playbookMemory,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    } catch {
      // Non-fatal if read-only context
    }
  }

  // Determine current & upcoming Czech month names for seasonal CRM radar
  const currentMonthIdx = new Date(`${todayDate}T12:00:00Z`).getUTCMonth();
  const currentMonthCz = CZECH_MONTHS[currentMonthIdx];
  const nextMonthCz = CZECH_MONTHS[(currentMonthIdx + 1) % 12];

  // Build salesperson client ownership maps for matching AI Inbox messages & seasonal CRM
  const targetCodes = targetSalespersonCode
    ? [targetSalespersonCode]
    : CANONICAL_SALESPEOPLE.map((s) => s.code);

  const plans: SalespersonActionPlan[] = [];

  for (const spCode of targetCodes) {
    const spSummary = salesSummary.bySalesperson[spCode];
    const canonicalSp = CANONICAL_SALESPEOPLE.find((s) => s.code === spCode);
    if (!spSummary && !canonicalSp) continue;

    const displayCode = spSummary?.displayCode || canonicalSp?.displayCode || spCode;
    const salespersonName = spSummary?.name || canonicalSp?.name || spCode;
    const recipientEmail = settings.recipientOverrides[spCode] || canonicalSp?.email || null;
    const activeOrdersAll = spSummary?.activeOrders || [];

    // Collect client IDs, emails, domains, and simplified brand tokens belonging to this salesperson
    const spClientIds = new Set<string>();
    const openSheetClientIds = new Set<string>();
    const spClientDomains = new Map<string, string>(); // domain -> clientName
    const spClientEmails = new Map<string, string>(); // email -> clientName
    const spBrandToClientName = new Map<string, string>();

    for (const ord of activeOrdersAll) {
      if (ord.clientId) {
        spClientIds.add(ord.clientId);
        if (!ord.isCompletedOrder && ord.status !== 'COMPLETED' && ord.status !== 'CANCELLED') {
          openSheetClientIds.add(ord.clientId);
        }
      }
      const b = simplifySalesCompanyBrand(ord.clientName.split(/\s+[-–/]\s*/)[0]);
      if (b.compact.length >= 4) {
        spBrandToClientName.set(b.compact, ord.clientName);
      }
    }

    for (const c of crmClients) {
      const parsedCrm = parseCrmBlockFields(c.note);
      const belongsToSp =
        spClientIds.has(c.id) ||
        (spSummary?.userId && c.assignedUserId === spSummary.userId) ||
        parsedCrm?.salespersonCode === spCode;

      if (!belongsToSp) continue;
      spClientIds.add(c.id);

      const cb = simplifySalesCompanyBrand(c.tradingName || c.name);
      if (cb.compact.length >= 4) {
        spBrandToClientName.set(cb.compact, c.tradingName || c.name);
      }
      const allEmails = [c.email, ...c.contacts.map((ct) => ct.email)].filter(
        (x): x is string => Boolean(x && x.includes('@'))
      );
      for (const em of allEmails) {
        const cleanEm = em.trim().toLowerCase();
        spClientEmails.set(cleanEm, c.tradingName || c.name);
        const dom = cleanEm.split('@')[1];
        if (dom && !GENERIC_EMAIL_DOMAINS.has(dom)) {
          spClientDomains.set(dom, c.tradingName || c.name);
        }
      }
    }

    // Match recent AI Inbox (info@seepoint.cz) messages to this salesperson
    const inboxSignals: SalespersonInboxSignal[] = [];
    const seenInboxSubjectKeys = new Set<string>();
    const inboxByClientId = new Map<string, string>();

    for (const msg of recentInboxMessages) {
      const senderEmail = msg.fromEmail.trim().toLowerCase();
      if (IGNORED_AUTOMATED_SENDERS.has(senderEmail)) continue;
      const subjectDedupKey = `${senderEmail}:${msg.subject.trim().toLowerCase()}`;
      if (seenInboxSubjectKeys.has(subjectDedupKey)) continue;

      const senderDomain = senderEmail.split('@')[1] || '';
      let matchedClientName: string | null = null;
      let matchedClientId: string | null = null;

      if (msg.clientId && spClientIds.has(msg.clientId)) {
        const cl = clientById.get(msg.clientId);
        matchedClientId = msg.clientId;
        matchedClientName = cl?.tradingName || cl?.name || null;
      } else if (spClientEmails.has(senderEmail)) {
        matchedClientName = spClientEmails.get(senderEmail) || null;
      } else if (senderDomain && spClientDomains.has(senderDomain)) {
        matchedClientName = spClientDomains.get(senderDomain) || null;
      } else {
        const haystack = simplifySalesCompanyBrand(
          `${msg.fromName || ''} ${msg.subject} ${msg.aiSummary || ''}`
        ).compact;
        for (const [brandCompact, clName] of spBrandToClientName.entries()) {
          if (brandCompact.length >= 5 && haystack.includes(brandCompact)) {
            matchedClientName = clName;
            break;
          }
        }
      }

      if (!matchedClientName) continue;
      seenInboxSubjectKeys.add(subjectDedupKey);

      const resolvedCl =
        matchedClientId
          ? clientById.get(matchedClientId)
          : crmClients.find(
              (c) =>
                spClientIds.has(c.id) &&
                (c.name === matchedClientName || c.tradingName === matchedClientName)
            );
      if (resolvedCl && !inboxByClientId.has(resolvedCl.id)) {
        inboxByClientId.set(resolvedCl.id, msg.subject);
      }

      const hasOpenSheetOrder = resolvedCl
        ? openSheetClientIds.has(resolvedCl.id)
        : activeOrdersAll.some(
            (o) =>
              !o.isCompletedOrder &&
              o.status !== 'CANCELLED' &&
              stripDiacriticsLower(o.clientName).includes(stripDiacriticsLower(matchedClientName))
          );

      inboxSignals.push({
        id: msg.id,
        receivedDateStr: formatCzDateShort(msg.receivedAt.toISOString()) || todayDate,
        classification: msg.classification,
        classificationLabel: classificationLabelCz(msg.classification),
        fromName: msg.fromName,
        fromEmail: msg.fromEmail,
        subject: msg.subject,
        summary: msg.aiSummary || msg.subject,
        matchedClientName,
        hasOpenSheetOrder,
        recommendedAction: hasOpenSheetOrder
          ? 'Spárovat s vaší rozpracovanou zakázkou v tabulce a využít pro okamžité dotažení.'
          : 'Zatím není v aktivních ZAKÁZKÁCH – prověřit e-mail v AI Inboxu, zapsat do tabulky a odeslat nabídku.',
      });
      if (inboxSignals.length >= 5) break;
    }

    // Build per-deal diagnostic blueprints for all open orders & leads
    const deals: SalesDealActionItem[] = [];
    let urgentCount = 0;
    let waitingForProductionCount = 0;
    let waitingForInvoiceCount = 0;
    let openOrdersCount = 0;
    let openLeadsCount = 0;

    for (const ord of activeOrdersAll) {
      const isDone = Boolean(ord.isCompletedOrder || ord.status === 'COMPLETED');
      if (isDone || ord.status === 'CANCELLED') continue;

      if (ord.isLead) openLeadsCount++;
      else openOrdersCount++;

      const chk = checklistByOrderId.get(ord.id) || {};
      const cl = ord.clientId ? clientById.get(ord.clientId) : null;
      const crmMeta = parseCrmBlockFields(cl?.note);
      const clientHistoryParts: string[] = [];
      if (crmMeta?.pricingAgreement) clientHistoryParts.push(crmMeta.pricingAgreement);
      if (crmMeta?.lastBudgetLabel) clientHistoryParts.push(`minulý budget ${crmMeta.lastBudgetLabel}`);
      const clientHistoryNote = clientHistoryParts.length ? clientHistoryParts.join(', ') : null;

      const matchedOfferInfo = ord.clientId ? latestOfferByClientId.get(ord.clientId) || null : null;
      const matchedWorkOrder =
        workOrderByCrmOrderId.get(ord.id) ||
        (ord.clientId ? latestWorkOrderByClientId.get(ord.clientId) || null : null);
      const pastOccupanciesCount = cl?._count.occupancies ?? 0;
      const matchingInboxSubject = ord.clientId ? inboxByClientId.get(ord.clientId) || null : null;

      const missingItems = computeMissingChecklistItems(ord, chk, matchedOfferInfo, matchedWorkOrder);
      const diag = buildDeterministicStepsForDeal({
        ord,
        chk,
        clientHistoryNote,
        matchedOfferInfo,
        matchedWorkOrder,
        pastOccupanciesCount,
        matchingInboxSubject,
      });

      if (diag.priorityBucket === 'URGENT_FOLLOWUP') urgentCount++;
      if (diag.priorityBucket === 'PRODUCTION_BLOCKER') waitingForProductionCount++;
      if (
        diag.priorityBucket === 'CLOSE_OR_INVOICE' &&
        (chk.instalace || chk.nahranaFtd || chk.odeslFtd || chk.fakturace || matchedWorkOrder?.status === 'DONE')
      ) {
        waitingForInvoiceCount++;
      }

      const histEntry = nextStageHistory[ord.id];
      const stagnantDays = histEntry
        ? Math.max(
            0,
            Math.floor((Date.now() - new Date(histEntry.lastMovedAt).getTime()) / (24 * 60 * 60 * 1000))
          )
        : 0;

      const fromFmt = formatCzDateShort(ord.dateFromStr);
      const toFmt = formatCzDateShort(ord.dateToStr);
      const dateRangeLabel =
        fromFmt && toFmt ? `${fromFmt} – ${toFmt}` : fromFmt ? `od ${fromFmt}` : toFmt ? `do ${toFmt}` : null;

      const notesCombined = [ord.actionNote, ord.internalSheetNote].filter(Boolean).join(' · ') || null;
      const contactCombined =
        [ord.contactPerson, ord.contactDetail].filter(Boolean).join(' · ') || null;

      deals.push({
        orderId: ord.id,
        orderNumber: ord.orderNumber,
        isLead: Boolean(ord.isLead),
        clientName: ord.clientName,
        carrierLabel: ord.carrierTypeLabel,
        periodLabel: ord.periodLabel || ord.period || 'neuvedeno',
        dateRangeLabel,
        currentStageLabel: ord.currentStageLabel || 'Rozpracováno',
        progressPct: ord.progressPct ?? 20,
        priorityBucket: diag.priorityBucket,
        priorityBadgeLabel: diag.priorityBadgeLabel,
        nextActionDateStr: ord.nextActionDateStr || null,
        isOverdueAction: diag.isOverdueAction,
        stagnantDays,
        contactLabel: contactCombined,
        sheetNotes: notesCombined,
        systemContextNote: diag.systemContextNote,
        missingItems,
        recommendedSteps: diag.recommendedSteps,
        aiTacticalTip: null,
        href: ord.href || `/clients`,
        clientHref: ord.clientHref || `/clients`,
      });
    }

    // Sort deals by priority bucket so the most actionable items appear right at the top
    const bucketOrder: Record<DealPriorityBucket, number> = {
      URGENT_FOLLOWUP: 0,
      CLOSE_OR_INVOICE: 1,
      PRODUCTION_BLOCKER: 2,
      NEW_LEAD_OR_OFFER: 3,
    };
    deals.sort((a, b) => bucketOrder[a.priorityBucket] - bucketOrder[b.priorityBucket]);

    // Seasonal CRM opportunities (clients in CRM tab due for outreach this/next month without open order)
    const seasonalOpportunities: SeasonalCrmOpportunity[] = [];
    for (const c of crmClients) {
      if (openSheetClientIds.has(c.id)) continue;
      const crmMeta = parseCrmBlockFields(c.note);
      if (!crmMeta || crmMeta.salespersonCode !== spCode) continue;

      const timingLower = stripDiacriticsLower(crmMeta.outreachTiming || '');
      const curNorm = stripDiacriticsLower(currentMonthCz);
      const nextNorm = stripDiacriticsLower(nextMonthCz);

      const matchesNowOrNext =
        timingLower.includes(curNorm) ||
        timingLower.includes(nextNorm) ||
        timingLower.includes('mesic pred') ||
        timingLower.includes('2 mesice pred');

      if (!matchesNowOrNext) continue;

      seasonalOpportunities.push({
        clientId: c.id,
        clientName: c.tradingName || c.name,
        href: `/clients/${encodeURIComponent(c.id)}`,
        outreachTiming: crmMeta.outreachTiming,
        eventTiming: crmMeta.eventTiming,
        pricingAgreement: crmMeta.pricingAgreement,
        lastBudgetLabel: crmMeta.lastBudgetLabel,
        pastOccupanciesCount: c._count.occupancies,
        recommendedAction: `Oslovit v předstihu (${crmMeta.outreachTiming || nextMonthCz})${
          crmMeta.pricingAgreement ? ` – navázat na dohodu: ${crmMeta.pricingAgreement}` : ''
        }.`,
      });
    }
    seasonalOpportunities.sort((a, b) => {
      const bNum = Number.parseInt((b.lastBudgetLabel || '0').replace(/[^\d]/g, ''), 10) || 0;
      const aNum = Number.parseInt((a.lastBudgetLabel || '0').replace(/[^\d]/g, ''), 10) || 0;
      return bNum - aNum;
    });

    // Deterministic personalized strategy summary (used directly or enriched by Gemini AI below)
    const totalOpen = openOrdersCount + openLeadsCount;
    const strategyHeadline =
      totalOpen === 0 && inboxSignals.length === 0
        ? `Čistý stůl – zaměřte se na aktivaci klientů z CRM na ${nextMonthCz}`
        : urgentCount > 0
        ? `Priorita dne: odbavit ${urgentCount} urgentních kroků po termínu a posunout ${totalOpen} aktivních obchodů`
        : waitingForInvoiceCount > 0
        ? `Rychlé peníze na stole: dotáhnout FTD/fakturaci u ${waitingForInvoiceCount} hotových instalací a uzavřít rozjednané nabídky`
        : `Aktivní obchodní plán: ${openOrdersCount} zakázek${openLeadsCount > 0 ? ` a ${openLeadsCount} lead` : ''} k posunu do další fáze`;

    const topPriorities: string[] = [];
    if (inboxSignals.length > 0) {
      topPriorities.push(
        `Zpracovat příchozí e-mail z info@ (${inboxSignals[0].matchedClientName}: „${inboxSignals[0].subject.slice(0, 55)}“).`
      );
    }
    for (const d of deals.slice(0, 3)) {
      if (topPriorities.length >= 3) break;
      topPriorities.push(
        `${d.clientName} (${d.carrierLabel}): ${d.missingItems[0] || d.recommendedSteps[0] || 'Posunout do další fáze'}`
      );
    }
    if (topPriorities.length < 3 && seasonalOpportunities.length > 0) {
      topPriorities.push(
        `Proaktivně oslovit z CRM: ${seasonalOpportunities
          .slice(0, 2)
          .map((s) => s.clientName)
          .join(', ')} (termín oslovení na ${nextMonthCz}).`
      );
    }

    const strategySummary =
      totalOpen > 0
        ? `Máte v běhu ${openOrdersCount} rozpracovaných zakázek${
            openLeadsCount > 0 ? ` a ${openLeadsCount} potenciální lead` : ''
          }. Nejrychlejší posun přinese ${
            waitingForInvoiceCount > 0
              ? `uzavření FTD a fakturace u ${waitingForInvoiceCount} již namontovaných kampaní`
              : waitingForProductionCount > 0
              ? `zajištění chybějící grafiky a zápisu do Plánu práce u ${waitingForProductionCount} potvrzených kampaní`
              : `telefonický follow-up k odeslaným nabídkám a doplnění konkrétních termínů dalšího kroku`
          }.`
        : `V tabulce ZAKÁZKY aktuálně nemáte otevřené položky. Využijte kapacity k oslovení klientů a zapsání nových příležitostí do listu LEADY.`;

    const learnedTipForSalesperson =
      playbookMemory.learnedPatterns[0] ||
      'Zakázky s vyplněným datem v poli „Další Akční krok termín“ a zaslanou interaktivní mapou ploch mají v SeePointu nejrychlejší schválení.';

    plans.push({
      salespersonCode: spCode,
      displayCode,
      salespersonName,
      recipientEmail,
      generatedAt: nowIso,
      date: todayDate,
      usedAi: false,
      stats: {
        openOrdersCount,
        openLeadsCount,
        urgentCount,
        waitingForProductionCount,
        waitingForInvoiceCount,
        completedCount: spSummary?.completedCount ?? 0,
        inboxSignalsCount: inboxSignals.length,
        crmClientsCount: spSummary?.crmClientsCount ?? 0,
      },
      strategyHeadline,
      strategySummary,
      topPriorities,
      learnedTipForSalesperson,
      inboxSignals,
      deals,
      seasonalOpportunities: seasonalOpportunities.slice(0, 4),
    });
  }

  // Optional Gemini AI Enrichment (synthesizes personalized Czech sales strategy + tactical deal tips from all fused system data)
  if (useAi) {
    const apiKey = getGeminiApiKey();
    if (apiKey) {
      await Promise.all(
        plans
          .filter((p) => p.deals.length > 0 || p.inboxSignals.length > 0 || p.seasonalOpportunities.length > 0)
          .map(async (plan) => {
            await enrichSinglePlanWithGemini({
              apiKey,
              organizationId,
              userId: actorUserId || null,
              plan,
              playbookMemory,
            });
          })
      );
    }
  }

  return {
    date: todayDate,
    freshness,
    settings,
    playbookMemory,
    plans,
  };
}

async function enrichSinglePlanWithGemini(params: {
  apiKey: string;
  organizationId: string;
  userId: string | null;
  plan: SalespersonActionPlan;
  playbookMemory: SalesPlaybookMemory;
}): Promise<void> {
  const { apiKey, organizationId, userId, plan, playbookMemory } = params;

  const dealsContext = plan.deals
    .slice(0, 14)
    .map(
      (d) =>
        `- [${d.orderId}] ${d.clientName} | nosič: ${d.carrierLabel} | fáze: ${d.currentStageLabel} | chybí: ${d.missingItems.join(', ')}${
          d.sheetNotes ? ` | poznámka: "${d.sheetNotes}"` : ''
        }${d.systemContextNote ? ` | data v systému: ${d.systemContextNote}` : ''}`
    )
    .join('\n');

  const inboxContext = plan.inboxSignals
    .map((s) => `- [${s.receivedDateStr}] ${s.classificationLabel} od ${s.matchedClientName} (${s.fromEmail}): "${s.subject}" -> ${s.summary}`)
    .join('\n');

  const crmSeasonalContext = plan.seasonalOpportunities
    .map((s) => `- ${s.clientName}: oslovení ${s.outreachTiming || '-'}, dohoda: ${s.pricingAgreement || '-'}, budget: ${s.lastBudgetLabel || '-'}`)
    .join('\n');

  const prompt = `Jsi zkušený obchodní ředitel a AI kouč venkovní reklamní agentury SeePoint (nosiče City Poster, Promo Lavička, Tower, MiniTower, Navigace, Billboardy v Ostravě a MS kraji).
Připrav praktický, stručný a motivující osobní akční plán pro obchodníka: ${plan.salespersonName} (${plan.displayCode}) ke dni ${plan.date}.

OTEVŘENÉ ZAKÁZKY A LEADY OBCHODNÍKA V TABULCE:
${dealsContext || 'Žádné otevřené zakázky'}

SIGNÁLY Z PŘÍCHOZÍCH E-MAILŮ (AI INBOX info@seepoint.cz):
${inboxContext || 'Žádné nové příchozí poptávky'}

KLIENTI Z CRM VHODNÍ K OSLOVENÍ V TOMTO OBDOBÍ:
${crmSeasonalContext || 'Žádné sezónní položky'}

CO SE SYSTÉM NAUČIL Z HISTORICKÝCH DAT SEEPOINTU:
${playbookMemory.learnedPatterns.join('\n')}

Vrať POUZE validní JSON v tomto přesném formátu:
{
  "strategyHeadline": "1 úderná praktická věta co je hlavní cíl obchodníka na nejbližší dny",
  "strategySummary": "2 až 3 konkrétní věty jak postupovat u jeho portfolia, aby zakázky klaply a rychle se dotáhly do realizace a fakturace",
  "topPriorities": ["3 nejkonkrétnější kroky se jmény klientů, které udělat jako první"],
  "learnedTipForSalesperson": "1 praktický obchodní poznatek/tip odvozený z dat systému, AI inboxu a historie klientů přímo pro tohoto obchodníka",
  "dealTips": {
    "<orderId>": "1 krátký taktický tip (max 18 slov) jak konkrétně tuto zakázku odblokovat nebo uzavřít"
  }
}`;

  for (const model of PREFERRED_AI_MODELS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25_000);
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.25,
              responseMimeType: 'application/json',
            },
          }),
          signal: controller.signal,
        }
      );
      clearTimeout(timer);
      if (!response.ok) continue;

      const data = await response.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (!rawText) continue;

      const parsed = JSON.parse(rawText) as {
        strategyHeadline?: string;
        strategySummary?: string;
        topPriorities?: unknown[];
        learnedTipForSalesperson?: string;
        dealTips?: Record<string, unknown>;
      };

      if (parsed.strategyHeadline?.trim()) {
        plan.strategyHeadline = parsed.strategyHeadline.trim();
      }
      if (parsed.strategySummary?.trim()) {
        plan.strategySummary = parsed.strategySummary.trim();
      }
      if (Array.isArray(parsed.topPriorities)) {
        const cleanPrio = parsed.topPriorities
          .filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
          .slice(0, 4);
        if (cleanPrio.length > 0) plan.topPriorities = cleanPrio;
      }
      if (parsed.learnedTipForSalesperson?.trim()) {
        plan.learnedTipForSalesperson = parsed.learnedTipForSalesperson.trim();
      }
      if (parsed.dealTips && typeof parsed.dealTips === 'object') {
        for (const d of plan.deals) {
          const tip = parsed.dealTips[d.orderId];
          if (typeof tip === 'string' && tip.trim()) {
            d.aiTacticalTip = tip.trim();
          }
        }
      }
      plan.usedAi = true;

      await logAIUsage({
        organizationId,
        userId,
        feature: 'ASSISTANT',
        modelName: model,
        promptTokens: data?.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: data?.usageMetadata?.candidatesTokenCount ?? 0,
        metadata: { subfeature: 'salesperson_action_plan', salespersonCode: plan.salespersonCode },
      }).catch(() => {});

      return;
    } catch {
      continue;
    }
  }
}

export function renderSalespersonActionPlanEmail(params: {
  organizationName: string;
  plan: SalespersonActionPlan;
  baseUrl?: string;
  freshness?: SalesCoachFreshnessInfo;
}): { subject: string; html: string; text: string } {
  const { organizationName, plan, baseUrl = 'https://seepoint.vercel.app', freshness } = params;
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const totalOpen = plan.stats.openOrdersCount + plan.stats.openLeadsCount;
  const verifiedDate = new Date(freshness?.verifiedAt || plan.generatedAt || Date.now());
  const verifiedTimeCz = new Intl.DateTimeFormat('cs-CZ', {
    timeZone: 'Europe/Prague',
    day: 'numeric',
    month: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(verifiedDate);

  const subject = `🎯 Obchodní plán & další kroky – ${plan.salespersonName} (${plan.displayCode}): ${totalOpen} aktivních zakázek${
    plan.stats.inboxSignalsCount > 0 ? ` · ${plan.stats.inboxSignalsCount}× info@ signál` : ''
  }`;

  const prioritiesHtml = plan.topPriorities
    .map(
      (p, idx) => `
      <div style="display:flex;align-items:flex-start;margin-bottom:8px;font-size:13.5px;line-height:1.45;color:#0f172a;">
        <span style="display:inline-block;min-width:22px;height:22px;line-height:22px;text-align:center;border-radius:999px;background:#f59e0b;color:#ffffff;font-size:11px;font-weight:900;margin-right:10px;">${
          idx + 1
        }</span>
        <span style="font-weight:700;">${escapeHtml(p)}</span>
      </div>`
    )
    .join('');

  const inboxHtml =
    plan.inboxSignals.length > 0
      ? `
      <div style="margin-top:20px;padding:16px;border-radius:14px;background:#eff6ff;border:1px solid #bfdbfe;">
        <div style="font-size:11px;font-weight:900;letter-spacing:0.06em;text-transform:uppercase;color:#1d4ed8;margin-bottom:10px;">
          📩 Signály z příchozích e-mailů (AI Inbox info@seepoint.cz)
        </div>
        ${plan.inboxSignals
          .map(
            (sig) => `
          <div style="padding:10px 12px;margin-bottom:8px;border-radius:10px;background:#ffffff;border:1px solid #dbeafe;">
            <div style="font-size:12px;font-weight:800;color:#1e3a8a;">
              ${escapeHtml(sig.classificationLabel)} · ${escapeHtml(sig.matchedClientName || sig.fromEmail)} (${escapeHtml(sig.receivedDateStr)})
            </div>
            <div style="font-size:13px;font-weight:700;color:#0f172a;margin-top:2px;">
              ${escapeHtml(sig.subject)}
            </div>
            <div style="font-size:12px;color:#475569;margin-top:3px;">
              ${escapeHtml(sig.summary)}
            </div>
            <div style="font-size:11.5px;font-weight:800;color:#b45309;margin-top:5px;">
              → Doporučený krok: ${escapeHtml(sig.recommendedAction)}
            </div>
          </div>`
          )
          .join('')}
      </div>`
      : '';

  const dealsHtml = plan.deals
    .map((d) => {
      const badgeBg =
        d.priorityBucket === 'URGENT_FOLLOWUP'
          ? '#fee2e2;color:#991b1b;border:1px solid #fecaca'
          : d.priorityBucket === 'CLOSE_OR_INVOICE'
          ? '#fef3c7;color:#92400e;border:1px solid #fde68a'
          : d.priorityBucket === 'PRODUCTION_BLOCKER'
          ? '#e0f2fe;color:#075985;border:1px solid #bae6fd'
          : '#f3e8ff;color:#6b21a8;border:1px solid #e9d5ff';

      const missingPills = d.missingItems
        .map(
          (m) =>
            `<span style="display:inline-block;margin:2px 4px 2px 0;padding:3px 8px;border-radius:6px;background:#fff1f2;border:1px solid #fecdd3;color:#be123c;font-size:11px;font-weight:800;">✗ ${escapeHtml(
              m
            )}</span>`
        )
        .join('');

      const stepsHtml = d.recommendedSteps
        .map(
          (s) =>
            `<li style="margin:4px 0;font-size:12.5px;line-height:1.45;color:#1e293b;">${escapeHtml(s)}</li>`
        )
        .join('');

      return `
      <div style="margin-bottom:14px;padding:15px 16px;border-radius:14px;background:#ffffff;border:1px solid #e2e8f0;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
          <div>
            <span style="display:inline-block;padding:3px 8px;border-radius:6px;font-size:10.5px;font-weight:900;${badgeBg}">
              ${escapeHtml(d.priorityBadgeLabel)}
            </span>
            <span style="display:inline-block;margin-left:6px;padding:3px 8px;border-radius:6px;background:#0f172a;color:#ffffff;font-size:10.5px;font-weight:800;">
              ${escapeHtml(d.carrierLabel)}
            </span>
          </div>
          <span style="font-size:11px;font-weight:800;color:#64748b;">
            ${escapeHtml(d.currentStageLabel)} · ${d.progressPct} %
          </span>
        </div>

        <h3 style="margin:8px 0 4px;font-size:15.5px;font-weight:900;color:#0f172a;">
          ${escapeHtml(d.clientName)}
        </h3>

        <div style="font-size:11.5px;color:#475569;margin-bottom:8px;">
          📅 Období: <strong>${escapeHtml(d.periodLabel)}</strong>
          ${d.dateRangeLabel ? ` · Termín: <strong>${escapeHtml(d.dateRangeLabel)}</strong>` : ''}
          ${
            d.nextActionDateStr
              ? ` · <span style="color:#be123c;font-weight:800;">⏰ Akční krok: ${escapeHtml(
                  formatCzDateShort(d.nextActionDateStr) || d.nextActionDateStr
                )}</span>`
              : ''
          }
          ${d.contactLabel ? `<br/>👤 ${escapeHtml(d.contactLabel)}` : ''}
        </div>

        ${
          d.sheetNotes
            ? `<div style="margin-bottom:8px;padding:7px 10px;border-radius:8px;background:#fffbeb;border:1px solid #fde68a;font-size:12px;color:#78350f;">
                💬 <strong>Poznámka v tabulce:</strong> ${escapeHtml(d.sheetNotes)}
              </div>`
            : ''
        }

        ${
          d.systemContextNote
            ? `<div style="margin-bottom:8px;font-size:11.5px;color:#0369a1;font-weight:700;">
                📊 Kontext ze systému: ${escapeHtml(d.systemContextNote)}
              </div>`
            : ''
        }

        ${
          missingPills
            ? `<div style="margin:8px 0;">
                <div style="font-size:10.5px;font-weight:900;text-transform:uppercase;color:#be123c;margin-bottom:4px;">
                  Co chybí zajistit, aby zakázka klapla:
                </div>
                ${missingPills}
              </div>`
            : ''
        }

        <div style="margin-top:8px;">
          <div style="font-size:10.5px;font-weight:900;text-transform:uppercase;color:#047857;margin-bottom:3px;">
            Doporučené další kroky:
          </div>
          <ol style="margin:0;padding-left:18px;">
            ${stepsHtml}
          </ol>
        </div>

        ${
          d.aiTacticalTip
            ? `<div style="margin-top:8px;padding:7px 10px;border-radius:8px;background:#f0fdf4;border:1px solid #bbf7d0;font-size:12px;color:#14532d;font-weight:700;">
                💡 AI tip na dotažení: ${escapeHtml(d.aiTacticalTip)}
              </div>`
            : ''
        }

        <div style="margin-top:10px;padding-top:8px;border-top:1px solid #f1f5f9;font-size:12px;">
          <a href="${escapeHtml(`${cleanBase}${d.href}`)}" style="color:#d97706;font-weight:800;text-decoration:none;margin-right:14px;">
            Otevřít v SeePoint OS →
          </a>
          <a href="${escapeHtml(`${cleanBase}${d.clientHref}`)}" style="color:#475569;font-weight:700;text-decoration:none;">
            Karta klienta v CRM →
          </a>
        </div>
      </div>`;
    })
    .join('');

  const seasonalHtml =
    plan.seasonalOpportunities.length > 0
      ? `
      <div style="margin-top:20px;padding:16px;border-radius:14px;background:#faf5ff;border:1px solid #e9d5ff;">
        <div style="font-size:11px;font-weight:900;letter-spacing:0.06em;text-transform:uppercase;color:#6b21a8;margin-bottom:8px;">
          📅 Koho teď proaktivně oslovit z vašeho CRM (sezónní okno)
        </div>
        ${plan.seasonalOpportunities
          .map(
            (s) => `
          <div style="padding:9px 12px;margin-bottom:7px;border-radius:10px;background:#ffffff;border:1px solid #f3e8ff;font-size:12.5px;">
            <a href="${escapeHtml(`${cleanBase}${s.href}`)}" style="font-weight:900;color:#0f172a;text-decoration:none;">
              ${escapeHtml(s.clientName)}
            </a>
            ${s.lastBudgetLabel ? ` · <strong style="color:#6b21a8;">minulý budget ${escapeHtml(s.lastBudgetLabel)}</strong>` : ''}
            <div style="font-size:11.5px;color:#475569;margin-top:2px;">
              ${escapeHtml(s.recommendedAction)}
            </div>
          </div>`
          )
          .join('')}
      </div>`
      : '';

  const html = `
    <div style="margin:0;background:#f1f5f9;padding:24px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
      <div style="max-width:680px;margin:0 auto;border-radius:20px;overflow:hidden;background:#ffffff;border:1px solid #e2e8f0;">
        <div style="background:linear-gradient(135deg,#0f172a 0%,#92400e 100%);padding:24px 26px;color:#ffffff;">
          <div style="font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#fcd34d;margin-bottom:6px;">
            ${escapeHtml(organizationName)} · Osobní obchodní strategie & akční plán
          </div>
          <h1 style="margin:0;font-size:21px;font-weight:900;color:#ffffff;line-height:1.3;">
            ${escapeHtml(plan.salespersonName)} (${escapeHtml(plan.displayCode)})
          </h1>
          <p style="margin:8px 0 0;font-size:13.5px;color:#fef3c7;font-weight:600;">
            ${escapeHtml(plan.strategyHeadline)}
          </p>
          <div style="margin-top:10px;display:inline-block;padding:4px 10px;border-radius:999px;background:rgba(16,185,129,0.22);border:1px solid rgba(110,231,183,0.45);font-size:11px;font-weight:800;color:#d1fae5;">
            ● Živá data ověřena z Google Tabulek, Plánu práce a info@seepoint.cz (${escapeHtml(verifiedTimeCz)})
          </div>
        </div>

        <div style="padding:22px 24px;background:#f8fafc;">
          <!-- KPI STRIP -->
          <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:18px;border-collapse:separate;border-spacing:6px 0;">
            <tr>
              <td style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:10px;text-align:center;">
                <div style="font-size:18px;font-weight:900;color:#0f172a;">${totalOpen}</div>
                <div style="font-size:10px;font-weight:800;color:#64748b;text-transform:uppercase;">V řešení</div>
              </td>
              <td style="background:#ffffff;border:1px solid #fecaca;border-radius:12px;padding:10px;text-align:center;">
                <div style="font-size:18px;font-weight:900;color:#dc2626;">${plan.stats.urgentCount}</div>
                <div style="font-size:10px;font-weight:800;color:#991b1b;text-transform:uppercase;">Urgentní</div>
              </td>
              <td style="background:#ffffff;border:1px solid #bae6fd;border-radius:12px;padding:10px;text-align:center;">
                <div style="font-size:18px;font-weight:900;color:#0284c7;">${plan.stats.waitingForProductionCount}</div>
                <div style="font-size:10px;font-weight:800;color:#075985;text-transform:uppercase;">Čeká podklady</div>
              </td>
              <td style="background:#ffffff;border:1px solid #fde68a;border-radius:12px;padding:10px;text-align:center;">
                <div style="font-size:18px;font-weight:900;color:#d97706;">${plan.stats.waitingForInvoiceCount}</div>
                <div style="font-size:10px;font-weight:800;color:#92400e;text-transform:uppercase;">K fakturaci</div>
              </td>
            </tr>
          </table>

          <!-- AI STRATEGY SUMMARY & TOP PRIORITIES -->
          <div style="padding:16px 18px;border-radius:14px;background:#fffbeb;border:1px solid #fcd34d;margin-bottom:18px;">
            <div style="font-size:11px;font-weight:900;letter-spacing:0.06em;text-transform:uppercase;color:#92400e;margin-bottom:6px;">
              🧭 Strategie & top priority pro dotažení zakázek
            </div>
            <p style="margin:0 0 12px;font-size:13.5px;line-height:1.5;color:#1e293b;">
              ${escapeHtml(plan.strategySummary)}
            </p>
            ${prioritiesHtml}
          </div>

          ${inboxHtml}

          <!-- DEALS LIST -->
          <div style="margin-top:20px;">
            <div style="font-size:11.5px;font-weight:900;letter-spacing:0.06em;text-transform:uppercase;color:#475569;margin-bottom:10px;">
              📋 Přehled vašich zakázek – co chybí zajistit & další kroky (${plan.deals.length})
            </div>
            ${
              dealsHtml ||
              `<div style="padding:16px;border-radius:12px;background:#ffffff;border:1px dashed #cbd5e1;font-size:13px;color:#64748b;text-align:center;">
                Všechny vaše zapsané zakázky jsou aktuálně dokončené.
              </div>`
            }
          </div>

          ${seasonalHtml}

          <!-- SELF-LEARNING INSIGHT -->
          <div style="margin-top:18px;padding:14px 16px;border-radius:14px;background:#ecfdf5;border:1px solid #a7f3d0;font-size:12.5px;line-height:1.45;color:#065f46;">
            <strong>🧠 Poznatky z dat SeePoint OS:</strong> ${escapeHtml(plan.learnedTipForSalesperson)}
          </div>

          <div style="margin-top:22px;text-align:center;">
            <a href="${escapeHtml(`${cleanBase}/planner`)}" style="display:inline-block;padding:12px 20px;border-radius:12px;background:#0f172a;color:#ffffff;font-size:13px;font-weight:800;text-decoration:none;margin-right:8px;">
              Otevřít přehled v SeePoint OS →
            </a>
            <a href="${escapeHtml(DEFAULT_GOOGLE_SALES_SHEET_URL)}" style="display:inline-block;padding:12px 20px;border-radius:12px;background:#f59e0b;color:#ffffff;font-size:13px;font-weight:800;text-decoration:none;">
              Otevřít Google Tabulku ↗
            </a>
          </div>
        </div>
      </div>
    </div>
  `;

  const textLines: string[] = [
    subject,
    '================================================',
    plan.strategyHeadline,
    plan.strategySummary,
    '',
    'TOP PRIORITY:',
    ...plan.topPriorities.map((p, i) => `${i + 1}. ${p}`),
  ];

  if (plan.inboxSignals.length > 0) {
    textLines.push('', 'SIGNÁLY Z AI INBOXU (info@seepoint.cz):');
    for (const s of plan.inboxSignals) {
      textLines.push(`- [${s.receivedDateStr}] ${s.matchedClientName}: ${s.subject} -> ${s.recommendedAction}`);
    }
  }

  if (plan.deals.length > 0) {
    textLines.push('', 'AKČNÍ PLÁN ZAKÁZEK:');
    for (const d of plan.deals) {
      textLines.push(
        `\n* ${d.clientName} (${d.carrierLabel}) – ${d.currentStageLabel}`,
        `  Chybí zajistit: ${d.missingItems.join(' | ') || '-'}`,
        ...d.recommendedSteps.map((st, idx) => `  ${idx + 1}) ${st}`)
      );
      if (d.aiTacticalTip) {
        textLines.push(`  AI tip: ${d.aiTacticalTip}`);
      }
    }
  }

  textLines.push('', `Poznatek z dat SeePointu: ${plan.learnedTipForSalesperson}`, '', `SeePoint OS: ${cleanBase}/planner`);

  return { subject, html, text: textLines.join('\n') };
}

export async function sendSalespersonActionPlans(params: {
  organizationId: string;
  actorUserId?: string | null;
  targetSalespersonCode?: string | null;
  overrideRecipientEmail?: string | null;
  isManual?: boolean;
  useAi?: boolean;
  baseUrl?: string;
}): Promise<{
  date: string;
  sentCount: number;
  skippedCount: number;
  results: Array<{
    salespersonCode: string;
    salespersonName: string;
    recipient: string | null;
    status: 'sent' | 'skipped_no_email' | 'skipped_empty' | 'skipped_already_sent' | 'skipped_env' | 'failed';
    error?: string;
  }>;
}> {
  const {
    organizationId,
    actorUserId,
    targetSalespersonCode,
    overrideRecipientEmail,
    isManual = false,
    useAi = true,
    baseUrl,
  } = params;

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true },
  });
  if (!org) throw new Error('Organizace nebyla nalezena.');

  const built = await buildAllSalespersonActionPlans({
    organizationId,
    actorUserId,
    useAi,
    targetSalespersonCode: targetSalespersonCode || null,
    ensureFresh: true,
    forceFresh: true,
  });

  // Prevent duplicate automated sends on the same day
  const alreadySentKeys = new Set<string>();
  if (!isManual) {
    const recentLogs = await prisma.emailLog.findMany({
      where: {
        organizationId,
        template: 'salesperson-action-plan',
        status: 'SENT',
        sentAt: { gte: new Date(Date.now() - 20 * 60 * 60 * 1000) },
      },
      select: { recipient: true, metadata: true },
    });
    for (const log of recentLogs) {
      const m = asObject(log.metadata);
      if (m.date === built.date && m.isManual !== true && typeof m.salespersonCode === 'string') {
        alreadySentKeys.add(`${m.salespersonCode}:${log.recipient.toLowerCase()}`);
      }
    }
  }

  let sentCount = 0;
  let skippedCount = 0;
  const results: Array<{
    salespersonCode: string;
    salespersonName: string;
    recipient: string | null;
    status: 'sent' | 'skipped_no_email' | 'skipped_empty' | 'skipped_already_sent' | 'skipped_env' | 'failed';
    error?: string;
  }> = [];

  for (const plan of built.plans) {
    const recipient = (
      targetSalespersonCode && overrideRecipientEmail?.trim()
        ? overrideRecipientEmail.trim()
        : plan.recipientEmail || ''
    ).toLowerCase();

    if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      skippedCount++;
      results.push({
        salespersonCode: plan.salespersonCode,
        salespersonName: plan.salespersonName,
        recipient: null,
        status: 'skipped_no_email',
      });
      continue;
    }

    // On automated batch runs (or "send to all"), skip salespeople who have 0 open orders, 0 inbox signals, and 0 seasonal CRM items
    const hasActionableContent =
      plan.deals.length > 0 || plan.inboxSignals.length > 0 || plan.seasonalOpportunities.length > 0;
    if (!targetSalespersonCode && !hasActionableContent) {
      skippedCount++;
      results.push({
        salespersonCode: plan.salespersonCode,
        salespersonName: plan.salespersonName,
        recipient,
        status: 'skipped_empty',
      });
      continue;
    }

    const dedupKey = `${plan.salespersonCode}:${recipient}`;
    if (!isManual && alreadySentKeys.has(dedupKey)) {
      skippedCount++;
      results.push({
        salespersonCode: plan.salespersonCode,
        salespersonName: plan.salespersonName,
        recipient,
        status: 'skipped_already_sent',
      });
      continue;
    }

    const rendered = renderSalespersonActionPlanEmail({
      organizationName: org.name,
      plan,
      baseUrl,
      freshness: built.freshness,
    });

    const idempHash = crypto
      .createHash('sha256')
      .update(`${organizationId}:sales-coach:${built.date}:${plan.salespersonCode}:${recipient}`)
      .digest('hex')
      .slice(0, 16);

    try {
      const sendRes = await sendTransactionalEmail({
        to: recipient,
        bcc: [],
        subject: rendered.subject,
        message: rendered.text,
        customHtml: rendered.html,
        template: 'salesperson-action-plan',
        organizationId,
        allowPlatformFallback: true,
        idempotencyKey: isManual ? undefined : `sales-coach/${built.date}/${idempHash}`,
        metadata: {
          date: built.date,
          salespersonCode: plan.salespersonCode,
          isManual,
        },
      });

      if (sendRes.status === 'sent') {
        sentCount++;
        results.push({
          salespersonCode: plan.salespersonCode,
          salespersonName: plan.salespersonName,
          recipient,
          status: 'sent',
        });
      } else {
        skippedCount++;
        results.push({
          salespersonCode: plan.salespersonCode,
          salespersonName: plan.salespersonName,
          recipient,
          status: 'skipped_env',
        });
      }
    } catch (err) {
      results.push({
        salespersonCode: plan.salespersonCode,
        salespersonName: plan.salespersonName,
        recipient,
        status: 'failed',
        error: err instanceof Error ? err.message : 'Chyba při odesílání e-mailu.',
      });
    }
  }

  return {
    date: built.date,
    sentCount,
    skippedCount,
    results,
  };
}
