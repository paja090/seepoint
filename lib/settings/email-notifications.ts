import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';

export interface EmailNotificationSettings {
  /** Hlídač expirací pronájmů, zakázek, rezervací, smluv a povolení */
  occupancyExpirationAlerts: boolean;
  /** Večerní plán práce na další den pracovníkům */
  workerDailyBriefing: boolean;
  /** Dodatečné změny v dnešním / zítřejším plánu práce pracovníkům */
  workerPlanChanges: boolean;
  /** Ranní přehled včerejších úkolů a přesunů pro manažery */
  managerMorningDigest: boolean;
  /** Manažerský / majitelský denní souhrn (Executive Digest) */
  ownerExecutiveDigest: boolean;
  /** Upozornění na žádosti a rozhodnutí ke schválení (Check-out / Výkazy) */
  checkoutApprovalEmails: boolean;
  /** Automatické rozesílání zápisů z porad manažerům */
  meetingReportEmails: boolean;
  /** Upozornění obchodníkovi při reakci klienta na nabídku nebo nahrání grafiky */
  offerClientResponseEmails: boolean;
  /** Individuální AI akční plán a strategie pro jednotlivé obchodníky */
  salespersonActionPlanEmails: boolean;
}

export type EmailNotificationKey = keyof EmailNotificationSettings;

export interface EmailNotificationCategoryMeta {
  key: EmailNotificationKey;
  title: string;
  description: string;
  scheduleHint: string;
  recipientsHint: string;
  templates: string[];
}

export const EMAIL_NOTIFICATION_CATEGORIES: EmailNotificationCategoryMeta[] = [
  {
    key: 'occupancyExpirationAlerts',
    title: 'Expirace zakázek, pronájmů, rezervací a smluv',
    description:
      'Denní souhrn blížících se konců pronájmů reklamních ploch, rezervací, klientských smluv a povolení nosičů.',
    scheduleHint: 'Denně ráno (při blížící se expiraci)',
    recipientsHint: 'Admin, Manažeři, Obchodníci',
    templates: ['occupancy-expiration-alerts'],
  },
  {
    key: 'salespersonActionPlanEmails',
    title: 'Osobní AI akční plán a strategie pro obchodníky',
    description:
      'Individuální e-mail pro každého obchodníka zvlášť s přehledem jeho rozpracovaných zakázek z tabulky, co chybí zajistit, strategií dalších kroků a signály z AI Inboxu (info@).',
    scheduleHint: 'Dle rozvrhu (např. Po & Čt v 08:00) nebo ručně',
    recipientsHint: 'Každý obchodník zvlášť (MM, M, V, Z, S)',
    templates: ['salesperson-action-plan'],
  },
  {
    key: 'workerDailyBriefing',
    title: 'Úkoly na další den pracovníkům (Večerní plán práce)',
    description:
      'Automatický večerní e-mail montážníkům a pracovníkům s rozpisem zítřejších zakázek, posádek a vozidel.',
    scheduleHint: 'Denně v 17:00',
    recipientsHint: 'Přiřazení pracovníci v plánu práce',
    templates: ['worker-daily-briefing'],
  },
  {
    key: 'workerPlanChanges',
    title: 'Dodatečné změny v plánu práce',
    description:
      'Upozornění pracovníkovi, pokud dispečer dodatečně přidá, přesune nebo změní zakázku na dnešek či zítřek.',
    scheduleHint: 'Průběžně při změně plánu',
    recipientsHint: 'Dotčení pracovníci',
    templates: ['worker-plan-change'],
  },
  {
    key: 'managerMorningDigest',
    title: 'Ranní přehled včerejších úkolů pro manažery',
    description:
      'Ranní rekapitulace nesplněných, přesunutých a dokončených zakázek z předchozího dne.',
    scheduleHint: 'Denně v 07:00',
    recipientsHint: 'Admin, Manažeři',
    templates: ['manager-morning-digest'],
  },
  {
    key: 'ownerExecutiveDigest',
    title: 'Manažerský / majitelský denní souhrn (Executive Digest)',
    description:
      'Souhrnný přehled klíčových ukazatelů, obchodu, realizací a priorit organizace.',
    scheduleHint: 'Denně dle nastavení Plánovače',
    recipientsHint: 'Vedení / vybraní příjemci',
    templates: ['owner-executive-digest'],
  },
  {
    key: 'offerClientResponseEmails',
    title: 'Reakce klienta na nabídku & nahrání grafiky',
    description:
      'Okamžité upozornění obchodníkovi, když klient online vybere/schválí nabídku nebo nahraje tiskové podklady.',
    scheduleHint: 'Okamžitě po akci klienta',
    recipientsHint: 'Obchodník zakázky / Admin',
    templates: ['offer-client-response', 'artwork-uploaded'],
  },
  {
    key: 'checkoutApprovalEmails',
    title: 'Schvalování check-outu a výkazů práce',
    description:
      'E-mailové upozornění při žádosti pracovníka o schválení a při rozhodnutí nadřízeného.',
    scheduleHint: 'Okamžitě při žádosti / schválení',
    recipientsHint: 'Schvalovatel / Pracovník',
    templates: ['owner-approval-request', 'owner-approval-decision'],
  },
  {
    key: 'meetingReportEmails',
    title: 'Zápisy z porad e-mailem',
    description:
      'Rozesílání souhrnného zápisu a úkolů z porady manažerům a účastníkům.',
    scheduleHint: 'Při uložení porady',
    recipientsHint: 'Manažeři a účastníci porady',
    templates: ['meeting-report'],
  },
];

const TEMPLATE_TO_SETTING_KEY = new Map<string, EmailNotificationKey>();
for (const cat of EMAIL_NOTIFICATION_CATEGORIES) {
  for (const tpl of cat.templates) {
    TEMPLATE_TO_SETTING_KEY.set(tpl, cat.key);
  }
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function resolveEmailNotificationSettingsFromDefaults(
  plannerDefaults: unknown,
  organizationId?: string
): EmailNotificationSettings {
  const defaults = asObject(plannerDefaults);
  const stored = asObject(defaults.emailNotificationSettings);
  const dailyBriefing = asObject(defaults.dailyWorkerBriefing);
  const managerDigest = asObject(defaults.managerMorningDigest);
  const ownerDigest = asObject(defaults.ownerEmailDigest);
  const salesCoach = asObject(defaults.salespersonCoach);

  const isDefaultSeePoint = organizationId === 'org_seepoint_default';

  return {
    // Expirace zakázek a pronájmů jsou ve výchozím stavu vypnuté
    occupancyExpirationAlerts:
      typeof stored.occupancyExpirationAlerts === 'boolean'
        ? stored.occupancyExpirationAlerts
        : false,

    workerDailyBriefing:
      typeof dailyBriefing.enabled === 'boolean'
        ? dailyBriefing.enabled
        : typeof stored.workerDailyBriefing === 'boolean'
        ? stored.workerDailyBriefing
        : isDefaultSeePoint,

    workerPlanChanges:
      typeof dailyBriefing.notifyChanges === 'boolean'
        ? dailyBriefing.notifyChanges
        : typeof stored.workerPlanChanges === 'boolean'
        ? stored.workerPlanChanges
        : true,

    managerMorningDigest:
      typeof managerDigest.enabled === 'boolean'
        ? managerDigest.enabled
        : typeof stored.managerMorningDigest === 'boolean'
        ? stored.managerMorningDigest
        : isDefaultSeePoint,

    ownerExecutiveDigest:
      typeof ownerDigest.enabled === 'boolean'
        ? ownerDigest.enabled
        : typeof stored.ownerExecutiveDigest === 'boolean'
        ? stored.ownerExecutiveDigest
        : isDefaultSeePoint,

    checkoutApprovalEmails:
      typeof stored.checkoutApprovalEmails === 'boolean'
        ? stored.checkoutApprovalEmails
        : true,

    meetingReportEmails:
      typeof stored.meetingReportEmails === 'boolean'
        ? stored.meetingReportEmails
        : true,

    offerClientResponseEmails:
      typeof stored.offerClientResponseEmails === 'boolean'
        ? stored.offerClientResponseEmails
        : true,

    salespersonActionPlanEmails:
      typeof salesCoach.enabled === 'boolean'
        ? salesCoach.enabled
        : typeof stored.salespersonActionPlanEmails === 'boolean'
        ? stored.salespersonActionPlanEmails
        : false,
  };
}

export async function getEmailNotificationSettings(
  organizationId: string
): Promise<EmailNotificationSettings> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { plannerDefaults: true },
  });
  return resolveEmailNotificationSettingsFromDefaults(org?.plannerDefaults, organizationId);
}

export async function saveEmailNotificationSettings(
  organizationId: string,
  patch: Partial<EmailNotificationSettings>
): Promise<EmailNotificationSettings> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { plannerDefaults: true },
  });
  const defaults = asObject(org?.plannerDefaults);
  const current = resolveEmailNotificationSettingsFromDefaults(defaults, organizationId);

  const next: EmailNotificationSettings = {
    occupancyExpirationAlerts:
      typeof patch.occupancyExpirationAlerts === 'boolean'
        ? patch.occupancyExpirationAlerts
        : current.occupancyExpirationAlerts,
    workerDailyBriefing:
      typeof patch.workerDailyBriefing === 'boolean'
        ? patch.workerDailyBriefing
        : current.workerDailyBriefing,
    workerPlanChanges:
      typeof patch.workerPlanChanges === 'boolean'
        ? patch.workerPlanChanges
        : current.workerPlanChanges,
    managerMorningDigest:
      typeof patch.managerMorningDigest === 'boolean'
        ? patch.managerMorningDigest
        : current.managerMorningDigest,
    ownerExecutiveDigest:
      typeof patch.ownerExecutiveDigest === 'boolean'
        ? patch.ownerExecutiveDigest
        : current.ownerExecutiveDigest,
    checkoutApprovalEmails:
      typeof patch.checkoutApprovalEmails === 'boolean'
        ? patch.checkoutApprovalEmails
        : current.checkoutApprovalEmails,
    meetingReportEmails:
      typeof patch.meetingReportEmails === 'boolean'
        ? patch.meetingReportEmails
        : current.meetingReportEmails,
    offerClientResponseEmails:
      typeof patch.offerClientResponseEmails === 'boolean'
        ? patch.offerClientResponseEmails
        : current.offerClientResponseEmails,
    salespersonActionPlanEmails:
      typeof patch.salespersonActionPlanEmails === 'boolean'
        ? patch.salespersonActionPlanEmails
        : current.salespersonActionPlanEmails,
  };

  const prevDailyBriefing = asObject(defaults.dailyWorkerBriefing);
  const prevManagerDigest = asObject(defaults.managerMorningDigest);
  const prevOwnerDigest = asObject(defaults.ownerEmailDigest);
  const prevSalesCoach = asObject(defaults.salespersonCoach);

  const updatedDefaults: Record<string, unknown> = {
    ...defaults,
    emailNotificationSettings: next,
    dailyWorkerBriefing: {
      ...prevDailyBriefing,
      enabled: next.workerDailyBriefing,
      notifyChanges: next.workerPlanChanges,
    },
    managerMorningDigest: {
      ...prevManagerDigest,
      enabled: next.managerMorningDigest,
    },
    ownerEmailDigest: {
      ...prevOwnerDigest,
      enabled: next.ownerExecutiveDigest,
    },
    salespersonCoach: {
      ...prevSalesCoach,
      enabled: next.salespersonActionPlanEmails,
    },
  };

  await prisma.organization.update({
    where: { id: organizationId },
    data: {
      plannerDefaults: updatedDefaults as unknown as Prisma.InputJsonValue,
    },
  });

  return next;
}

export function getManagedNotificationKeyForTemplate(
  template?: string | null
): EmailNotificationKey | null {
  if (!template) return null;
  return TEMPLATE_TO_SETTING_KEY.get(template) ?? null;
}

export async function isEmailTemplateEnabledForOrganization(
  organizationId: string,
  template?: string | null
): Promise<boolean> {
  const key = getManagedNotificationKeyForTemplate(template);
  if (!key) return true;
  const settings = await getEmailNotificationSettings(organizationId);
  return settings[key] !== false;
}
