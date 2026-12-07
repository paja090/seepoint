import ExcelJS from 'exceljs';
import { prisma } from '@/lib/db';
import {
  ClientPricingSegment,
  ClientStatus,
  CrmOrderStatus,
  CrmProjectType,
  CrmTaskType,
  Prisma,
} from '@prisma/client';
import { normalizeClientName, nextCrmOrderNumber } from '@/lib/crm/domain';
import {
  extractExcelCellHyperlink,
  isSeePointOrganization,
  parseCsvRows,
  unwrapExcelValueToString,
} from '@/lib/work/google-sheets-sync';

export const DEFAULT_GOOGLE_SALES_SHEET_URL =
  process.env.GOOGLE_SALES_SHEET_URL ||
  'https://docs.google.com/spreadsheets/d/1AdXE894895FfDlkhvp_HMs31x1Te2ZAeZbjZZW9DEKo/edit?gid=311603038#gid=311603038';

export const DEFAULT_GOOGLE_SALES_SHEET_CSV_URL =
  process.env.GOOGLE_SALES_SHEET_CSV_URL ||
  'https://docs.google.com/spreadsheets/d/1AdXE894895FfDlkhvp_HMs31x1Te2ZAeZbjZZW9DEKo/export?format=csv&gid=311603038';

/**
 * Converts any Google Sheets URL (/edit, /export?format=csv&gid=..., etc.) to a full-workbook
 * XLSX export URL WITHOUT `gid=...` so that ALL worksheets (`ZAKÁZKY`, `LEADY - Potenciální zakázky`, `CRM`)
 * are downloaded together in a single request.
 */
export function toGoogleSalesSheetsXlsxUrl(url: string): string | null {
  if (!/docs\.google\.com\/spreadsheets/i.test(url)) return null;
  const docIdMatch = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/i);
  if (docIdMatch?.[1]) {
    return `https://docs.google.com/spreadsheets/d/${docIdMatch[1]}/export?format=xlsx`;
  }
  if (/format=csv/i.test(url)) {
    return url.replace(/format=csv/gi, 'format=xlsx').replace(/([?&])gid=\d+&?/gi, '$1').replace(/[?&]$/, '');
  }
  if (/format=xlsx/i.test(url)) return url;
  if (/\/edit/i.test(url)) {
    return url.replace(/\/edit.*$/i, '/export?format=xlsx');
  }
  return null;
}

/**
 * Canonical salesperson codes and aliases as configured by SeePoint management:
 * MM: Miroslav Mec
 * M / MK: Marek Konečný (canonical code: M, display: M / MK)
 * V / VK: Vladimíra Konečná (canonical code: V, display: V / VK)
 * Z / ZV: Zuzana Vavrečková (canonical code: Z, display: Z / ZV)
 * S / SSS: Silva (Silvie) (canonical code: S, display: S / SSS)
 */
export type CanonicalSalesperson = {
  code: string;
  displayCode: string;
  name: string;
  email?: string;
  aliases: string[];
};

export const CANONICAL_SALESPEOPLE: CanonicalSalesperson[] = [
  {
    code: 'MM',
    displayCode: 'MM',
    name: 'Miroslav Mec',
    email: 'mirek.mec@seepoint.cz',
    aliases: ['mm', 'mec', 'miroslav'],
  },
  {
    code: 'M',
    displayCode: 'M / MK',
    name: 'Marek Konečný',
    email: 'marek.konecny@seepoint.cz',
    aliases: ['m', 'mk', 'konecny', 'konečný', 'marek', 'sp'],
  },
  {
    code: 'V',
    displayCode: 'V / VK',
    name: 'Vladimíra Konečná',
    email: 'vladka.konecna@seepoint.cz',
    aliases: ['v', 'vk', 'vladka', 'vlaďka', 'vladimira', 'vladimíra'],
  },
  {
    code: 'Z',
    displayCode: 'Z / ZV',
    name: 'Zuzana Vavrečková',
    email: 'zuzana.vavreckova@seepoint.cz',
    aliases: ['z', 'zv', 'vavreckova', 'vavrečková', 'zuzana'],
  },
  {
    code: 'S',
    displayCode: 'S / SSS',
    name: 'Silva',
    email: 'silva@seepoint.cz',
    aliases: ['s', 'sss', 'ss', 'silva', 'silvie'],
  },
];

export const KNOWN_SALESPEOPLE: Record<string, { code: string; displayCode: string; name: string; email?: string }> = {
  mm: { code: 'MM', displayCode: 'MM', name: 'Miroslav Mec', email: 'mirek.mec@seepoint.cz' },
  m: { code: 'M', displayCode: 'M / MK', name: 'Marek Konečný', email: 'marek.konecny@seepoint.cz' },
  mk: { code: 'M', displayCode: 'M / MK', name: 'Marek Konečný', email: 'marek.konecny@seepoint.cz' },
  sp: { code: 'M', displayCode: 'M / MK', name: 'Marek Konečný', email: 'marek.konecny@seepoint.cz' },
  v: { code: 'V', displayCode: 'V / VK', name: 'Vladimíra Konečná', email: 'vladka.konecna@seepoint.cz' },
  vk: { code: 'V', displayCode: 'V / VK', name: 'Vladimíra Konečná', email: 'vladka.konecna@seepoint.cz' },
  z: { code: 'Z', displayCode: 'Z / ZV', name: 'Zuzana Vavrečková', email: 'zuzana.vavreckova@seepoint.cz' },
  zv: { code: 'Z', displayCode: 'Z / ZV', name: 'Zuzana Vavrečková', email: 'zuzana.vavreckova@seepoint.cz' },
  s: { code: 'S', displayCode: 'S / SSS', name: 'Silva', email: 'silva@seepoint.cz' },
  sss: { code: 'S', displayCode: 'S / SSS', name: 'Silva', email: 'silva@seepoint.cz' },
  ss: { code: 'S', displayCode: 'S / SSS', name: 'Silva', email: 'silva@seepoint.cz' },
  silva: { code: 'S', displayCode: 'S / SSS', name: 'Silva', email: 'silva@seepoint.cz' },
  silvie: { code: 'S', displayCode: 'S / SSS', name: 'Silva', email: 'silva@seepoint.cz' },
  lv: { code: 'LV', displayCode: 'LV', name: 'Lenka Valíčková', email: 'lenka.valickova@seepoint.cz' },
  podpora: { code: 'PODPORA', displayCode: 'PODPORA', name: 'Zákaznická podpora' },
};

export function resolveCanonicalSalesperson(raw?: string | null): {
  code: string;
  displayCode: string;
  name: string;
  email?: string;
} {
  if (!raw || !raw.trim()) {
    return { code: 'OBCHOD', displayCode: 'OBCHOD', name: 'Obchodní tým' };
  }
  const clean = raw.trim().toLowerCase();
  if (KNOWN_SALESPEOPLE[clean]) {
    const k = KNOWN_SALESPEOPLE[clean];
    return { code: k.code, displayCode: k.displayCode, name: k.name, email: k.email };
  }
  for (const sp of CANONICAL_SALESPEOPLE) {
    if (sp.code.toLowerCase() === clean || sp.aliases.includes(clean)) {
      return { code: sp.code, displayCode: sp.displayCode, name: sp.name, email: sp.email };
    }
  }
  return { code: raw.trim().toUpperCase(), displayCode: raw.trim().toUpperCase(), name: raw.trim() };
}

function resolveSingleSalesProjectType(rawToken: string): {
  projectType: CrmProjectType;
  label: string;
  shortName: string;
} {
  const clean = rawToken.trim().toUpperCase();
  if (clean === 'CP' || clean.includes('POSTER') || clean.includes('CITTY')) {
    return { projectType: 'CITY_POSTER', label: 'City Poster (CP)', shortName: 'City Poster' };
  }
  if (clean === 'PL' || clean.includes('LAVIČ') || clean.includes('LAVIC') || clean.includes('BENCH')) {
    return { projectType: 'BENCH', label: 'Promo Lavička (PL)', shortName: 'Promo Lavička' };
  }
  if (clean === 'T' || clean === 'TOWER') {
    return { projectType: 'TOWER', label: 'Tower (T)', shortName: 'Tower' };
  }
  if (clean === 'MT' || clean.includes('MINITOWER')) {
    return { projectType: 'TOWER', label: 'MiniTower (MT)', shortName: 'MiniTower' };
  }
  if (clean === 'PH' || clean.includes('HORIZONT')) {
    return { projectType: 'HORIZON', label: 'Promohorizont (PH)', shortName: 'Promohorizont' };
  }
  if (clean === 'CLV' || clean.includes('LIGHT') || clean.includes('VITR')) {
    return { projectType: 'CLV', label: 'Citylight (CLV)', shortName: 'Citylight' };
  }
  if (clean === 'NAV' || clean.includes('NAVIGAC')) {
    return { projectType: 'NAVIGATION', label: 'Navigace (Nav)', shortName: 'Navigace' };
  }
  if (clean === 'CG' || clean.includes('GALLERY') || clean.includes('GALERIE')) {
    return { projectType: 'CITY_GALLERY', label: 'Výstavní projekt (CG)', shortName: 'City Gallery' };
  }
  if (clean === 'BILLBOARD' || clean === 'BB') {
    return { projectType: 'OTHER', label: 'Billboard', shortName: 'Billboard' };
  }
  if (clean === 'PLACHTA' || clean === 'BANNER') {
    return { projectType: 'OTHER', label: 'Plachta', shortName: 'Plachta' };
  }
  if (clean === 'NÁLEPKY' || clean === 'NALEPKY') {
    return { projectType: 'OTHER', label: 'Nálepky', shortName: 'Nálepky' };
  }
  if (clean.includes('TISK') && clean.includes('LEPEN')) {
    return { projectType: 'OTHER', label: 'Tisk / Lepení', shortName: 'Tisk / Lepení' };
  }
  return { projectType: 'OTHER', label: rawToken.trim(), shortName: rawToken.trim() };
}

/**
 * Maps shorthand carrier / campaign types (including multi-carrier combinations like "PL, CP", "CP, PL, T")
 * to Prisma CrmProjectType and descriptive labels.
 */
export function resolveSalesProjectType(raw?: string | null): { projectType: CrmProjectType; label: string } {
  if (!raw || !raw.trim()) {
    return { projectType: 'OTHER', label: 'Ostatní media' };
  }
  const trimmed = raw.trim();
  if (/[,+;]/.test(trimmed)) {
    const parts = trimmed
      .split(/[,+;]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      const resolved = parts.map((p) => resolveSingleSalesProjectType(p));
      const distinctTypes = new Set(resolved.map((r) => r.projectType));
      const shortNames = Array.from(new Set(resolved.map((r) => r.shortName)));
      const codeList = parts.map((p) => p.toUpperCase()).join(', ');
      return {
        projectType: distinctTypes.size === 1 ? resolved[0].projectType : 'COMBINED',
        label: `${shortNames.join(' + ')} (${codeList})`,
      };
    }
  }
  const single = resolveSingleSalesProjectType(trimmed);
  return { projectType: single.projectType, label: single.label };
}

const CZECH_MONTH_NAMES = [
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

/**
 * Formats period cells where Google Sheets exports Month/Year dates as 1st of month (e.g. "1.11.2026" -> "listopad 2026"),
 * while leaving free-text periods (e.g. "leden 2026", "jaro 2026") untouched.
 */
export function formatSalesPeriodLabel(rawPeriod?: string | null): string {
  if (!rawPeriod || !rawPeriod.trim()) return '';
  const clean = rawPeriod.trim();
  const czFirstDayMatch = clean.match(/^1\.(\d{1,2})\.(\d{4})$/);
  if (czFirstDayMatch) {
    const monthIdx = Number.parseInt(czFirstDayMatch[1], 10) - 1;
    const year = czFirstDayMatch[2];
    if (monthIdx >= 0 && monthIdx < 12) {
      return `${CZECH_MONTH_NAMES[monthIdx]} ${year}`;
    }
  }
  const isoFirstDayMatch = clean.match(/^(\d{4})-(\d{2})-01$/);
  if (isoFirstDayMatch) {
    const year = isoFirstDayMatch[1];
    const monthIdx = Number.parseInt(isoFirstDayMatch[2], 10) - 1;
    if (monthIdx >= 0 && monthIdx < 12) {
      return `${CZECH_MONTH_NAMES[monthIdx]} ${year}`;
    }
  }
  return clean;
}

export function parseBooleanCell(val: unknown): boolean {
  if (val === true || val === 1) return true;
  if (!val) return false;
  const s = String(val).trim().toUpperCase();
  return s === 'TRUE' || s === 'ANO' || s === '1' || s === 'YES';
}

export function parseCzechDateShortOrFull(str: string, defaultYear = 2026): Date | null {
  if (!str || !str.trim()) return null;
  const clean = str.trim().replace(/\s+/g, '');

  // ISO string check (strict YYYY-MM-DD)
  const isoMatch = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const d = new Date(`${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}T00:00:00.000Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // Format: d.m.yyyy e.g. 1.12.2026 or 17.11.2026
  const fullMatch = clean.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\.?$/);
  if (fullMatch) {
    const day = Number.parseInt(fullMatch[1], 10);
    const month = Number.parseInt(fullMatch[2], 10) - 1;
    const year = Number.parseInt(fullMatch[3], 10);
    if (month < 0 || month > 11 || day < 1 || day > 31) return null;
    const d = new Date(Date.UTC(year, month, day, 0, 0, 0));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // Format: d.m. e.g. 28.2. or 27.11.
  const shortMatch = clean.match(/^(\d{1,2})\.(\d{1,2})\.?$/);
  if (shortMatch) {
    const day = Number.parseInt(shortMatch[1], 10);
    const month = Number.parseInt(shortMatch[2], 10) - 1;
    if (month < 0 || month > 11 || day < 1 || day > 31) return null;
    const d = new Date(Date.UTC(defaultYear, month, day, 0, 0, 0));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  return null;
}

export function parseCampaignDates(
  rawFrom: unknown,
  rawTo: unknown,
  defaultYear = 2026
): { dateFrom: Date | null; dateTo: Date | null } {
  let dFrom: Date | null = null;
  let dTo: Date | null = null;

  if (rawFrom instanceof Date && !Number.isNaN(rawFrom.getTime())) {
    dFrom = rawFrom;
  } else if (typeof rawFrom === 'string' && rawFrom.trim()) {
    dFrom = parseCzechDateShortOrFull(rawFrom, defaultYear);
  }

  const baseYear = dFrom ? dFrom.getUTCFullYear() : defaultYear;

  if (rawTo instanceof Date && !Number.isNaN(rawTo.getTime())) {
    dTo = rawTo;
  } else if (typeof rawTo === 'string' && rawTo.trim()) {
    dTo = parseCzechDateShortOrFull(rawTo, baseYear);
  }

  // If dateTo month is earlier than dateFrom month (e.g. 1.12. to 28.2.), wrap year to next year
  if (dFrom && dTo && dTo.getTime() < dFrom.getTime()) {
    const toYear = dTo.getUTCFullYear();
    const fromYear = dFrom.getUTCFullYear();
    if (toYear <= fromYear) {
      dTo = new Date(Date.UTC(fromYear + 1, dTo.getUTCMonth(), dTo.getUTCDate(), 0, 0, 0));
    }
  }

  return { dateFrom: dFrom, dateTo: dTo };
}

export function parseContactDetails(
  rawContactPerson?: string | null,
  rawContactDetail?: string | null,
  fallbackNotes?: string | null
): {
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
} {
  const personStr = (rawContactPerson || '').trim();
  const detailStr = (rawContactDetail || '').trim();
  const fallbackStr = (fallbackNotes || '').trim();

  let email: string | null = null;
  let phone: string | null = null;

  const combined = `${personStr} ${detailStr}`.trim();
  const emailMatch =
    combined.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/) ||
    fallbackStr.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (emailMatch) {
    email = emailMatch[0].trim().toLowerCase();
  }

  const phoneRegex = /(?:\+?[0-9]{1,4}[\s-]*)?(?:[0-9]{3}[\s-]*[0-9]{3}[\s-]*[0-9]{3,4})/;
  const phoneMatch = combined.match(phoneRegex);
  if (phoneMatch) {
    phone = phoneMatch[0].trim();
  }

  // Split personStr into first and last name
  let cleanName = personStr
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '')
    .replace(phoneRegex, '')
    .replace(/\b(?:e-?mail|mobil|tel\.?)\s*:/gi, '')
    .trim();

  if (!cleanName && detailStr) {
    cleanName = detailStr
      .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '')
      .replace(phoneRegex, '')
      .replace(/\b(?:e-?mail|mobil|tel\.?)\s*:/gi, '')
      .replace(/[,;|/]+/g, ' ')
      .trim();
  }

  const tokens = cleanName.split(/\s+/).filter(Boolean);
  const firstName = tokens[0] || 'Obchodní';
  const lastName = tokens.slice(1).join(' ') || tokens[0] || 'Kontakt';

  return { firstName, lastName, email, phone };
}

export type SalesSheetSource = 'ORDERS' | 'LEADS';

export type ParsedGoogleSalesRow = {
  sheetRowIndex: number;
  sheetSource?: SalesSheetSource;
  period: string;
  salespersonCode: string;
  salespersonName: string;
  clientName: string;
  contactPerson: string | null;
  contactDetail: string | null;
  nextActionRaw?: string | null;
  nextActionDate?: Date | null;
  actionNote?: string | null;
  internalSheetNote?: string | null;
  carrierTypeRaw: string;
  carrierTypeLabel: string;
  projectType: CrmProjectType;
  isCampaignConfirmed: boolean;
  isCompletedOrder?: boolean;
  hasOffer?: boolean;
  orderCode: string | null;
  dateFrom: Date | null;
  dateTo: Date | null;
  checklist: {
    hotovaZakazka?: boolean;
    nabidka?: boolean;
    planPrace: boolean;
    slozkaFtd: boolean;
    grafikaOdKlienta: boolean;
    grafikaDoTisku: boolean;
    vytisteno: boolean;
    instalace: boolean;
    nahranaFtd: boolean;
    fakturace: boolean;
    odeslFtd: boolean;
    odeslFakt: boolean;
  };
  computedStatus: CrmOrderStatus;
  sheetKey: string;
};

export type ParsedGoogleSalesCrmRow = {
  sheetRowIndex: number;
  salespersonCode: string;
  salespersonName: string;
  companyName: string;
  industry: string | null;
  pricingSegment: ClientPricingSegment;
  clientStatus: ClientStatus;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  eventTiming: string | null;
  outreachTiming: string | null;
  clientInfo: string | null;
  lastBudgetCzk: number | null;
  lastBudgetRaw: string | null;
  orderOrLink: string | null;
  statusRaw: string | null;
  doneNote: string | null;
  findingsNote: string | null;
  nextStep: string | null;
};

export function isPlaceholderSalesClientName(raw?: string | null): boolean {
  if (!raw) return true;
  const clean = raw.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!clean) return true;
  return (
    clean === 'doplnit' ||
    clean === 'doplnit...' ||
    /^doplnit\b/i.test(clean) ||
    /^[\s?.-]+$/.test(clean)
  );
}

export function stripDiacriticsLower(value?: string | null): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function stemCzechBrandToken(word: string): string {
  if (word.length < 7) return word;
  return word.replace(/(?:icka|icky|icke|ice|ska|sky|ske|ova|ovy|ove)$/, '');
}

export function simplifySalesCompanyBrand(raw?: string | null): {
  spaced: string;
  compact: string;
  tokens: string[];
  stemmed: string;
} {
  const base = stripDiacriticsLower(raw)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(
      /\b(prispevkova organizace|pobocny spolek|spol s r o|spol sro|s r o|sro|a s|v o s|vos|k s|z s|zs|z u|zu|o p s|ops|nadace|narodni podnik|ceska republika|czech republic|czech|cr)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = base.split(' ').filter(Boolean);
  return {
    spaced: tokens.join(' '),
    compact: tokens.join(''),
    tokens,
    stemmed: tokens.map(stemCzechBrandToken).join(' '),
  };
}

function extractParentheticalAcronyms(raw?: string | null): string[] {
  if (!raw) return [];
  const matches = raw.matchAll(/\(([A-Za-z0-9]{2,10})\)/g);
  const out: string[] = [];
  for (const m of matches) {
    if (m[1]) out.push(stripDiacriticsLower(m[1]));
  }
  return out;
}

function computeBrandInitialism(raw?: string | null): string | null {
  const { tokens } = simplifySalesCompanyBrand(raw);
  const sig = tokens.filter((t) => t.length >= 2);
  if (sig.length < 3) return null;
  return sig.map((t) => t[0]).join('');
}

export type MatchableClientLike = {
  id: string;
  name: string;
  normalizedName: string;
  tradingName?: string | null;
  companyId?: string | null;
  email?: string | null;
  active?: boolean;
};

/**
 * Matches a Google Sales Sheet client/company name against existing CRM Client records
 * using ARES legal-suffix stripping, tradingName, parenthetical/initialism acronyms (e.g. NDM, DPO, ERUNI, SHF),
 * Czech stem normalization (e.g. Vítkovická aréna <-> VÍTKOVICE ARÉNA, a.s.), and branch/campaign prefix extraction
 * (e.g. "Hruška - Ludgeřovice" -> "Hruška", "LIDL - ODDELENI..." -> "Lidl Česká republika s.r.o.").
 */
export function findSmartMatchingClient<T extends MatchableClientLike>(
  rawName: string,
  candidates: Iterable<T>,
  rawEmail?: string | null
): T | null {
  const activeList: T[] = [];
  for (const c of candidates) {
    if (c.active === false) continue;
    if (c.normalizedName?.startsWith('[merged-')) continue;
    activeList.push(c);
  }
  if (!activeList.length) return null;

  const rankBest = (matches: T[]): T | null => {
    if (!matches.length) return null;
    if (matches.length === 1) return matches[0];
    return [...matches].sort((a, b) => {
      const scoreA = (a.companyId ? 100 : 0) + (a.tradingName ? 20 : 0) + (a.email ? 5 : 0);
      const scoreB = (b.companyId ? 100 : 0) + (b.tradingName ? 20 : 0) + (b.email ? 5 : 0);
      return scoreB - scoreA;
    })[0];
  };

  const queryNormPlain = stripDiacriticsLower(normalizeClientName(rawName));
  const queryBrand = simplifySalesCompanyBrand(rawName);
  const cleanEmail = rawEmail?.trim().toLowerCase() || null;

  // 1. Exact or diacritic-free normalizedName match
  const tier1 = activeList.filter(
    (c) =>
      c.normalizedName === normalizeClientName(rawName) ||
      stripDiacriticsLower(c.normalizedName) === queryNormPlain
  );
  if (tier1.length) return rankBest(tier1);

  // 2. Simplified brand name / tradingName / Czech stem match
  if (queryBrand.compact.length >= 3) {
    const tier2 = activeList.filter((c) => {
      const nameBrand = simplifySalesCompanyBrand(c.name);
      const tradBrand = c.tradingName ? simplifySalesCompanyBrand(c.tradingName) : null;
      if (nameBrand.compact === queryBrand.compact) return true;
      if (tradBrand && tradBrand.compact === queryBrand.compact) return true;
      if (queryBrand.tokens.length >= 2) {
        if (nameBrand.stemmed && nameBrand.stemmed === queryBrand.stemmed) return true;
        if (tradBrand?.stemmed && tradBrand.stemmed === queryBrand.stemmed) return true;
      }
      return false;
    });
    if (tier2.length) return rankBest(tier2);
  }

  // 3. Explicit acronym in tradingName/name (e.g. "(ERUNI)", "(SHF)") or >=3-letter initialism (e.g. "NDM", "DPO", "DPB")
  if (queryBrand.tokens.length === 1 && queryBrand.compact.length >= 3 && queryBrand.compact.length <= 8) {
    const tier3 = activeList.filter((c) => {
      const parenAcronyms = [
        ...extractParentheticalAcronyms(c.name),
        ...extractParentheticalAcronyms(c.tradingName),
      ];
      if (parenAcronyms.includes(queryBrand.compact)) return true;
      const initName = computeBrandInitialism(c.name);
      const initTrad = computeBrandInitialism(c.tradingName);
      if (initName === queryBrand.compact || initTrad === queryBrand.compact) {
        return true;
      }
      return false;
    });
    if (tier3.length === 1 || (tier3.length > 1 && cleanEmail)) {
      if (cleanEmail) {
        const byEmail = tier3.filter((c) => c.email?.toLowerCase() === cleanEmail);
        if (byEmail.length) return rankBest(byEmail);
      }
      return rankBest(tier3);
    }
  }

  const matchByBrandPrefix = (brand: ReturnType<typeof simplifySalesCompanyBrand>): T | null => {
    if (brand.compact.length < 5) return null;
    const prefixMatches = activeList.filter((c) => {
      const nameBrand = simplifySalesCompanyBrand(c.name);
      const tradBrand = c.tradingName ? simplifySalesCompanyBrand(c.tradingName) : null;
      if (nameBrand.spaced.startsWith(`${brand.spaced} `) || tradBrand?.spaced.startsWith(`${brand.spaced} `)) {
        return true;
      }
      if (
        nameBrand.compact.startsWith(brand.compact) &&
        (c.email?.toLowerCase().includes(`@${brand.compact}.`) || (tradBrand && tradBrand.compact.startsWith(brand.compact)))
      ) {
        return true;
      }
      // Multi-word subset inside official venue/centre name (e.g. "nova karolina" -> "Forum Nová Karolina", "ski bila" -> "Ski areál Bílá")
      if (
        brand.tokens.length >= 2 &&
        brand.tokens.every((tk) => tk.length >= 3 && (nameBrand.tokens.includes(tk) || tradBrand?.tokens.includes(tk)))
      ) {
        return true;
      }
      return false;
    });
    const distinctIcos = new Set(prefixMatches.map((m) => m.companyId).filter(Boolean));
    if (distinctIcos.size > 1) return null;
    return rankBest(prefixMatches);
  };

  // 4. Branch / campaign suffix separator (e.g. "Hruška - Ludgeřovice", "RT Torax - Nalepky", "LIDL - ODDELENI...")
  const dashSplit = rawName.split(/\s+[-–/]\s*|\s*[-–]\s+/);
  if (dashSplit.length >= 2) {
    const basePart = dashSplit[0].trim();
    const baseBrand = simplifySalesCompanyBrand(basePart);
    if (baseBrand.compact.length >= 4) {
      const exactPrefixMatch = activeList.filter((c) => {
        const nb = simplifySalesCompanyBrand(c.name);
        const tb = c.tradingName ? simplifySalesCompanyBrand(c.tradingName) : null;
        return (
          stripDiacriticsLower(c.normalizedName) === stripDiacriticsLower(basePart) ||
          nb.compact === baseBrand.compact ||
          tb?.compact === baseBrand.compact
        );
      });
      if (exactPrefixMatch.length) return rankBest(exactPrefixMatch);

      const fuzzyPrefix = matchByBrandPrefix(baseBrand);
      if (fuzzyPrefix) return fuzzyPrefix;
    }
  }

  // 5. Distinctive brand prefix (e.g. "CANIS" -> "CANIS SAFETY a.s.", "BoREALITY" -> "BO! reality a finance s.r.o.", "veolia" -> "Veolia Energie ČR, a.s.")
  return matchByBrandPrefix(queryBrand);
}

export function resolveCrmIndustryPricingSegment(industry?: string | null): ClientPricingSegment {
  if (!industry || !industry.trim()) return 'COMMERCIAL';
  const clean = industry.trim().toLowerCase();
  if (/divadl|kultur|sport|hudb|koncert|festival|galeri|muze/i.test(clean)) {
    return 'CULTURE_SPORT';
  }
  if (/nezisk|nadac|charit|spolek|obec|měst|mest|kraj|veřej|verej|škol|skol|univerzit/i.test(clean)) {
    return 'PUBLIC_NONPROFIT';
  }
  return 'COMMERCIAL';
}

export function resolveCrmRowClientStatus(rawStatus?: string | null): ClientStatus {
  if (!rawStatus || !rawStatus.trim()) return 'ACTIVE';
  const clean = rawStatus.trim().toLowerCase();
  if (/osloven|lead|potenci|poptáv|poptav|nový|novy/i.test(clean)) {
    return 'LEAD';
  }
  if (/neaktiv|býval|byval|ukonč|ukonc/i.test(clean)) {
    return 'INACTIVE';
  }
  return 'ACTIVE';
}

const CRM_SHEET_NOTE_START = '--- [Google Tabulka CRM] ---';
const CRM_SHEET_NOTE_END = '--- [/Google Tabulka CRM] ---';

export function buildCrmSheetIntelligenceBlock(row: ParsedGoogleSalesCrmRow): string {
  const lines: string[] = [CRM_SHEET_NOTE_START];
  lines.push(`Obchodník: ${row.salespersonName} (${row.salespersonCode})`);
  const metaParts: string[] = [];
  if (row.industry) metaParts.push(`Odvětví: ${row.industry}`);
  if (row.statusRaw) metaParts.push(`Stav v tabulce: ${row.statusRaw}`);
  if (metaParts.length) lines.push(metaParts.join(' · '));
  if (row.clientInfo) lines.push(`Ujednání / informace: ${row.clientInfo}`);
  if (row.lastBudgetCzk !== null) {
    lines.push(`Poslední budget / ceny: ${row.lastBudgetCzk.toLocaleString('cs-CZ')} Kč`);
  } else if (row.lastBudgetRaw) {
    lines.push(`Poslední budget / ceny: ${row.lastBudgetRaw}`);
  }
  const timingParts: string[] = [];
  if (row.eventTiming) timingParts.push(`Termíny akcí: ${row.eventTiming}`);
  if (row.outreachTiming) timingParts.push(`Termín oslovení: ${row.outreachTiming}`);
  if (timingParts.length) lines.push(timingParts.join(' · '));
  if (row.orderOrLink) lines.push(`Objednávka / odkaz: ${row.orderOrLink}`);
  if (row.doneNote) lines.push(`Uděláno: ${row.doneNote}`);
  if (row.findingsNote) lines.push(`Zjištěno: ${row.findingsNote}`);
  if (row.nextStep) lines.push(`Další krok: ${row.nextStep}`);
  lines.push(CRM_SHEET_NOTE_END);
  return lines.join('\n');
}

export function mergeClientNoteWithCrmSheetBlock(existingNote: string | null | undefined, block: string): string {
  const current = (existingNote || '').trim();
  if (!current) return block;
  const startIdx = current.indexOf(CRM_SHEET_NOTE_START);
  const endIdx = current.indexOf(CRM_SHEET_NOTE_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = current.slice(0, startIdx).trim();
    const after = current.slice(endIdx + CRM_SHEET_NOTE_END.length).trim();
    return [before, block, after].filter(Boolean).join('\n\n');
  }
  return `${current}\n\n${block}`;
}

export function parseGoogleSalesSheetRows(
  rows: Array<{ rowNumber: number; cells: string[] }>,
  defaultYear = 2026,
  options?: { sheetSource?: SalesSheetSource }
): ParsedGoogleSalesRow[] {
  if (!rows.length) return [];
  const sheetSource: SalesSheetSource = options?.sheetSource || 'ORDERS';

  const headerIdx = rows.findIndex(
    (r) =>
      r.cells.some((c) => /klient/i.test(c)) &&
      r.cells.some((c) => /obchodn/i.test(c))
  );

  if (headerIdx === -1) {
    throw new Error(
      'Hlavička tabulky zakázek obchodníků nebyla nalezena (očekávány sloupce OBCHODNÍK / KLIENT / TYP ZAKÁZKY).'
    );
  }

  const header = rows[headerIdx].cells.map((c) => c.replace(/\s+/g, ' ').toLowerCase().trim());

  const exactKlientIdx = header.findIndex((h) => h === 'klient');
  const fallbackKlientIdx = header.findIndex(
    (h) =>
      h.includes('klient') &&
      !h.includes('gg') &&
      !h.includes('ftd') &&
      !h.includes('fakt') &&
      !h.includes('grafik')
  );

  const druhaPoznamkaIdx = header.findIndex(
    (h) =>
      h.includes('ppoznámka') ||
      h.includes('ppoznamka') ||
      h.includes('poznámka 2') ||
      h.includes('poznamka 2')
  );

  const poznamkaIdx = header.findIndex(
    (h, idx) =>
      idx !== druhaPoznamkaIdx &&
      (h === 'poznamka' ||
        h === 'poznámka' ||
        h.includes('poznamka /') ||
        h.includes('poznámka /') ||
        h.startsWith('poznamka') ||
        h.startsWith('poznámka'))
  );

  const colIdx = {
    obdobi: header.findIndex((h) => h.includes('obdob')),
    obchodnik: header.findIndex((h) => h.includes('obchodn')),
    dalsiAkcniKrokTermin: header.findIndex(
      (h) =>
        h.includes('další akční krok') ||
        h.includes('dalsi akcni krok') ||
        h.includes('akční krok') ||
        h.includes('akcni krok')
    ),
    hotovaZakazka: header.findIndex(
      (h) => h.includes('hotová zakázka') || h.includes('hotova zakazka') || h.includes('hotová') || h.includes('hotova')
    ),
    klient: exactKlientIdx !== -1 ? exactKlientIdx : fallbackKlientIdx,
    poznamka: poznamkaIdx,
    druhaPoznamka: druhaPoznamkaIdx,
    kontaktOsoba: header.findIndex((h) => h.includes('kontaktní osoba') || h.includes('kontaktni osoba')),
    kontaktDetail: header.findIndex((h) => h.includes('kontakt na osobu')),
    typZakazky: header.findIndex((h) => h.includes('typ zakázky') || h.includes('typ zakazky')),
    potvrzena: header.findIndex(
      (h) =>
        h.includes('potv. kampaň') ||
        h.includes('potv. kampan') ||
        h.includes('potv kampa') ||
        h.includes('potvrzená kampaň') ||
        h.includes('potvrzena kampan') ||
        h.includes('potvrzen') ||
        h.startsWith('potv.')
    ),
    nabidka: header.findIndex(
      (h) =>
        h === 'nabídka' ||
        h === 'nabidka' ||
        h.startsWith('nab -') ||
        h.includes('nabídk') ||
        h.includes('nabidk')
    ),
    objednavka: header.findIndex(
      (h) => h.includes('objednávk') || h.includes('objednavk') || h.startsWith('obj -')
    ),
    terminOd: header.findIndex(
      (h) =>
        h.includes('termín kampaně od') ||
        h.includes('termin kampane od') ||
        h.includes('termín od') ||
        h.startsWith('od -')
    ),
    terminDo: header.findIndex(
      (h) =>
        h.includes('termín kampaně do') ||
        h.includes('termin kampane do') ||
        h.includes('termín do') ||
        h.startsWith('do -')
    ),
    planPrace: header.findIndex(
      (h) => h.includes('plán práce') || h.includes('plan prace') || h.startsWith('pp -')
    ),
    slozkaFtd: header.findIndex((h) => h.includes('složka ftd') || h.includes('slozka ftd')),
    grafikaKlient: header.findIndex(
      (h) => h.includes('gg klient') || h.includes('grafika od klienta') || h.includes('grafika klient')
    ),
    grafikaTisk: header.findIndex(
      (h) =>
        h.includes('gg v tisku') ||
        h.includes('gg do tisku') ||
        h.includes('grafika do tisku') ||
        h.includes('grafika v tisku')
    ),
    vytisteno: header.findIndex(
      (h) => h.includes('gg vytištěno') || h.includes('gg vytisteno') || h.includes('vytištěno') || h.includes('vytisteno')
    ),
    instalace: header.findIndex((h) => h.includes('instalace') || h.startsWith('inst -')),
    nahranaFtd: header.findIndex(
      (h) => h.includes('ftd disk') || h.includes('nahraná ftd') || h.includes('nahrana ftd')
    ),
    fakturace: header.findIndex((h) => h === 'fakturace' || (h.includes('fakturace') && !h.includes('klient'))),
    odeslFtd: header.findIndex(
      (h) => h.includes('ftd klient') || h.includes('odesl. ftd') || h.includes('odesl ftd')
    ),
    odeslFakt: header.findIndex(
      (h) => h.includes('fakt klient') || h.includes('odesl fakt') || h.includes('odesl. fakt')
    ),
  };

  const tasks: ParsedGoogleSalesRow[] = [];
  const hasExplicitCompletedCol = colIdx.hotovaZakazka !== -1;

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const rawRow = rows[i];
    const cells = rawRow.cells;

    const rawKlient = ((colIdx.klient !== -1 ? cells[colIdx.klient] : '') || '').replace(/\s+/g, ' ').trim();
    if (isPlaceholderSalesClientName(rawKlient)) {
      continue;
    }

    const clientName = rawKlient;
    const rawPeriod = ((colIdx.obdobi !== -1 ? cells[colIdx.obdobi] : '') || '').trim();
    const rawObchodnik = ((colIdx.obchodnik !== -1 ? cells[colIdx.obchodnik] : '') || '').trim();
    const rawNextActionTerm = (
      (colIdx.dalsiAkcniKrokTermin !== -1 ? cells[colIdx.dalsiAkcniKrokTermin] : '') || ''
    ).trim();
    const rawPoznamka = ((colIdx.poznamka !== -1 ? cells[colIdx.poznamka] : '') || '').replace(/\s+/g, ' ').trim();
    const rawDruhaPoznamka = ((colIdx.druhaPoznamka !== -1 ? cells[colIdx.druhaPoznamka] : '') || '')
      .replace(/\s+/g, ' ')
      .trim();
    const rawContactPerson = ((colIdx.kontaktOsoba !== -1 ? cells[colIdx.kontaktOsoba] : '') || '')
      .replace(/\s+/g, ' ')
      .trim();
    const rawContactDetail = ((colIdx.kontaktDetail !== -1 ? cells[colIdx.kontaktDetail] : '') || '')
      .replace(/\s+/g, ' ')
      .trim();
    const rawTypZakazky = ((colIdx.typZakazky !== -1 ? cells[colIdx.typZakazky] : '') || '').trim();
    const rawPotvrzena = ((colIdx.potvrzena !== -1 ? cells[colIdx.potvrzena] : '') || '').trim();
    const rawHotova = ((colIdx.hotovaZakazka !== -1 ? cells[colIdx.hotovaZakazka] : '') || '').trim();
    const rawNabidka = ((colIdx.nabidka !== -1 ? cells[colIdx.nabidka] : '') || '').trim();
    const rawObjednavka = ((colIdx.objednavka !== -1 ? cells[colIdx.objednavka] : '') || '').trim();
    const rawTerminOd = ((colIdx.terminOd !== -1 ? cells[colIdx.terminOd] : '') || '').trim();
    const rawTerminDo = ((colIdx.terminDo !== -1 ? cells[colIdx.terminDo] : '') || '').trim();

    const parsedNextActionDate = rawNextActionTerm
      ? parseCzechDateShortOrFull(rawNextActionTerm, defaultYear)
      : null;
    const nonDateActionTerm = rawNextActionTerm && !parsedNextActionDate ? rawNextActionTerm : '';
    const actionNoteParts = [nonDateActionTerm, rawPoznamka].filter(Boolean);
    const actionNote = actionNoteParts.length ? actionNoteParts.join(' · ') : null;

    const isCampaignConfirmed = parseBooleanCell(rawPotvrzena);
    const isCompletedOrder = parseBooleanCell(rawHotova);
    const hasOffer = parseBooleanCell(rawNabidka);
    const orderCode = rawObjednavka || null;
    const { dateFrom, dateTo } = parseCampaignDates(rawTerminOd, rawTerminDo, defaultYear);
    const { projectType, label: carrierTypeLabel } = resolveSalesProjectType(rawTypZakazky);

    // Preserve free-text notes accidentally entered in date columns (e.g. price notes)
    const strayDateNotes: string[] = [];
    if (rawTerminOd && !dateFrom && !/^\?+$/.test(rawTerminOd)) {
      strayDateNotes.push(rawTerminOd);
    }
    if (rawTerminDo && !dateTo && !/^\?+$/.test(rawTerminDo)) {
      strayDateNotes.push(rawTerminDo);
    }
    const internalSheetNoteParts = [rawDruhaPoznamka, ...strayDateNotes].filter(Boolean);
    const internalSheetNote = internalSheetNoteParts.length ? internalSheetNoteParts.join(' · ') : null;

    const checklist = {
      hotovaZakazka: isCompletedOrder,
      nabidka: hasOffer,
      planPrace: colIdx.planPrace !== -1 ? parseBooleanCell(cells[colIdx.planPrace]) : false,
      slozkaFtd: colIdx.slozkaFtd !== -1 ? parseBooleanCell(cells[colIdx.slozkaFtd]) : false,
      grafikaOdKlienta: colIdx.grafikaKlient !== -1 ? parseBooleanCell(cells[colIdx.grafikaKlient]) : false,
      grafikaDoTisku: colIdx.grafikaTisk !== -1 ? parseBooleanCell(cells[colIdx.grafikaTisk]) : false,
      vytisteno: colIdx.vytisteno !== -1 ? parseBooleanCell(cells[colIdx.vytisteno]) : false,
      instalace: colIdx.instalace !== -1 ? parseBooleanCell(cells[colIdx.instalace]) : false,
      nahranaFtd: colIdx.nahranaFtd !== -1 ? parseBooleanCell(cells[colIdx.nahranaFtd]) : false,
      fakturace: colIdx.fakturace !== -1 ? parseBooleanCell(cells[colIdx.fakturace]) : false,
      odeslFtd: colIdx.odeslFtd !== -1 ? parseBooleanCell(cells[colIdx.odeslFtd]) : false,
      odeslFakt: colIdx.odeslFakt !== -1 ? parseBooleanCell(cells[colIdx.odeslFakt]) : false,
    };

    const spInfo = resolveCanonicalSalesperson(rawObchodnik);
    const cleanSpCode = spInfo.code;
    const salespersonName = spInfo.name;

    const isOrderReceived =
      orderCode?.toUpperCase() === 'PŘIJATÁ' || orderCode?.toUpperCase() === 'PRIJATA';
    const isCancelledByNote =
      !isCompletedOrder &&
      !isCampaignConfirmed &&
      Boolean(actionNote && /^zrušeno|^zruseno/i.test(actionNote.trim()));

    // Status progression logic
    let computedStatus: CrmOrderStatus = 'DRAFT';
    if (isCancelledByNote) {
      computedStatus = 'CANCELLED';
    } else if (isCompletedOrder || checklist.odeslFakt) {
      computedStatus = 'COMPLETED';
    } else if (hasExplicitCompletedCol) {
      // Modern sheet has explicit HOTOVÁ ZAKÁZKA + FAKT KLIENT columns:
      // do not prematurely mark COMPLETED while invoicing is still pending
      if (checklist.fakturace && checklist.odeslFtd) {
        computedStatus = 'COMPLETED';
      } else if (checklist.instalace || checklist.nahranaFtd || checklist.odeslFtd || checklist.fakturace) {
        computedStatus = 'IN_REALIZATION';
      } else if (checklist.vytisteno || checklist.grafikaDoTisku) {
        computedStatus = 'READY_FOR_PRODUCTION';
      } else if (isCampaignConfirmed || isOrderReceived || checklist.planPrace || checklist.grafikaOdKlienta) {
        computedStatus = 'CONFIRMED';
      } else {
        computedStatus = 'DRAFT';
      }
    } else {
      // Legacy CSV format without HOTOVÁ ZAKÁZKA column
      if (checklist.fakturace || checklist.odeslFtd || checklist.nahranaFtd) {
        computedStatus = 'COMPLETED';
      } else if (checklist.instalace) {
        computedStatus = 'IN_REALIZATION';
      } else if (checklist.vytisteno || checklist.grafikaDoTisku) {
        computedStatus = 'READY_FOR_PRODUCTION';
      } else if (isCampaignConfirmed || isOrderReceived) {
        computedStatus = 'CONFIRMED';
      } else {
        computedStatus = 'DRAFT';
      }
    }

    const cleanClientSnippet = clientName.toLowerCase().replace(/[^a-z0-9]/gi, '_').slice(0, 30);
    const cleanCarrierSnippet = (rawTypZakazky || 'cp').toLowerCase().replace(/[^a-z0-9]/gi, '');
    const cleanPeriodSnippet = (rawPeriod || 'kampan').toLowerCase().replace(/[^a-z0-9]/gi, '');
    const keyPrefix = sheetSource === 'LEADS' ? 'gsheet_lead' : 'gsheet_sales';
    const sheetKey = `${keyPrefix}_${cleanPeriodSnippet}_${cleanClientSnippet}_${cleanCarrierSnippet}_r${rawRow.rowNumber}`;

    tasks.push({
      sheetRowIndex: rawRow.rowNumber,
      sheetSource,
      period: rawPeriod,
      salespersonCode: cleanSpCode,
      salespersonName,
      clientName,
      contactPerson: rawContactPerson || null,
      contactDetail: rawContactDetail || null,
      nextActionRaw: rawNextActionTerm || null,
      nextActionDate: parsedNextActionDate,
      actionNote,
      internalSheetNote,
      carrierTypeRaw: rawTypZakazky,
      carrierTypeLabel,
      projectType,
      isCampaignConfirmed,
      isCompletedOrder,
      hasOffer,
      orderCode,
      dateFrom,
      dateTo,
      checklist,
      computedStatus,
      sheetKey,
    });
  }

  return tasks;
}

export function parseGoogleSalesCrmRows(
  rows: Array<{ rowNumber: number; cells: string[]; links?: Array<string | null> }>
): ParsedGoogleSalesCrmRow[] {
  if (!rows.length) return [];

  const headerIdx = rows.findIndex(
    (r) =>
      r.cells.some((c) => /^firma$|^klient$|název firmy/i.test(c.trim())) &&
      r.cells.some((c) => /obchodn|odvětv|odvetv|email|e-mail/i.test(c.trim()))
  );
  if (headerIdx === -1) return [];

  const header = rows[headerIdx].cells.map((c) => c.replace(/\s+/g, ' ').toLowerCase().trim());

  const colIdx = {
    obchodnik: header.findIndex((h) => h.includes('obchodn')),
    firma: header.findIndex((h) => h === 'firma' || h === 'klient' || h.includes('firma')),
    odvetvi: header.findIndex((h) => h.includes('odvětv') || h.includes('odvetv') || h.includes('obor')),
    kontaktOsoba: header.findIndex((h) => h.includes('kontaktní osoba') || h.includes('kontaktni osoba') || h === 'kontakt'),
    telefon: header.findIndex((h) => h.includes('tel') || h.includes('mobil')),
    email: header.findIndex((h) => h.includes('email') || h.includes('e-mail')),
    terminyAkci: header.findIndex((h) => h.includes('termíny akcí') || h.includes('terminy akci')),
    terminOsloveni: header.findIndex((h) => h.includes('termín oslovení') || h.includes('termin osloveni')),
    infoOKlientovi: header.findIndex((h) => h.includes('informace o klientovi') || h.includes('informace')),
    posledniBudget: header.findIndex((h) => h.includes('buget') || h.includes('budget') || h.includes('ceny')),
    objednavkaOdkaz: header.findIndex((h) => h.includes('objednávka') || h.includes('objednavka') || h.includes('odkaz')),
    stav: header.findIndex((h) => h === 'stav' || h.startsWith('stav ')),
    udelano: header.findIndex((h) => h.includes('uděláno') || h.includes('udelano')),
    zjisteno: header.findIndex((h) => h.includes('zjištěno') || h.includes('zjisteno')),
    dalsiKrok: header.findIndex((h) => h.includes('další krok') || h.includes('dalsi krok')),
  };

  // Detect optional unlabelled note column between Objednávka/odkaz and Stav (column L in SeePoint's CRM tab)
  const extraNoteColIdx =
    colIdx.objednavkaOdkaz !== -1 &&
    colIdx.stav > colIdx.objednavkaOdkaz + 1 &&
    header[colIdx.objednavkaOdkaz + 1] === ''
      ? colIdx.objednavkaOdkaz + 1
      : -1;

  const result: ParsedGoogleSalesCrmRow[] = [];

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const rawRow = rows[i];
    const cells = rawRow.cells;

    const rawFirma = ((colIdx.firma !== -1 ? cells[colIdx.firma] : '') || '').replace(/\s+/g, ' ').trim();
    if (isPlaceholderSalesClientName(rawFirma)) {
      continue;
    }

    const rawObchodnik = ((colIdx.obchodnik !== -1 ? cells[colIdx.obchodnik] : '') || '').trim();
    const spInfo = resolveCanonicalSalesperson(rawObchodnik);

    const industry = ((colIdx.odvetvi !== -1 ? cells[colIdx.odvetvi] : '') || '').trim() || null;
    const contactPerson = ((colIdx.kontaktOsoba !== -1 ? cells[colIdx.kontaktOsoba] : '') || '').trim() || null;
    const rawPhone = ((colIdx.telefon !== -1 ? cells[colIdx.telefon] : '') || '').trim() || null;
    const rawEmail = ((colIdx.email !== -1 ? cells[colIdx.email] : '') || '').trim().toLowerCase() || null;
    const emailMatch = rawEmail?.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    const email = emailMatch ? emailMatch[0].toLowerCase() : null;

    const eventTiming = ((colIdx.terminyAkci !== -1 ? cells[colIdx.terminyAkci] : '') || '').trim() || null;
    const outreachTiming = ((colIdx.terminOsloveni !== -1 ? cells[colIdx.terminOsloveni] : '') || '').trim() || null;
    const baseInfo = ((colIdx.infoOKlientovi !== -1 ? cells[colIdx.infoOKlientovi] : '') || '').trim();
    const extraInfo = extraNoteColIdx !== -1 ? (cells[extraNoteColIdx] || '').trim() : '';
    const clientInfo = [baseInfo, extraInfo].filter(Boolean).join(' · ') || null;

    const lastBudgetRaw = ((colIdx.posledniBudget !== -1 ? cells[colIdx.posledniBudget] : '') || '').trim() || null;
    let lastBudgetCzk: number | null = null;
    if (lastBudgetRaw) {
      const digitsOnly = lastBudgetRaw.replace(/\s+/g, '').replace(/kč|czk/gi, '').replace(',', '.');
      const parsedNum = Number.parseFloat(digitsOnly);
      if (Number.isFinite(parsedNum) && parsedNum >= 0 && /^[\d.]+$/.test(digitsOnly)) {
        lastBudgetCzk = Math.round(parsedNum);
      }
    }

    const rawOrderOrLink = ((colIdx.objednavkaOdkaz !== -1 ? cells[colIdx.objednavkaOdkaz] : '') || '').trim();
    const orderHyperlink =
      colIdx.objednavkaOdkaz !== -1 && rawRow.links ? rawRow.links[colIdx.objednavkaOdkaz] : null;
    const orderOrLink =
      rawOrderOrLink && orderHyperlink && rawOrderOrLink !== orderHyperlink
        ? `${rawOrderOrLink} (${orderHyperlink})`
        : orderHyperlink || rawOrderOrLink || null;

    const statusRaw = ((colIdx.stav !== -1 ? cells[colIdx.stav] : '') || '').trim() || null;
    const doneNote = ((colIdx.udelano !== -1 ? cells[colIdx.udelano] : '') || '').trim() || null;
    const findingsNote = ((colIdx.zjisteno !== -1 ? cells[colIdx.zjisteno] : '') || '').trim() || null;
    const nextStep = ((colIdx.dalsiKrok !== -1 ? cells[colIdx.dalsiKrok] : '') || '').trim() || null;

    result.push({
      sheetRowIndex: rawRow.rowNumber,
      salespersonCode: spInfo.code,
      salespersonName: spInfo.name,
      companyName: rawFirma,
      industry,
      pricingSegment: resolveCrmIndustryPricingSegment(industry),
      clientStatus: resolveCrmRowClientStatus(statusRaw),
      contactPerson,
      phone: rawPhone,
      email,
      eventTiming,
      outreachTiming,
      clientInfo,
      lastBudgetCzk,
      lastBudgetRaw,
      orderOrLink,
      statusRaw,
      doneNote,
      findingsNote,
      nextStep,
    });
  }

  return result;
}

export function parseGoogleSalesSheetCsv(csvContent: string, defaultYear = 2026): ParsedGoogleSalesRow[] {
  const rows = parseCsvRows(csvContent);
  return parseGoogleSalesSheetRows(
    rows.map((cells, idx) => ({ rowNumber: idx + 1, cells })),
    defaultYear,
    { sheetSource: 'ORDERS' }
  );
}

function extractWorksheetRows(
  ws: ExcelJS.Worksheet,
  minCols = 26
): Array<{ rowNumber: number; cells: string[]; links: Array<string | null> }> {
  const maxCol = Math.max(ws.columnCount || 0, minCols);
  const rawRows: Array<{ rowNumber: number; cells: string[]; links: Array<string | null> }> = [];

  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const cells: string[] = [];
    const links: Array<string | null> = [];
    for (let c = 1; c <= maxCol; c++) {
      const val = row.getCell(c).value;
      cells.push(unwrapExcelValueToString(val));
      links.push(extractExcelCellHyperlink(val));
    }
    rawRows.push({ rowNumber, cells, links });
  });

  return rawRows;
}

export type ParsedGoogleSalesWorkbook = {
  sheetNames: string[];
  orders: ParsedGoogleSalesRow[];
  leads: ParsedGoogleSalesRow[];
  crmClients: ParsedGoogleSalesCrmRow[];
};

export async function parseGoogleSalesWorkbookXlsx(
  buffer: ArrayBuffer | Uint8Array | Buffer,
  defaultYear = 2026
): Promise<ParsedGoogleSalesWorkbook> {
  const wb = new ExcelJS.Workbook();
  const nodeBuf = Buffer.isBuffer(buffer)
    ? buffer
    : buffer instanceof Uint8Array
    ? Buffer.from(buffer)
    : Buffer.from(new Uint8Array(buffer));

  await wb.xlsx.load(nodeBuf as unknown as ArrayBuffer);

  const sheetNames = wb.worksheets.map((s) => s.name);

  // 1. ZAKÁZKY (main orders sheet, excluding LEADY)
  const ordersWs =
    wb.worksheets.find(
      (s) => /zakázk|zakazk|obchod/i.test(s.name) && !/lead|potenci/i.test(s.name)
    ) || wb.worksheets[0];

  const orders = ordersWs
    ? parseGoogleSalesSheetRows(extractWorksheetRows(ordersWs, 26), defaultYear, { sheetSource: 'ORDERS' })
    : [];

  // 2. LEADY - Potenciální zakázky
  const leadsWs = wb.worksheets.find((s) => /lead|potenci/i.test(s.name) && s !== ordersWs);
  let leads: ParsedGoogleSalesRow[] = [];
  if (leadsWs) {
    try {
      leads = parseGoogleSalesSheetRows(extractWorksheetRows(leadsWs, 26), defaultYear, {
        sheetSource: 'LEADS',
      });
    } catch {
      leads = [];
    }
  }

  // 3. CRM (accounts & industry pricing intelligence)
  const crmWs = wb.worksheets.find((s) => /\bcrm\b/i.test(s.name) && s !== ordersWs && s !== leadsWs);
  const crmClients = crmWs ? parseGoogleSalesCrmRows(extractWorksheetRows(crmWs, 20)) : [];

  return {
    sheetNames,
    orders,
    leads,
    crmClients,
  };
}

export async function parseGoogleSalesSheetXlsx(
  buffer: ArrayBuffer | Uint8Array | Buffer,
  defaultYear = 2026
): Promise<ParsedGoogleSalesRow[]> {
  const parsed = await parseGoogleSalesWorkbookXlsx(buffer, defaultYear);
  return [...parsed.orders, ...parsed.leads];
}

export type SyncGoogleSalesResult = {
  success: boolean;
  totalParsed: number;
  ordersParsedCount?: number;
  leadsParsedCount?: number;
  crmClientsParsedCount?: number;
  sheetNames?: string[];
  createdOrdersCount: number;
  updatedOrdersCount: number;
  skippedOrdersCount: number;
  removedStaleOrdersCount?: number;
  createdClientsCount: number;
  updatedCrmClientsCount?: number;
  syncedTasksCount?: number;
  lastSyncAt: string;
  orders: Array<{
    id: string;
    orderNumber: string;
    clientName: string;
    salesperson: string;
    carrierTypeLabel: string;
    status: CrmOrderStatus;
    isConfirmed: boolean;
    isLead?: boolean;
    dateFrom: string | null;
    dateTo: string | null;
  }>;
};

export type SyncGoogleSalesOptions = {
  organizationId: string;
  sheetUrl?: string;
  csvContent?: string;
  defaultYear?: number;
};

export async function syncGoogleSalesToCrm(
  options: SyncGoogleSalesOptions,
  dependencies?: {
    tx?: Prisma.TransactionClient;
    fetchCsvFn?: (url: string) => Promise<string>;
    fetchXlsxFn?: (url: string) => Promise<ArrayBuffer>;
  }
): Promise<SyncGoogleSalesResult> {
  const { organizationId, sheetUrl = DEFAULT_GOOGLE_SALES_SHEET_CSV_URL, csvContent, defaultYear = 2026 } = options;
  const client = dependencies?.tx || prisma;

  const isDefaultSheet =
    !options.sheetUrl ||
    options.sheetUrl === DEFAULT_GOOGLE_SALES_SHEET_CSV_URL ||
    options.sheetUrl === DEFAULT_GOOGLE_SALES_SHEET_URL;

  if (isDefaultSheet && 'organization' in client && client.organization) {
    const org = await client.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, slug: true },
    });
    if (!org || !isSeePointOrganization(org)) {
      throw new Error(
        'Tato centrální Google Tabulka zakázek obchodníků je určena výhradně pro agenturu SeePOINT s.r.o.'
      );
    }
  }

  let ordersRows: ParsedGoogleSalesRow[] | null = null;
  let leadsRows: ParsedGoogleSalesRow[] = [];
  let crmRows: ParsedGoogleSalesCrmRow[] = [];
  let sheetNames: string[] = [];
  let isFullWorkbookSync = false;

  if (csvContent || dependencies?.fetchCsvFn) {
    let content = csvContent;
    if (!content && dependencies?.fetchCsvFn) {
      content = await dependencies.fetchCsvFn(sheetUrl);
    }
    ordersRows = content ? parseGoogleSalesSheetCsv(content, defaultYear) : [];
    sheetNames = ['CSV'];
  } else {
    const xlsxUrl = toGoogleSalesSheetsXlsxUrl(sheetUrl);
    if (dependencies?.fetchXlsxFn || xlsxUrl) {
      try {
        const fetchXlsx =
          dependencies?.fetchXlsxFn ||
          (async (url: string) => {
            const bustUrl = `${url}${url.includes('?') ? '&' : '?'}_cb=${Date.now()}`;
            const res = await fetch(bustUrl, {
              cache: 'no-store',
              headers: {
                'User-Agent': 'SeePoint-OS-Sales-Sync/1.0',
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                Pragma: 'no-cache',
              },
            });
            if (!res.ok) throw new Error(`XLSX fetch failed: ${res.status}`);
            return await res.arrayBuffer();
          });
        const buffer = await fetchXlsx(xlsxUrl || sheetUrl);
        const workbookData = await parseGoogleSalesWorkbookXlsx(buffer, defaultYear);
        ordersRows = workbookData.orders;
        leadsRows = workbookData.leads;
        crmRows = workbookData.crmClients;
        sheetNames = workbookData.sheetNames;
        isFullWorkbookSync = true;
      } catch (xlsxErr) {
        console.warn('[google-sales-sync] XLSX parse fallback to CSV:', xlsxErr);
      }
    }

    if (!ordersRows) {
      const bustCsvUrl = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}_cb=${Date.now()}`;
      const res = await fetch(bustCsvUrl, {
        cache: 'no-store',
        headers: {
          'User-Agent': 'SeePoint-OS-Sales-Sync/1.0',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });
      if (!res.ok) {
        throw new Error(`Stažení Google tabulky obchodníků selhalo (kód ${res.status}).`);
      }
      const content = await res.text();
      ordersRows = parseGoogleSalesSheetCsv(content, defaultYear);
      sheetNames = ['ZAKÁZKY (CSV)'];
    }
  }

  const allOrderAndLeadTasks: ParsedGoogleSalesRow[] = [...(ordersRows || []), ...leadsRows];

  if (!allOrderAndLeadTasks.length && !crmRows.length) {
    return {
      success: true,
      totalParsed: 0,
      ordersParsedCount: 0,
      leadsParsedCount: 0,
      crmClientsParsedCount: 0,
      sheetNames,
      createdOrdersCount: 0,
      updatedOrdersCount: 0,
      skippedOrdersCount: 0,
      removedStaleOrdersCount: 0,
      createdClientsCount: 0,
      updatedCrmClientsCount: 0,
      syncedTasksCount: 0,
      lastSyncAt: new Date().toISOString(),
      orders: [],
    };
  }

  // Load active users in organization for salesperson assignment
  const users = await client.user.findMany({
    where: {
      organizationMemberships: { some: { organizationId, isActive: true } },
    },
    select: { id: true, name: true, email: true },
  });

  const resolveUserId = (spCode: string, spName: string): string | null => {
    const known = KNOWN_SALESPEOPLE[spCode.toLowerCase()];
    const targetEmail = known?.email?.toLowerCase();
    const targetName = (known?.name || spName).toLowerCase();

    if (targetEmail) {
      const byEmail = users.find((u) => u.email.toLowerCase() === targetEmail);
      if (byEmail) return byEmail.id;
    }

    const byName = users.find((u) => {
      const uNorm = u.name.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase();
      const tNorm = targetName.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase();
      return uNorm === tNorm || uNorm.includes(tNorm) || tNorm.includes(uNorm);
    });
    if (byName) return byName.id;

    return null;
  };

  const canSyncCrmTasks =
    'crmTask' in client &&
    Boolean(client.crmTask) &&
    typeof (client.crmTask as { findFirst?: unknown }).findFirst === 'function';
  const canBatchPreload =
    typeof (client.client as { findMany?: unknown }).findMany === 'function' &&
    typeof (client.clientContact as { findMany?: unknown }).findMany === 'function' &&
    typeof (client.crmOrder as { findMany?: unknown }).findMany === 'function';

  type CachedClientRow = Awaited<ReturnType<typeof client.client.findFirst>>;
  type CachedContactRow = Awaited<ReturnType<typeof client.clientContact.findFirst>>;
  type CachedOrderRow = Awaited<ReturnType<typeof client.crmOrder.findFirst>>;
  type CachedTaskRow = Awaited<ReturnType<typeof client.crmTask.findFirst>>;

  const clientsByNorm = new Map<string, NonNullable<CachedClientRow>>();
  const contactsByClientId = new Map<string, Array<NonNullable<CachedContactRow>>>();
  const ordersByCode = new Map<string, NonNullable<CachedOrderRow>>();
  const ordersByClientId = new Map<string, Array<NonNullable<CachedOrderRow>>>();
  const gsheetTasksByMarker = new Map<string, NonNullable<CachedTaskRow>>();

  if (canBatchPreload) {
    const [allClients, allContacts, allOrders, allGsheetTasks] = await Promise.all([
      client.client.findMany({ where: { organizationId } }),
      client.clientContact.findMany({ where: { organizationId } }),
      client.crmOrder.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' } }),
      canSyncCrmTasks && typeof (client.crmTask as { findMany?: unknown }).findMany === 'function'
        ? client.crmTask.findMany({
            where: { organizationId, description: { contains: '[GSHEET:' } },
          })
        : Promise.resolve([]),
    ]);

    for (const c of allClients) {
      clientsByNorm.set(c.normalizedName, c);
    }
    for (const ct of allContacts) {
      const list = contactsByClientId.get(ct.clientId) || [];
      list.push(ct);
      contactsByClientId.set(ct.clientId, list);
    }
    for (const o of allOrders) {
      if (o.clientOrderCode && !ordersByCode.has(o.clientOrderCode)) {
        ordersByCode.set(o.clientOrderCode, o);
      }
      const list = ordersByClientId.get(o.clientId) || [];
      list.push(o);
      ordersByClientId.set(o.clientId, list);
    }
    for (const t of allGsheetTasks) {
      const match = t.description?.match(/\[GSHEET:([^\]]+)\]/);
      if (match?.[1] && !gsheetTasksByMarker.has(match[1])) {
        gsheetTasksByMarker.set(match[1], t);
      }
    }
  }

  const findClientSmart = async (rawName: string, rawEmail?: string | null) => {
    const norm = normalizeClientName(rawName);
    if (canBatchPreload) {
      return findSmartMatchingClient(rawName, clientsByNorm.values(), rawEmail);
    }
    return await client.client.findFirst({ where: { organizationId, normalizedName: norm } });
  };

  const findContactForClient = async (
    clientId: string,
    email: string | null,
    firstName: string,
    lastName: string
  ) => {
    if (canBatchPreload) {
      const list = contactsByClientId.get(clientId) || [];
      const fNorm = stripDiacriticsLower(firstName);
      const lNorm = stripDiacriticsLower(lastName);
      return (
        list.find(
          (ct) =>
            (email && ct.email?.toLowerCase() === email.toLowerCase()) ||
            (stripDiacriticsLower(ct.firstName) === fNorm && stripDiacriticsLower(ct.lastName) === lNorm)
        ) || null
      );
    }
    return await client.clientContact.findFirst({
      where: {
        organizationId,
        clientId,
        OR: [...(email ? [{ email }] : []), { firstName, lastName }],
      },
    });
  };

  const upsertFollowUpCrmTask = async (params: {
    markerKey: string;
    clientId: string;
    contactId: string | null;
    crmOrderId: string | null;
    assignedUserId: string | null;
    title: string;
    description: string;
    dueDate: Date | null;
    taskType: CrmTaskType;
    shouldClose: boolean;
  }): Promise<boolean> => {
    if (!canSyncCrmTasks || !params.assignedUserId) return false;
    const marker = `[GSHEET:${params.markerKey}]`;
    const existingTask = canBatchPreload
      ? gsheetTasksByMarker.get(params.markerKey) || null
      : await client.crmTask.findFirst({
          where: {
            organizationId,
            clientId: params.clientId,
            description: { contains: marker },
          },
        });

    if (params.shouldClose) {
      if (existingTask && (existingTask.status === 'TODO' || existingTask.status === 'IN_PROGRESS')) {
        const closed = await client.crmTask.update({
          where: { id: existingTask.id },
          data: {
            status: 'DONE',
            completedAt: new Date(),
          },
        });
        if (canBatchPreload) gsheetTasksByMarker.set(params.markerKey, closed);
        return true;
      }
      return false;
    }

    if (!params.dueDate) return false;

    const fullDescription = `${marker}\n${params.description}`.trim();
    if (existingTask) {
      if (
        existingTask.status === 'DONE' &&
        existingTask.dueDate.toISOString().slice(0, 10) === params.dueDate.toISOString().slice(0, 10)
      ) {
        return false;
      }
      const sameTitle = existingTask.title === params.title;
      const sameDue = existingTask.dueDate.toISOString().slice(0, 10) === params.dueDate.toISOString().slice(0, 10);
      const sameDesc = existingTask.description === fullDescription;
      const sameUser = existingTask.assignedUserId === params.assignedUserId;
      if (sameTitle && sameDue && sameDesc && sameUser && existingTask.status !== 'DONE') {
        return false;
      }
      const updatedTask = await client.crmTask.update({
        where: { id: existingTask.id },
        data: {
          title: params.title,
          description: fullDescription,
          dueDate: params.dueDate,
          assignedUserId: params.assignedUserId,
          contactId: params.contactId || existingTask.contactId,
          crmOrderId: params.crmOrderId || existingTask.crmOrderId,
          status: existingTask.status === 'DONE' ? 'TODO' : existingTask.status,
          completedAt: existingTask.status === 'DONE' ? null : existingTask.completedAt,
        },
      });
      if (canBatchPreload) gsheetTasksByMarker.set(params.markerKey, updatedTask);
      return true;
    }

    const createdTask = await client.crmTask.create({
      data: {
        organizationId,
        clientId: params.clientId,
        contactId: params.contactId,
        crmOrderId: params.crmOrderId,
        assignedUserId: params.assignedUserId,
        createdUserId: params.assignedUserId,
        title: params.title,
        description: fullDescription,
        type: params.taskType,
        priority: 'NORMAL',
        status: 'TODO',
        dueDate: params.dueDate,
      },
    });
    if (canBatchPreload) gsheetTasksByMarker.set(params.markerKey, createdTask);
    return true;
  };

  let createdOrdersCount = 0;
  let updatedOrdersCount = 0;
  let skippedOrdersCount = 0;
  let removedStaleOrdersCount = 0;
  let createdClientsCount = 0;
  let updatedCrmClientsCount = 0;
  let syncedTasksCount = 0;
  const syncedOrders: SyncGoogleSalesResult['orders'] = [];
  const matchedOrderIds = new Set<string>();

  // 1. Sync CRM sheet companies first (grouped by resolved canonical client so multi-row or legal-name variants produce one CRM block)
  const crmBySalesperson: Record<string, number> = {};
  const canUpdateClients = typeof (client.client as { update?: unknown }).update === 'function';
  const crmGroups = new Map<string, ParsedGoogleSalesCrmRow[]>();

  for (const crmRow of crmRows) {
    crmBySalesperson[crmRow.salespersonCode] = (crmBySalesperson[crmRow.salespersonCode] || 0) + 1;
    const matchedExisting = canBatchPreload
      ? findSmartMatchingClient(crmRow.companyName, clientsByNorm.values(), crmRow.email)
      : null;
    const groupKey = matchedExisting
      ? `id:${matchedExisting.id}`
      : `brand:${simplifySalesCompanyBrand(crmRow.companyName).compact || normalizeClientName(crmRow.companyName)}`;
    const group = crmGroups.get(groupKey) || [];
    group.push(crmRow);
    crmGroups.set(groupKey, group);
  }

  for (const [, groupRows] of crmGroups.entries()) {
    const primaryCrmRow = groupRows[0];
    const normClient = normalizeClientName(primaryCrmRow.companyName);
    const assignedUserId = resolveUserId(primaryCrmRow.salespersonCode, primaryCrmRow.salespersonName);

    let clientRow = await findClientSmart(primaryCrmRow.companyName, primaryCrmRow.email);

    const primaryContactDetails = parseContactDetails(
      primaryCrmRow.contactPerson,
      [primaryCrmRow.email, primaryCrmRow.phone].filter(Boolean).join(' ')
    );
    const effectiveEmail = primaryCrmRow.email || primaryContactDetails.email || null;
    const effectivePhone = primaryCrmRow.phone || primaryContactDetails.phone || null;
    const hasRealContactName =
      Boolean(primaryCrmRow.contactPerson?.trim()) ||
      (primaryContactDetails.firstName !== 'Obchodní' && primaryContactDetails.lastName !== 'Kontakt');

    // Combine intelligence lines if multiple rows share the same company
    const combinedNoteBody = groupRows
      .map((r) =>
        buildCrmSheetIntelligenceBlock(r)
          .replace(CRM_SHEET_NOTE_START, '')
          .replace(CRM_SHEET_NOTE_END, '')
          .trim()
      )
      .join('\n---\n');
    const crmNoteBlock = `${CRM_SHEET_NOTE_START}\n${combinedNoteBody}\n${CRM_SHEET_NOTE_END}`;

    if (!clientRow) {
      clientRow = await client.client.create({
        data: {
          organizationId,
          name: primaryCrmRow.companyName,
          normalizedName: normClient,
          contactPerson: primaryCrmRow.contactPerson
            ? primaryCrmRow.contactPerson
            : hasRealContactName && (effectiveEmail || effectivePhone)
            ? `${primaryContactDetails.firstName} ${primaryContactDetails.lastName}`
            : null,
          email: effectiveEmail,
          phone: effectivePhone,
          assignedUserId: assignedUserId || undefined,
          source: 'IMPORT',
          status: primaryCrmRow.clientStatus,
          clientType: 'DIRECT_CLIENT',
          pricingSegment: primaryCrmRow.pricingSegment,
          note: crmNoteBlock,
        },
      });
      if (canBatchPreload) clientsByNorm.set(clientRow.normalizedName, clientRow);
      createdClientsCount++;
    } else if (canUpdateClients) {
      const currentClient = clientRow;
      const normLineEndings = (s: string | null | undefined) => (s || '').replace(/\r\n/g, '\n').trim();
      const mergedNote = mergeClientNoteWithCrmSheetBlock(currentClient.note, crmNoteBlock);
      const nextContactPerson = currentClient.contactPerson || primaryCrmRow.contactPerson || null;
      const nextEmail = currentClient.email || effectiveEmail || null;
      const nextPhone = currentClient.phone || effectivePhone || null;
      const nextAssignedUserId = currentClient.assignedUserId || assignedUserId || null;
      const bestSegment =
        groupRows.find((r) => r.pricingSegment !== 'COMMERCIAL')?.pricingSegment || primaryCrmRow.pricingSegment;
      const nextPricingSegment =
        currentClient.pricingSegment === 'COMMERCIAL' && bestSegment !== 'COMMERCIAL'
          ? bestSegment
          : currentClient.pricingSegment || bestSegment;

      const needsClientUpdate =
        normLineEndings(mergedNote) !== normLineEndings(currentClient.note) ||
        nextContactPerson !== (currentClient.contactPerson || null) ||
        nextEmail !== (currentClient.email || null) ||
        nextPhone !== (currentClient.phone || null) ||
        nextAssignedUserId !== (currentClient.assignedUserId || null) ||
        nextPricingSegment !== currentClient.pricingSegment;

      if (needsClientUpdate) {
        clientRow = await client.client.update({
          where: { id: clientRow.id },
          data: {
            contactPerson: nextContactPerson,
            email: nextEmail,
            phone: nextPhone,
            assignedUserId: nextAssignedUserId || undefined,
            pricingSegment: nextPricingSegment,
            note: mergedNote,
          },
        });
        if (canBatchPreload) clientsByNorm.set(clientRow.normalizedName, clientRow);
        updatedCrmClientsCount++;
      }
    }

    for (const crmRow of groupRows) {
      const rowContactDetails = parseContactDetails(
        crmRow.contactPerson,
        [crmRow.email, crmRow.phone].filter(Boolean).join(' ')
      );
      const rowEmail = crmRow.email || rowContactDetails.email || null;
      const rowPhone = crmRow.phone || rowContactDetails.phone || null;

      let contactRow: { id: string } | null = null;
      if (crmRow.contactPerson || rowEmail || rowPhone) {
        contactRow = await findContactForClient(
          clientRow.id,
          rowEmail,
          rowContactDetails.firstName,
          rowContactDetails.lastName
        );
        if (!contactRow) {
          const createdContact = await client.clientContact.create({
            data: {
              organizationId,
              clientId: clientRow.id,
              firstName: rowContactDetails.firstName,
              lastName: rowContactDetails.lastName,
              email: rowEmail,
              phone: rowPhone,
              isPrimary: crmRow === primaryCrmRow,
              isCommercial: true,
            },
          });
          contactRow = createdContact;
          if (canBatchPreload) {
            const list = contactsByClientId.get(clientRow.id) || [];
            list.push(createdContact);
            contactsByClientId.set(clientRow.id, list);
          }
        }
      }

      const rowUserId = resolveUserId(crmRow.salespersonCode, crmRow.salespersonName);
      if (crmRow.nextStep && rowUserId) {
        const parsedStepDate = parseCzechDateShortOrFull(crmRow.nextStep, defaultYear);
        const taskSynced = await upsertFollowUpCrmTask({
          markerKey: `crm_${normClient}_r${crmRow.sheetRowIndex}`,
          clientId: clientRow.id,
          contactId: contactRow?.id || null,
          crmOrderId: null,
          assignedUserId: rowUserId,
          title: `CRM krok (${crmRow.companyName}): ${crmRow.nextStep.slice(0, 80)}`,
          description: `Synchronizováno z listu CRM (${crmRow.salespersonName}). Další krok: ${crmRow.nextStep}`,
          dueDate: parsedStepDate || new Date(),
          taskType: 'CALL_CLIENT',
          shouldClose: false,
        });
        if (taskSynced) syncedTasksCount++;
      }
    }
  }

  // 2. Sync ZAKÁZKY (orders) and LEADY - Potenciální zakázky (leads)
  const canQueryManyOrders = typeof (client.crmOrder as { findMany?: unknown }).findMany === 'function';

  for (const task of allOrderAndLeadTasks) {
    const isLead = task.sheetSource === 'LEADS';
    const assignedUserId = resolveUserId(task.salespersonCode, task.salespersonName);
    const normClient = normalizeClientName(task.clientName);

    const fallbackNotesForContact = [task.actionNote, task.internalSheetNote].filter(Boolean).join(' ');
    const contactDetails = parseContactDetails(task.contactPerson, task.contactDetail, fallbackNotesForContact);

    let clientRow = await findClientSmart(task.clientName, contactDetails.email);

    if (!clientRow) {
      const hasRealPerson =
        Boolean(task.contactPerson?.trim()) ||
        (contactDetails.firstName !== 'Obchodní' && contactDetails.lastName !== 'Kontakt');
      clientRow = await client.client.create({
        data: {
          organizationId,
          name: task.clientName,
          normalizedName: normClient,
          contactPerson: task.contactPerson
            ? task.contactPerson
            : hasRealPerson && (contactDetails.email || contactDetails.phone)
            ? `${contactDetails.firstName} ${contactDetails.lastName}`
            : undefined,
          email: contactDetails.email || null,
          phone: contactDetails.phone || null,
          assignedUserId: assignedUserId || undefined,
          source: isLead ? 'OUTBOUND' : 'WEBSITE',
          status: isLead && !task.isCampaignConfirmed ? 'LEAD' : 'ACTIVE',
          clientType: 'DIRECT_CLIENT',
          pricingSegment: 'COMMERCIAL',
        },
      });
      if (canBatchPreload) clientsByNorm.set(clientRow.normalizedName, clientRow);
      createdClientsCount++;
    }

    let contactRow: { id: string } | null = null;
    if (task.contactPerson || contactDetails.email || contactDetails.phone) {
      contactRow = await findContactForClient(
        clientRow.id,
        contactDetails.email,
        contactDetails.firstName,
        contactDetails.lastName
      );

      if (!contactRow) {
        const createdContact = await client.clientContact.create({
          data: {
            organizationId,
            clientId: clientRow.id,
            firstName: contactDetails.firstName,
            lastName: contactDetails.lastName,
            email: contactDetails.email || null,
            phone: contactDetails.phone || null,
            isPrimary: true,
            isCommercial: true,
          },
        });
        contactRow = createdContact;
        if (canBatchPreload) {
          const list = contactsByClientId.get(clientRow.id) || [];
          list.push(createdContact);
          contactsByClientId.set(clientRow.id, list);
        }
      }
    }

    const titlePrefix = isLead ? 'Lead' : 'Kampaň';
    const orderTitle = `${titlePrefix}: ${task.clientName} – ${task.carrierTypeLabel}${
      task.period ? ` (${task.period})` : ''
    }`;
    const nextActionDateIso = task.nextActionDate ? task.nextActionDate.toISOString().slice(0, 10) : null;
    const effectiveContactDetail = task.contactDetail || contactDetails.email || contactDetails.phone || null;

    const orderNote = [
      isLead ? 'Zdroj: LEADY – Potenciální zakázky' : undefined,
      `Období: ${formatSalesPeriodLabel(task.period) || 'neuvedeno'}`,
      `Obchodník: ${task.salespersonName} (${task.salespersonCode})`,
      nextActionDateIso ? `Termín dalšího kroku: ${nextActionDateIso}` : undefined,
      task.actionNote ? `Další krok / poznámka: ${task.actionNote}` : undefined,
      task.internalSheetNote ? `Interní poznámka: ${task.internalSheetNote}` : undefined,
      task.orderCode ? `Objednávka: ${task.orderCode}` : undefined,
      task.contactPerson ? `Kontakt: ${task.contactPerson}` : undefined,
      effectiveContactDetail ? `Spojení: ${effectiveContactDetail}` : undefined,
    ]
      .filter(Boolean)
      .join(' · ');

    const metadata = {
      source: 'GOOGLE_SHEETS_SALES',
      sheetSource: task.sheetSource || 'ORDERS',
      sheetRow: task.sheetRowIndex,
      sheetClientName: task.clientName,
      period: task.period,
      salespersonCode: task.salespersonCode,
      salespersonName: task.salespersonName,
      rawCarrier: task.carrierTypeRaw,
      carrierTypeLabel: task.carrierTypeLabel,
      campaignConfirmed: task.isCampaignConfirmed,
      isCompletedOrder: Boolean(task.isCompletedOrder),
      hasOffer: Boolean(task.hasOffer),
      orderCode: task.orderCode,
      contactRaw: task.contactPerson,
      contactDetail: effectiveContactDetail,
      nextActionRaw: task.nextActionRaw || null,
      nextActionDate: nextActionDateIso,
      actionNote: task.actionNote || null,
      internalSheetNote: task.internalSheetNote || null,
      checklist: task.checklist,
      staleFromSheet: false,
      lastSyncedAt: new Date().toISOString(),
    };

    const codePrefix = isLead ? 'gsheet_lead_' : 'gsheet_sales_';

    // 3a. Exact sheetKey match
    let existingOrder = canBatchPreload
      ? ordersByCode.get(task.sheetKey) || null
      : await client.crmOrder.findFirst({
          where: {
            organizationId,
            clientOrderCode: task.sheetKey,
          },
        });
    if (existingOrder && matchedOrderIds.has(existingOrder.id)) {
      existingOrder = null;
    }

    // 3b. Fallback: exact client + title match
    if (!existingOrder) {
      const byTitle = canBatchPreload
        ? (ordersByClientId.get(clientRow.id) || []).find(
            (o) => o.title === orderTitle && !matchedOrderIds.has(o.id)
          ) || null
        : await client.crmOrder.findFirst({
            where: {
              organizationId,
              clientId: clientRow.id,
              title: orderTitle,
            },
          });
      if (byTitle && !matchedOrderIds.has(byTitle.id)) {
        existingOrder = byTitle;
      }
    }

    // 3c. Row-shift / carrier-fill resilience: match unclaimed gsheet_* order for same client & compatible carrier
    if (!existingOrder && canQueryManyOrders) {
      const candidates = canBatchPreload
        ? (ordersByClientId.get(clientRow.id) || []).filter((o) =>
            o.clientOrderCode?.startsWith(codePrefix)
          )
        : await client.crmOrder.findMany({
            where: {
              organizationId,
              clientId: clientRow.id,
              clientOrderCode: { startsWith: codePrefix },
            },
            orderBy: { createdAt: 'desc' },
          });
      const unclaimed = candidates.filter((c) => !matchedOrderIds.has(c.id));
      const matchedByCarrier = unclaimed.find((c) => {
        try {
          const m = c.internalNote ? (JSON.parse(c.internalNote) as Record<string, unknown>) : {};
          const prevCarrier = typeof m.rawCarrier === 'string' ? m.rawCarrier.trim().toUpperCase() : '';
          const nextCarrier = task.carrierTypeRaw.trim().toUpperCase();
          return prevCarrier === nextCarrier || !prevCarrier || !nextCarrier;
        } catch {
          return false;
        }
      });
      if (matchedByCarrier) {
        existingOrder = matchedByCarrier;
      }
    }

    let syncedOrderId: string;

    if (existingOrder) {
      matchedOrderIds.add(existingOrder.id);
      syncedOrderId = existingOrder.id;

      let prevMeta: Record<string, unknown> = {};
      try {
        prevMeta = existingOrder.internalNote ? JSON.parse(existingOrder.internalNote) : {};
      } catch {
        prevMeta = {};
      }

      const desiredAssignedUserId =
        task.salespersonCode !== 'OBCHOD'
          ? assignedUserId
          : assignedUserId || existingOrder.assignedUserId || null;

      const isUnchanged =
        existingOrder.clientOrderCode === task.sheetKey &&
        existingOrder.clientId === clientRow.id &&
        existingOrder.status === task.computedStatus &&
        existingOrder.projectType === task.projectType &&
        existingOrder.title === orderTitle &&
        existingOrder.note === orderNote &&
        (existingOrder.assignedUserId || null) === (desiredAssignedUserId || null) &&
        prevMeta.salespersonCode === metadata.salespersonCode &&
        prevMeta.sheetClientName === metadata.sheetClientName &&
        prevMeta.sheetSource === metadata.sheetSource &&
        prevMeta.carrierTypeLabel === metadata.carrierTypeLabel &&
        prevMeta.nextActionDate === metadata.nextActionDate &&
        prevMeta.actionNote === metadata.actionNote &&
        prevMeta.internalSheetNote === metadata.internalSheetNote &&
        prevMeta.staleFromSheet === false &&
        JSON.stringify(prevMeta.checklist) === JSON.stringify(metadata.checklist) &&
        prevMeta.campaignConfirmed === metadata.campaignConfirmed &&
        prevMeta.isCompletedOrder === metadata.isCompletedOrder &&
        prevMeta.hasOffer === metadata.hasOffer &&
        prevMeta.contactDetail === metadata.contactDetail &&
        prevMeta.orderCode === metadata.orderCode;

      if (isUnchanged) {
        skippedOrdersCount++;
        syncedOrders.push({
          id: existingOrder.id,
          orderNumber: existingOrder.orderNumber,
          clientName: task.clientName,
          salesperson: task.salespersonName,
          carrierTypeLabel: task.carrierTypeLabel,
          status: existingOrder.status,
          isConfirmed: task.isCampaignConfirmed,
          isLead,
          dateFrom: existingOrder.dateFrom?.toISOString() || null,
          dateTo: existingOrder.dateTo?.toISOString() || null,
        });
      } else {
        const updated = await client.crmOrder.update({
          where: { id: existingOrder.id },
          data: {
            clientOrderCode: task.sheetKey,
            clientId: clientRow.id,
            title: orderTitle,
            projectType: task.projectType,
            status: task.computedStatus,
            dateFrom: task.dateFrom || undefined,
            dateTo: task.dateTo || undefined,
            assignedUserId: desiredAssignedUserId,
            contactId: contactRow?.id || existingOrder.contactId || undefined,
            note: orderNote,
            internalNote: JSON.stringify(metadata),
          },
        });

        updatedOrdersCount++;
        syncedOrders.push({
          id: updated.id,
          orderNumber: updated.orderNumber,
          clientName: task.clientName,
          salesperson: task.salespersonName,
          carrierTypeLabel: task.carrierTypeLabel,
          status: updated.status,
          isConfirmed: task.isCampaignConfirmed,
          isLead,
          dateFrom: updated.dateFrom?.toISOString() || null,
          dateTo: updated.dateTo?.toISOString() || null,
        });
      }
    } else {
      const year = task.dateFrom ? task.dateFrom.getUTCFullYear() : new Date().getUTCFullYear();
      const latestOrder = await client.crmOrder.findFirst({
        where: { organizationId, orderNumber: { startsWith: `ZAK-${year}-` } },
        select: { orderNumber: true },
        orderBy: { orderNumber: 'desc' },
      });
      const orderNumber = nextCrmOrderNumber(year, latestOrder?.orderNumber);

      const created = await client.crmOrder.create({
        data: {
          organizationId,
          orderNumber,
          clientOrderCode: task.sheetKey,
          clientId: clientRow.id,
          contactId: contactRow?.id || null,
          assignedUserId: assignedUserId || null,
          title: orderTitle,
          projectType: task.projectType,
          status: task.computedStatus,
          dateFrom: task.dateFrom || null,
          dateTo: task.dateTo || null,
          note: orderNote,
          internalNote: JSON.stringify(metadata),
        },
      });

      matchedOrderIds.add(created.id);
      syncedOrderId = created.id;
      createdOrdersCount++;
      syncedOrders.push({
        id: created.id,
        orderNumber: created.orderNumber,
        clientName: task.clientName,
        salesperson: task.salespersonName,
        carrierTypeLabel: task.carrierTypeLabel,
        status: created.status,
        isConfirmed: task.isCampaignConfirmed,
        isLead,
        dateFrom: created.dateFrom?.toISOString() || null,
        dateTo: created.dateTo?.toISOString() || null,
      });
    }

    // 4. Sync salesperson follow-up CrmTask when Další Akční krok termín (or LEADY actionNote) is present
    const shouldSyncFollowUp = Boolean(task.nextActionDate || (isLead && task.actionNote));
    const shouldCloseFollowUp = Boolean(task.isCompletedOrder || task.computedStatus === 'CANCELLED');
    if ((shouldSyncFollowUp || shouldCloseFollowUp) && assignedUserId) {
      const parsedPeriodDate = parseCzechDateShortOrFull(task.period, defaultYear);
      const effectiveDueDate = task.nextActionDate || parsedPeriodDate || new Date();
      const cleanActionSnippet = task.actionNote
        ? task.actionNote.replace(/^[-–•\s]+/, '').slice(0, 80)
        : isLead
        ? 'Oslovit potenciálního klienta'
        : 'Navázat na rozjednanou zakázku';
      const taskSynced = await upsertFollowUpCrmTask({
        markerKey: task.sheetKey,
        clientId: clientRow.id,
        contactId: contactRow?.id || null,
        crmOrderId: syncedOrderId,
        assignedUserId,
        title: `${isLead ? 'Lead' : 'Akční krok'}: ${task.clientName} – ${cleanActionSnippet}`,
        description: [
          `Zdroj: Google Tabulka obchodníků (${isLead ? 'LEADY' : 'ZAKÁZKY'})`,
          task.actionNote ? `Poznámka / další krok: ${task.actionNote}` : undefined,
          task.internalSheetNote ? `Doplňující poznámka: ${task.internalSheetNote}` : undefined,
        ]
          .filter(Boolean)
          .join('\n'),
        dueDate: effectiveDueDate,
        taskType: task.hasOffer || task.isCampaignConfirmed ? 'CALL_CLIENT' : 'PREPARE_OFFER',
        shouldClose: shouldCloseFollowUp,
      });
      if (taskSynced) syncedTasksCount++;
    }
  }

  // 5. Reconcile stale gsheet_sales_* / gsheet_lead_* mirror rows removed or shifted in full workbook sync
  if (
    isFullWorkbookSync &&
    canQueryManyOrders &&
    typeof (client.crmOrder as { delete?: unknown }).delete === 'function'
  ) {
    const allExistingGsheetOrders = await client.crmOrder.findMany({
      where: {
        organizationId,
        OR: [
          { clientOrderCode: { startsWith: 'gsheet_sales_' } },
          { clientOrderCode: { startsWith: 'gsheet_lead_' } },
        ],
      },
      select: {
        id: true,
        offerId: true,
        internalNote: true,
        _count: {
          select: {
            workOrders: true,
            clientInvoices: true,
            realizations: true,
            documents: true,
          },
        },
      },
    });

    for (const orphan of allExistingGsheetOrders) {
      if (matchedOrderIds.has(orphan.id)) continue;

      const hasOperationalLinks =
        Boolean(orphan.offerId) ||
        orphan._count.workOrders > 0 ||
        orphan._count.clientInvoices > 0 ||
        orphan._count.realizations > 0 ||
        orphan._count.documents > 0;

      if (!hasOperationalLinks) {
        if (canSyncCrmTasks && typeof (client.crmTask as { deleteMany?: unknown }).deleteMany === 'function') {
          await client.crmTask.deleteMany({
            where: { organizationId, crmOrderId: orphan.id, status: { not: 'DONE' } },
          });
        }
        await client.crmOrder.delete({ where: { id: orphan.id } });
        removedStaleOrdersCount++;
      } else {
        let prevMeta: Record<string, unknown> = {};
        try {
          prevMeta = orphan.internalNote ? JSON.parse(orphan.internalNote) : {};
        } catch {
          prevMeta = {};
        }
        if (prevMeta.staleFromSheet !== true) {
          await client.crmOrder.update({
            where: { id: orphan.id },
            data: {
              internalNote: JSON.stringify({ ...prevMeta, staleFromSheet: true }),
            },
          });
          removedStaleOrdersCount++;
        }
      }
    }
  }

  const lastSyncAt = new Date().toISOString();

  // Persist sync metadata in organization defaults
  if (
    'organization' in client &&
    client.organization &&
    typeof client.organization.findUnique === 'function' &&
    typeof client.organization.update === 'function'
  ) {
    try {
      const orgRow = await client.organization.findUnique({
        where: { id: organizationId },
        select: { plannerDefaults: true },
      });
      const existingDefaults = (orgRow?.plannerDefaults as Record<string, unknown> | null) || {};
      await client.organization.update({
        where: { id: organizationId },
        data: {
          plannerDefaults: {
            ...existingDefaults,
            googleSalesSheetSync: {
              lastSyncAt,
              sheetNames,
              totalParsed: allOrderAndLeadTasks.length,
              ordersParsedCount: ordersRows?.length ?? 0,
              leadsParsedCount: leadsRows.length,
              crmClientsParsedCount: crmRows.length,
              crmBySalesperson,
              createdOrdersCount,
              updatedOrdersCount,
              skippedOrdersCount,
              removedStaleOrdersCount,
              createdClientsCount,
              updatedCrmClientsCount,
              syncedTasksCount,
            },
          } as Prisma.InputJsonValue,
        },
      });
    } catch (metaErr) {
      console.warn('[google-sales-sync] Could not persist sync metadata in plannerDefaults:', metaErr);
    }
  }

  return {
    success: true,
    totalParsed: allOrderAndLeadTasks.length,
    ordersParsedCount: ordersRows?.length ?? 0,
    leadsParsedCount: leadsRows.length,
    crmClientsParsedCount: crmRows.length,
    sheetNames,
    createdOrdersCount,
    updatedOrdersCount,
    skippedOrdersCount,
    removedStaleOrdersCount,
    createdClientsCount,
    updatedCrmClientsCount,
    syncedTasksCount,
    lastSyncAt,
    orders: syncedOrders,
  };
}

export type SalesOrderWorkflowStep = {
  key: string;
  label: string;
  done: boolean;
  active: boolean;
};

export type SalespersonCrmSummary = {
  code: string;
  displayCode: string;
  name: string;
  userId: string | null;
  totalOrdersCount: number;
  leadsCount: number;
  crmClientsCount: number;
  confirmedCampaignsCount: number;
  inRealizationCount: number;
  completedCount: number;
  pipelineCount: number;
  activeOrders: Array<{
    id: string;
    orderNumber: string;
    title: string;
    isLead?: boolean;
    sheetSource?: SalesSheetSource;
    clientId?: string;
    offerId?: string | null;
    href?: string;
    clientHref?: string;
    clientName: string;
    carrierTypeLabel: string;
    rawCarrier?: string | null;
    period: string;
    periodLabel?: string;
    isConfirmed: boolean;
    isCompletedOrder?: boolean;
    hasOffer?: boolean;
    orderCode?: string | null;
    contactPerson?: string | null;
    contactDetail?: string | null;
    nextActionDateStr?: string | null;
    actionNote?: string | null;
    internalSheetNote?: string | null;
    dateFromStr: string | null;
    dateToStr: string | null;
    status: CrmOrderStatus;
    checklistProgress: string;
    progressPct?: number;
    currentStageLabel?: string;
    nextActionLabel?: string;
    workflowSteps?: SalesOrderWorkflowStep[];
  }>;
};

export type GoogleSalesSheetSummary = {
  lastSyncAt: string | null;
  sheetNames?: string[];
  totalOrders: number;
  totalLeads: number;
  totalCrmClients: number;
  confirmedCampaigns: number;
  inRealizationCampaigns: number;
  completedCampaigns: number;
  bySalesperson: Record<string, SalespersonCrmSummary>;
};

export async function getGoogleSalesSheetSummary(
  organizationId: string,
  tx?: Prisma.TransactionClient
): Promise<GoogleSalesSheetSummary> {
  const client = tx || prisma;

  const [orders, orgOffers] = await Promise.all([
    client.crmOrder.findMany({
      where: {
        organizationId,
        OR: [
          { clientOrderCode: { startsWith: 'gsheet_sales_' } },
          { clientOrderCode: { startsWith: 'gsheet_lead_' } },
        ],
      },
      include: {
        client: { select: { name: true, contactPerson: true, email: true, phone: true } },
        assignedUser: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 250,
    }),
    typeof (client as { offer?: { findMany?: unknown } }).offer?.findMany === 'function'
      ? client.offer.findMany({
          where: { organizationId, archivedAt: null },
          select: { id: true, title: true, clientId: true },
          orderBy: { createdAt: 'desc' },
          take: 150,
        })
      : Promise.resolve([] as Array<{ id: string; title: string; clientId: string }>),
  ]);

  let lastSyncAt: string | null = null;
  let sheetNames: string[] = [];
  let crmBySalesperson: Record<string, number> = {};
  let totalCrmClients = 0;

  if ('organization' in client && client.organization) {
    try {
      const orgRow = await client.organization.findUnique({
        where: { id: organizationId },
        select: { plannerDefaults: true },
      });
      const defs = (orgRow?.plannerDefaults as Record<string, unknown> | null) || {};
      const syncMeta = defs.googleSalesSheetSync as Record<string, unknown> | undefined;
      if (typeof syncMeta?.lastSyncAt === 'string') {
        lastSyncAt = syncMeta.lastSyncAt;
      }
      if (Array.isArray(syncMeta?.sheetNames)) {
        sheetNames = syncMeta.sheetNames.filter((x): x is string => typeof x === 'string');
      }
      if (syncMeta?.crmBySalesperson && typeof syncMeta.crmBySalesperson === 'object') {
        crmBySalesperson = syncMeta.crmBySalesperson as Record<string, number>;
        totalCrmClients = Object.values(crmBySalesperson).reduce(
          (acc, v) => acc + (typeof v === 'number' ? v : 0),
          0
        );
      } else if (typeof syncMeta?.crmClientsParsedCount === 'number') {
        totalCrmClients = syncMeta.crmClientsParsedCount;
      }
    } catch {
      // Ignore
    }
  }

  const bySalesperson: Record<string, SalespersonCrmSummary> = {};

  // Initialize canonical salespeople so each real person has exactly ONE card
  for (const sp of CANONICAL_SALESPEOPLE) {
    bySalesperson[sp.code] = {
      code: sp.code,
      displayCode: sp.displayCode,
      name: sp.name,
      userId: null,
      totalOrdersCount: 0,
      leadsCount: 0,
      crmClientsCount: crmBySalesperson[sp.code] || 0,
      confirmedCampaignsCount: 0,
      inRealizationCount: 0,
      completedCount: 0,
      pipelineCount: 0,
      activeOrders: [],
    };
  }

  let totalOrders = 0;
  let totalLeads = 0;
  let confirmedCampaigns = 0;
  let inRealizationCampaigns = 0;
  let completedCampaigns = 0;

  for (const o of orders) {
    const clientNameRaw = o.client?.name || '';
    if (isPlaceholderSalesClientName(clientNameRaw)) {
      continue;
    }

    let meta: Record<string, unknown> = {};
    try {
      meta = o.internalNote ? JSON.parse(o.internalNote) : {};
    } catch {
      meta = {};
    }

    if (meta.staleFromSheet === true) {
      continue;
    }

    const sheetSource: SalesSheetSource =
      meta.sheetSource === 'LEADS' || o.clientOrderCode?.startsWith('gsheet_lead_')
        ? 'LEADS'
        : 'ORDERS';
    const isLead = sheetSource === 'LEADS';

    const rawSpKey =
      (typeof meta.salespersonCode === 'string' && meta.salespersonCode) ||
      (typeof meta.rawSalesperson === 'string' && meta.rawSalesperson) ||
      (typeof meta.salespersonName === 'string' && meta.salespersonName) ||
      o.assignedUser?.name ||
      'OBCHOD';

    const spInfo = resolveCanonicalSalesperson(rawSpKey);
    const spCode = spInfo.code;
    const spDisplayCode = spInfo.displayCode;
    const spName = spInfo.name;
    const chk = (meta.checklist && typeof meta.checklist === 'object' ? meta.checklist : {}) as Record<string, boolean>;
    const isCancelled = o.status === 'CANCELLED';
    const isCompletedOrder =
      !isCancelled &&
      (Boolean(meta.isCompletedOrder) ||
        Boolean(chk.hotovaZakazka) ||
        Boolean(chk.odeslFakt) ||
        o.status === 'COMPLETED');
    const hasOffer = Boolean(meta.hasOffer) || Boolean(chk.nabidka);
    const orderCode = typeof meta.orderCode === 'string' && meta.orderCode.trim() ? meta.orderCode.trim() : null;
    const isConfirmed =
      !isCancelled &&
      (Boolean(meta.campaignConfirmed) ||
        isCompletedOrder ||
        o.status === 'CONFIRMED' ||
        o.status === 'READY_FOR_PRODUCTION' ||
        o.status === 'IN_REALIZATION' ||
        o.status === 'COMPLETED');
    const period = typeof meta.period === 'string' ? meta.period : '';
    const periodLabel = formatSalesPeriodLabel(period);
    const carrierTypeLabel = typeof meta.carrierTypeLabel === 'string' ? meta.carrierTypeLabel : 'Media';
    const rawCarrier = typeof meta.rawCarrier === 'string' && meta.rawCarrier.trim() ? meta.rawCarrier.trim() : null;
    const contactPerson =
      (typeof meta.contactRaw === 'string' && meta.contactRaw.trim()) ||
      o.client?.contactPerson ||
      null;
    const contactDetail =
      (typeof meta.contactDetail === 'string' && meta.contactDetail.trim()) ||
      o.client?.email ||
      o.client?.phone ||
      null;
    const nextActionDateStr =
      typeof meta.nextActionDate === 'string' && meta.nextActionDate.trim() ? meta.nextActionDate.trim() : null;
    const actionNote =
      typeof meta.actionNote === 'string' && meta.actionNote.trim() ? meta.actionNote.trim() : null;
    const internalSheetNote =
      typeof meta.internalSheetNote === 'string' && meta.internalSheetNote.trim()
        ? meta.internalSheetNote.trim()
        : null;

    if (!bySalesperson[spCode]) {
      bySalesperson[spCode] = {
        code: spCode,
        displayCode: spDisplayCode,
        name: spName,
        userId: o.assignedUserId,
        totalOrdersCount: 0,
        leadsCount: 0,
        crmClientsCount: crmBySalesperson[spCode] || 0,
        confirmedCampaignsCount: 0,
        inRealizationCount: 0,
        completedCount: 0,
        pipelineCount: 0,
        activeOrders: [],
      };
    }

    if (o.assignedUserId) {
      bySalesperson[spCode].userId = o.assignedUserId;
    }

    if (isLead) {
      totalLeads++;
      bySalesperson[spCode].leadsCount++;
    } else {
      totalOrders++;
      bySalesperson[spCode].totalOrdersCount++;

      if (isConfirmed) {
        confirmedCampaigns++;
        bySalesperson[spCode].confirmedCampaignsCount++;
      } else if (!isCancelled) {
        bySalesperson[spCode].pipelineCount++;
      }

      if (isCompletedOrder) {
        completedCampaigns++;
        bySalesperson[spCode].completedCount++;
      } else if (o.status === 'IN_REALIZATION' || o.status === 'READY_FOR_PRODUCTION') {
        inRealizationCampaigns++;
        bySalesperson[spCode].inRealizationCount++;
      }
    }

    // Build checklist progress snippet e.g. "Plán ✓ | Tisk ✓ | Instalace"
    const progressPills: string[] = [];
    if (hasOffer && !isConfirmed) progressPills.push('Nabídka');
    if (chk.planPrace) progressPills.push('Plán');
    if (chk.grafikaDoTisku || chk.grafikaOdKlienta) progressPills.push('Grafika');
    if (chk.vytisteno) progressPills.push('Tisk');
    if (chk.instalace) progressPills.push('Instalace');
    if (chk.nahranaFtd || chk.odeslFtd) progressPills.push('FTD');
    if (chk.odeslFakt || chk.fakturace) progressPills.push('Faktura');
    const checklistProgress = isCancelled
      ? 'Zrušeno klientem'
      : progressPills.length
      ? progressPills.join(' · ')
      : isConfirmed
      ? 'Potvrzeno'
      : hasOffer
      ? 'Nabídka odeslána'
      : isLead
      ? 'Potenciální zakázka (Lead)'
      : 'Rozpracováno';

    const rawSteps = [
      {
        key: 'offer',
        label: 'Nabídka',
        done: Boolean(hasOffer || isConfirmed || chk.planPrace || chk.vytisteno || isCompletedOrder),
      },
      {
        key: 'confirmed',
        label: 'Potvrzeno',
        done: Boolean(isConfirmed),
      },
      {
        key: 'plan',
        label: 'Plán & FTD',
        done: Boolean(chk.planPrace || chk.slozkaFtd || isCompletedOrder),
      },
      {
        key: 'print',
        label: 'Grafika & Tisk',
        done: Boolean(chk.grafikaOdKlienta || chk.grafikaDoTisku || chk.vytisteno || isCompletedOrder),
      },
      {
        key: 'install',
        label: 'Instalace',
        done: Boolean(chk.instalace || chk.nahranaFtd || chk.odeslFtd || isCompletedOrder),
      },
      {
        key: 'invoice',
        label: 'FTD & Faktura',
        done: Boolean(chk.odeslFakt || (chk.fakturace && chk.odeslFtd) || isCompletedOrder),
      },
    ];

    let foundFirstUndone = false;
    const workflowSteps: SalesOrderWorkflowStep[] = rawSteps.map((s) => {
      if (!isCancelled && !s.done && !foundFirstUndone) {
        foundFirstUndone = true;
        return { ...s, active: true };
      }
      return { ...s, active: false };
    });

    const doneStepsCount = workflowSteps.filter((s) => s.done).length;
    const progressPct = isCompletedOrder
      ? 100
      : isCancelled
      ? 0
      : Math.max(10, Math.round((doneStepsCount / workflowSteps.length) * 100));

    let currentStageLabel = isLead ? 'Lead · Potenciální' : 'Rozpracováno';
    let nextActionLabel = actionNote
      ? actionNote.replace(/^[-–•\s]+/, '')
      : isLead
      ? 'Oslovit lead a představit nabídku'
      : 'Odeslat nabídku a domluvit kampaň';

    if (isCancelled) {
      currentStageLabel = 'Zrušeno poptávajícím';
      nextActionLabel = actionNote || 'Poptávka zrušena';
    } else if (isCompletedOrder) {
      currentStageLabel = 'Hotová zakázka';
      nextActionLabel = 'Dokončeno ✓';
    } else if (chk.instalace || chk.nahranaFtd || chk.odeslFtd) {
      currentStageLabel = 'Po montáži';
      if (chk.odeslFtd && !chk.odeslFakt) {
        nextActionLabel = chk.fakturace ? 'Odeslat fakturu klientovi' : 'Vystavit a odeslat fakturu klientovi';
      } else {
        nextActionLabel = chk.nahranaFtd
          ? 'Odeslat FTD klientovi a fakturovat'
          : 'Nahrát fotodokumentaci (FTD) na disk a fakturovat';
      }
    } else if (chk.vytisteno) {
      currentStageLabel = 'Vytištěno';
      nextActionLabel = 'Provést instalaci v terénu';
    } else if (chk.grafikaDoTisku || chk.grafikaOdKlienta) {
      currentStageLabel = chk.grafikaDoTisku ? 'Grafika v tisku' : 'Grafika od klienta';
      nextActionLabel = chk.grafikaDoTisku ? 'Potvrdit vytištění' : 'Předat grafiku do tisku';
    } else if (isConfirmed) {
      currentStageLabel = 'Potvrzená kampaň';
      nextActionLabel = !chk.planPrace ? 'Zapsat do Plánu práce a založit FTD' : 'Získat grafiku od klienta';
    } else if (hasOffer) {
      currentStageLabel = 'Nabídka odeslána';
      if (!actionNote) {
        nextActionLabel = 'Čeká na potvrzení klienta a termín kampaně';
      }
    }

    const clientNameNorm = clientNameRaw.trim().toLowerCase();
    const matchedOffer =
      (o.offerId ? orgOffers.find((off) => off.id === o.offerId) : null) ||
      orgOffers.find((off) => off.clientId === o.clientId) ||
      (clientNameNorm.length >= 3
        ? orgOffers.find((off) => off.title.toLowerCase().includes(clientNameNorm))
        : null);

    const matchedOfferId = matchedOffer?.id ?? o.offerId ?? null;
    const clientHref = o.clientId ? `/clients/${encodeURIComponent(o.clientId)}` : '/clients';
    const href = matchedOfferId ? `/offers/${encodeURIComponent(matchedOfferId)}` : clientHref;

    const sheetClientName =
      typeof meta.sheetClientName === 'string' && meta.sheetClientName.trim()
        ? meta.sheetClientName.trim()
        : null;
    const displayClientName =
      sheetClientName && /[-–/]/.test(sheetClientName) ? sheetClientName : clientNameRaw || sheetClientName || 'Klient';

    bySalesperson[spCode].activeOrders.push({
      id: o.id,
      orderNumber: o.orderNumber,
      title: o.title,
      isLead,
      sheetSource,
      clientId: o.clientId,
      offerId: matchedOfferId,
      href,
      clientHref,
      clientName: displayClientName,
      carrierTypeLabel,
      rawCarrier,
      period,
      periodLabel,
      isConfirmed,
      isCompletedOrder,
      hasOffer,
      orderCode,
      contactPerson,
      contactDetail,
      nextActionDateStr,
      actionNote,
      internalSheetNote,
      dateFromStr: o.dateFrom ? o.dateFrom.toISOString().slice(0, 10) : null,
      dateToStr: o.dateTo ? o.dateTo.toISOString().slice(0, 10) : null,
      status: isCompletedOrder ? 'COMPLETED' : o.status,
      checklistProgress,
      progressPct,
      currentStageLabel,
      nextActionLabel,
      workflowSteps,
    });
  }

  return {
    lastSyncAt,
    sheetNames,
    totalOrders,
    totalLeads,
    totalCrmClients,
    confirmedCampaigns,
    inRealizationCampaigns,
    completedCampaigns,
    bySalesperson,
  };
}
