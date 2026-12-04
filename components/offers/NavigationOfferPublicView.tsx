'use client';

import { hasSeePointPortfolio, navigationPresentation, offerBrandName } from '@/lib/offers/branding';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Store,
  Compass,
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  ArrowUpLeft,
  ArrowUpRight,
  RotateCcw,
  MoveHorizontal,
  FileDown,
  CheckCircle2,
  ClipboardList,
  UploadCloud,
  Sparkles,
  FileText,
  RefreshCw,
  RotateCw,
  Calendar,
  Maximize2,
  Eye,
  Package,
} from 'lucide-react';
import type { OfferView } from '@/lib/offers/view-model';
import { canDownloadInstallationSheet, canDownloadOfferPdf } from '@/lib/offers/navigation-document-access';
import { canUploadNavigationArtwork } from '@/lib/offers/navigation-artwork-access';
import { GoogleNavigationOfferMap } from './GoogleNavigationOfferMap';
import {
  getPointPinVisual,
  formatNavigationPointDesignation,
  resolveNavigationDistance,
  formatCalculatedDistanceForInput,
  type NavigationAudience,
} from '@/lib/offers/navigation-carrier-types';
import { toPhotoFullUrl, toPhotoThumbnailUrl } from '@/lib/photo-url';
import {
  RENTAL_DURATION_OPTIONS,
  type RentalDurationMonths,
  getDurationOption,
  inferDurationMonthsFromDates,
  calculateNavigationPointPrice,
} from '@/lib/offers/navigation-pricing';

const money = (val: string | number | null | undefined) =>
  new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 }).format(
    Number(val || 0),
  );

function useSafeRouter() {
  try {
    return useRouter();
  } catch {
    return null;
  }
}

export function cleanDisplayAddress(rawAddress?: string | null): string {
  if (!rawAddress) return '';
  let addr = rawAddress.trim();
  addr = addr.replace(/^\[(?:Vnitřní|Vnější)\s+okruh\]\s*/gi, '');
  addr = addr.replace(/^(Příjezdový\s+bod|Rozhodovací\s+bod|Navigační\s+bod|Klíčový\s+bod|Bod|Trasa)\s*(na|v|po)?\s*/gi, '');
  return addr.trim();
}

export function cleanDisplayLabel(rawLabel?: string | null): string {
  if (!rawLabel) return '';
  let lbl = rawLabel.trim();
  lbl = lbl.replace(/\[(?:Vnitřní|Vnější)\s+okruh\]\s*/gi, '');
  lbl = lbl.replace(/(?:Příjezdový\s+bod|Rozhodovací\s+bod|Navigační\s+bod|Klíčový\s+bod|Bod|Trasa)\s*(?:na|v|po)?\s*/gi, '');
  lbl = lbl.replace(/\s*[-–]\s*[-–]\s*/g, ' – ');
  return lbl.trim();
}

export function formatNavigationClientNote(rawNote?: string | null): string {
  if (!rawNote) return '';
  let note = rawNote;
  // 1. Remove municipal regulatory / zoning disclaimer (not relevant for client, user request)
  note = note.replace(/\s*·?\s*Bod leží v regulované zóně[^·\n]*/gi, '');
  note = note.replace(/\s*·?\s*🛡️\s*Bezpečnostní filtr sítě[^·\n]*/gi, '');
  note = note.replace(/\s*·?\s*Navigační deska na sloupu VO je povolena[^·\n]*/gi, '');
  // 2. Remove internal jargon "Směrové rčení:"
  note = note.replace(/\s*·?\s*Směrové rčení:[^·\n]*/gi, '');
  // 3. Remove repetitive [Vnitřní okruh] Příjezdový bod na / [Vnější okruh] prefixes inside the sentence
  note = note.replace(/\[(?:Vnitřní|Vnější)\s+okruh\]\s*(?:Příjezdový\s+bod\s+na\s*)?/gi, '');
  // 4. Remove duplicate turn repetitions like "Odbočení vpravo (vpravo) na" -> "Odbočení vpravo na"
  note = note.replace(/\((vpravo|vlevo|rovně)\)/gi, '');
  // 5. Clean up stray separators
  note = note.replace(/\s*·\s*·+/g, ' · ').replace(/\s*·\s*$/, '').trim();
  return note;
}

export function ArrowBadge({ arrowEnum, size = 'md' }: { arrowEnum?: string | null; size?: 'sm' | 'md' | 'lg' }) {
  const isLg = size === 'lg';
  const pad = isLg ? 'px-3.5 py-1.5 text-xs sm:text-sm' : 'px-2.5 py-1 text-xs';
  const r = isLg ? 'rounded-xl' : 'rounded-lg';
  const iSize = isLg ? 17 : 14;
  const iComb = isLg ? 15 : 13;

  switch (arrowEnum) {
    case 'LEFT':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-sky-100 ${pad} font-black text-sky-900 border border-sky-300`}>
          <ArrowLeft size={iSize} className="text-sky-700 stroke-[3]" /> VLEVO
        </span>
      );
    case 'RIGHT':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-sky-100 ${pad} font-black text-sky-900 border border-sky-300`}>
          <ArrowRight size={iSize} className="text-sky-700 stroke-[3]" /> VPRAVO
        </span>
      );
    case 'SLANTED_LEFT':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-sky-100 ${pad} font-black text-sky-900 border border-sky-300`}>
          <ArrowUpLeft size={iSize} className="text-sky-700 stroke-[3]" /> ŠIKMO VLEVO
        </span>
      );
    case 'SLANTED_RIGHT':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-sky-100 ${pad} font-black text-sky-900 border border-sky-300`}>
          <ArrowUpRight size={iSize} className="text-sky-700 stroke-[3]" /> ŠIKMO VPRAVO
        </span>
      );
    case 'STRAIGHT_LEFT':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-teal-100 ${pad} font-black text-teal-900 border border-teal-300`}>
          <span className="inline-flex items-center gap-0.5">
            <ArrowUp size={iComb} className="text-teal-700 stroke-[3]" />
            <ArrowLeft size={iComb} className="text-teal-700 stroke-[3]" />
          </span>
          ROVNĚ A VLEVO
        </span>
      );
    case 'STRAIGHT_RIGHT':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-teal-100 ${pad} font-black text-teal-900 border border-teal-300`}>
          <span className="inline-flex items-center gap-0.5">
            <ArrowUp size={iComb} className="text-teal-700 stroke-[3]" />
            <ArrowRight size={iComb} className="text-teal-700 stroke-[3]" />
          </span>
          ROVNĚ A VPRAVO
        </span>
      );
    case 'LEFT_STRAIGHT':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-cyan-100 ${pad} font-black text-cyan-900 border border-cyan-300`}>
          <span className="inline-flex items-center gap-0.5">
            <ArrowLeft size={iComb} className="text-cyan-700 stroke-[3]" />
            <ArrowUp size={iComb} className="text-cyan-700 stroke-[3]" />
          </span>
          VLEVO A ROVNĚ
        </span>
      );
    case 'RIGHT_STRAIGHT':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-cyan-100 ${pad} font-black text-cyan-900 border border-cyan-300`}>
          <span className="inline-flex items-center gap-0.5">
            <ArrowRight size={iComb} className="text-cyan-700 stroke-[3]" />
            <ArrowUp size={iComb} className="text-cyan-700 stroke-[3]" />
          </span>
          VPRAVO A ROVNĚ
        </span>
      );
    case 'LEFT_RIGHT':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-purple-100 ${pad} font-black text-purple-900 border border-purple-300`}>
          <span className="inline-flex items-center gap-0.5">
            <ArrowLeft size={iComb} className="text-purple-700 stroke-[3]" />
            <ArrowRight size={iComb} className="text-purple-700 stroke-[3]" />
          </span>
          VLEVO I VPRAVO
        </span>
      );
    case 'U_TURN':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-amber-100 ${pad} font-black text-amber-900 border border-amber-300`}>
          <RotateCcw size={iSize} className="text-amber-700 stroke-[3]" /> OTOČENÍ DO PROTISMĚRU
        </span>
      );
    case 'TWO_WAY':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-purple-100 ${pad} font-black text-purple-900 border border-purple-300`}>
          <MoveHorizontal size={iSize} className="text-purple-700 stroke-[3]" /> OBOUSMĚRNÝ
        </span>
      );
    case 'ROUNDABOUT_1':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-indigo-100 ${pad} font-black text-indigo-900 border border-indigo-300`}>
          <RotateCw size={iSize} className="text-indigo-700 stroke-[3]" /> KRUHOVÝ OBJ. – 1. VÝJEZD
        </span>
      );
    case 'ROUNDABOUT_2':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-indigo-100 ${pad} font-black text-indigo-900 border border-indigo-300`}>
          <RotateCw size={iSize} className="text-indigo-700 stroke-[3]" /> KRUHOVÝ OBJ. – 2. VÝJEZD
        </span>
      );
    case 'ROUNDABOUT_3':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-indigo-100 ${pad} font-black text-indigo-900 border border-indigo-300`}>
          <RotateCw size={iSize} className="text-indigo-700 stroke-[3]" /> KRUHOVÝ OBJ. – 3. VÝJEZD
        </span>
      );
    case 'ROUNDABOUT_4':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-indigo-100 ${pad} font-black text-indigo-900 border border-indigo-300`}>
          <RotateCw size={iSize} className="text-indigo-700 stroke-[3]" /> KRUHOVÝ OBJ. – 4. VÝJEZD
        </span>
      );
    case 'ROUNDABOUT_5':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-indigo-100 ${pad} font-black text-indigo-900 border border-indigo-300`}>
          <RotateCw size={iSize} className="text-indigo-700 stroke-[3]" /> KRUHOVÝ OBJ. – 5. VÝJEZD
        </span>
      );
    case 'ROUNDABOUT':
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-indigo-100 ${pad} font-black text-indigo-900 border border-indigo-300`}>
          <RotateCw size={iSize} className="text-indigo-700 stroke-[3]" /> KRUHOVÝ OBJEZD
        </span>
      );
    case 'STRAIGHT':
    default:
      return (
        <span className={`inline-flex items-center gap-1.5 ${r} bg-emerald-100 ${pad} font-black text-emerald-900 border border-emerald-300`}>
          <ArrowUp size={iSize} className="text-emerald-700 stroke-[3]" /> ROVNĚ
        </span>
      );
  }
}

export function formatDistanceBadge(
  point: Record<string, unknown>,
  options?: { audience?: NavigationAudience }
) {
  const audience = options?.audience ?? 'CLIENT';
  const resolved = resolveNavigationDistance(
    {
      distanceSource: typeof point.distanceSource === 'string' ? point.distanceSource : null,
      manualDistanceValue:
        typeof point.manualDistanceValue === 'number' || typeof point.manualDistanceValue === 'string'
          ? point.manualDistanceValue
          : null,
      manualDistanceUnit: typeof point.manualDistanceUnit === 'string' ? point.manualDistanceUnit : null,
      calculatedDistanceMeters:
        typeof point.calculatedDistanceMeters === 'number' ? point.calculatedDistanceMeters : null,
    },
    { audience }
  );

  if (resolved.isConfirmed) {
    return `${resolved.confirmedDistance} od cíle`;
  }
  if (audience === 'INTERNAL' && resolved.calculatedDistance) {
    return `${resolved.calculatedDistance} (interní mapa)`;
  }
  return 'Vzdálenost bude upřesněna';
}

export function NavigationOfferPublicView({
  offer,
  proposalKey,
  variant = 'public',
}: {
  offer: OfferView;
  proposalKey?: string;
  variant?: 'internal' | 'public';
}) {
  const navigation = offer.navigation;
  const effectiveProposalKey = proposalKey ?? offer.portalToken ?? offer.id;
  const isInternalOfferPage = variant === 'internal' && Boolean(offer.id);
  const audience: NavigationAudience = isInternalOfferPage ? 'INTERNAL' : 'CLIENT';

  const [distanceEdits, setDistanceEdits] = useState<
    Record<
      string,
      {
        value: string;
        unit: 'METERS' | 'KILOMETERS';
        source: 'MANUAL' | 'CALCULATED';
        saving?: boolean;
        saved?: boolean;
      }
    >
  >(() => {
    const map: Record<string, { value: string; unit: 'METERS' | 'KILOMETERS'; source: 'MANUAL' | 'CALCULATED' }> = {};
    for (const pt of navigation?.points || []) {
      const pObj = pt as unknown as Record<string, unknown>;
      const rawVal = pObj.manualDistanceValue !== undefined && pObj.manualDistanceValue !== null ? String(pObj.manualDistanceValue) : '';
      map[pt.id] = {
        value: rawVal,
        unit: pObj.manualDistanceUnit === 'KILOMETERS' ? 'KILOMETERS' : 'METERS',
        source: pObj.distanceSource === 'MANUAL' || (rawVal !== '' && Number(rawVal) > 0) ? 'MANUAL' : 'CALCULATED',
      };
    }
    return map;
  });

  function getPointWithDistanceOverride(point: Record<string, unknown>): Record<string, unknown> {
    const id = String(point.id || '');
    const override = distanceEdits[id];
    if (!override) return point;
    const cleanVal = override.value.trim().replace(',', '.').replace(/[^0-9.]/g, '');
    const hasManual = cleanVal !== '' && Number(cleanVal) > 0 && override.source === 'MANUAL';
    return {
      ...point,
      distanceSource: hasManual ? 'MANUAL' : 'CALCULATED',
      manualDistanceValue: hasManual ? override.value.trim() : null,
      manualDistanceUnit: override.unit,
    };
  }

  async function saveInlineDistance(pointId: string, overrideResetToAuto = false) {
    if (!offer.id) return;
    const current = distanceEdits[pointId] || { value: '', unit: 'METERS' as const, source: 'CALCULATED' as const };
    const nextValue = overrideResetToAuto ? '' : current.value;
    const cleanNum = nextValue.trim().replace(',', '.').replace(/[^0-9.]/g, '');
    const nextSource: 'MANUAL' | 'CALCULATED' = !overrideResetToAuto && cleanNum !== '' && Number(cleanNum) > 0 ? 'MANUAL' : 'CALCULATED';

    setDistanceEdits((prev) => ({
      ...prev,
      [pointId]: { ...current, value: nextValue, source: nextSource, saving: true, saved: false },
    }));

    try {
      const res = await fetch(`/api/offers/${encodeURIComponent(offer.id)}/navigation-distance`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pointId,
          manualDistanceValue: nextValue,
          manualDistanceUnit: current.unit,
          distanceSource: nextSource,
        }),
      });
      if (res.ok) {
        setDistanceEdits((prev) => ({
          ...prev,
          [pointId]: { ...prev[pointId], value: nextValue, source: nextSource, saving: false, saved: true },
        }));
      } else {
        setDistanceEdits((prev) => ({
          ...prev,
          [pointId]: { ...prev[pointId], saving: false },
        }));
      }
    } catch {
      setDistanceEdits((prev) => ({
        ...prev,
        [pointId]: { ...prev[pointId], saving: false },
      }));
    }
  }

  async function confirmCalculatedDistance(pointId: string, calculatedMeters?: number | null) {
    if (!offer.id) return;
    const suggested = formatCalculatedDistanceForInput(calculatedMeters);
    if (!suggested) return;

    setDistanceEdits((prev) => ({
      ...prev,
      [pointId]: { value: suggested.value, unit: suggested.unit, source: 'MANUAL', saving: true, saved: false },
    }));

    try {
      const res = await fetch(`/api/offers/${encodeURIComponent(offer.id)}/navigation-distance`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pointId,
          manualDistanceValue: suggested.value,
          manualDistanceUnit: suggested.unit,
          distanceSource: 'MANUAL',
        }),
      });
      setDistanceEdits((prev) => ({
        ...prev,
        [pointId]: {
          value: suggested.value,
          unit: suggested.unit,
          source: 'MANUAL',
          saving: false,
          saved: res.ok,
        },
      }));
    } catch {
      setDistanceEdits((prev) => ({
        ...prev,
        [pointId]: { value: suggested.value, unit: suggested.unit, source: 'MANUAL', saving: false },
      }));
    }
  }

  const presentationSettings = (offer.campaignStrategy as Record<string, unknown> | null)?.presentationSettings as {
    showGraphicProofBadge?: boolean;
    showReferences?: boolean;
    showRealizations?: boolean;
    showPartnershipGuarantee?: boolean;
    showAboutCompany?: boolean;
    cityConfirmed?: boolean;
  } | undefined;

  const showGraphicProofBadge = presentationSettings?.showGraphicProofBadge !== false;
  const { showReferences, showRealizations, showPartnershipGuarantee, showAboutCompany } = navigationPresentation(offer.branding, presentationSettings);
  const isDefaultSeePoint = hasSeePointPortfolio(offer.branding);
  const companyName = offerBrandName(offer.branding);
  const companyEmail = offer.branding?.email || (isDefaultSeePoint ? 'info@seepoint.cz' : '');
  const companyPhone = offer.branding?.phone || (isDefaultSeePoint ? '+420 777 807 717' : '');
  const companyWebsite = offer.branding?.website || '';
  const companyAddress = [offer.branding?.street, offer.branding?.city, offer.branding?.postalCode].filter(Boolean).join(', ');

  const targetCity = presentationSettings?.cityConfirmed === true
    ? String((navigation as unknown as Record<string, unknown>)?.city || '').trim()
    : '';
  const isHavirov = targetCity.toLowerCase() === 'havířov';
  const isOstrava = targetCity.toLowerCase() === 'ostrava';

  const isLocationSelectionPhase = (navigation as unknown as Record<string, unknown>).proposalMode !== 'PRICED_QUOTE';
  const showOfferPdf = canDownloadOfferPdf(offer);
  const showInstallationSheet = canDownloadInstallationSheet(offer);
  const targetPhotoUrl = (navigation as unknown as Record<string, unknown> | null)?.targetPhotoUrl;
  const missingVisualCount = navigation?.points.filter((point) => !((point as unknown as Record<string, unknown>).visualizedPhotoUrl)).length ?? 0;
  const [selectedPointIds, setSelectedPointIds] = useState<string[]>(() =>
    navigation?.points.filter((p) => (p as unknown as Record<string, unknown>).isSelectedByClient !== false).map((p) => p.id) || []
  );
  const [submittingSelection, setSubmittingSelection] = useState(false);
  const [selectionSubmitted, setSelectionSubmitted] = useState(
    (navigation as unknown as Record<string, unknown> | null)?.selectionSubmitted === true,
  );
  const [selectionMessage, setSelectionMessage] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientNote, setClientNote] = useState('');
  const [uploadedArtworkName, setUploadedArtworkName] = useState(() => {
    const value = (navigation as unknown as Record<string, unknown> | null)?.clientArtworkFileName;
    return typeof value === 'string' ? value : '';
  });
  const [artworkMessage, setArtworkMessage] = useState('');
  const [isUploadingArtwork, setIsUploadingArtwork] = useState(false);
  const _artworkUploadEnabled = canUploadNavigationArtwork(offer);
  const [selectedPointId, setSelectedPointId] = useState<string | null>(
    navigation?.points[0]?.id || null,
  );
  const [activeLightboxImage, setActiveLightboxImage] = useState<string | null>(null);
  const [activeBranchFilter, setActiveBranchFilter] = useState<string>('ALL');

  // Selected rental duration state (1, 3, 6, 12, 24, 36 months)
  const [selectedDuration, setSelectedDuration] = useState<RentalDurationMonths>(() => {
    const rawMonths = (offer.campaignStrategy as Record<string, unknown> | null)?.rentalDurationMonths;
    if (typeof rawMonths === 'number' && [1, 3, 6, 12, 24, 36].includes(rawMonths)) {
      return rawMonths as RentalDurationMonths;
    }
    return inferDurationMonthsFromDates(
      ((offer.campaignStrategy as Record<string, unknown> | null)?.dateFrom as string | undefined) || offer.items[0]?.dateFrom,
      ((offer.campaignStrategy as Record<string, unknown> | null)?.dateTo as string | undefined) || offer.items[0]?.dateTo
    );
  });

  const router = useSafeRouter();
  const [runningAiCheck, setRunningAiCheck] = useState(false);
  const [aiCheckMessage, setAiCheckMessage] = useState<string | null>(null);
  const [aiCheckSeverity, setAiCheckSeverity] = useState<'success' | 'warning' | 'error' | null>(null);

  async function handleRunAiCheck() {
    if (!offer.id) return;
    setRunningAiCheck(true);
    setAiCheckMessage('AI provádí kontrolu tras, směrových šipek a zón...');
    setAiCheckSeverity(null);
    try {
      const res = await fetch(`/api/offers/${encodeURIComponent(offer.id)}/navigation-ai-check`, {
        method: 'POST',
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
        zoningWarnings?: Array<{ label: string; reason: string }>;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Kontrola selhala');
      }
      if (data.zoningWarnings && data.zoningWarnings.length > 0) {
        setAiCheckSeverity('warning');
        setAiCheckMessage(
          data.message ||
            `AI zkontrolovala trasy. Pozor: ${data.zoningWarnings.length} bodů leží v regulované nebo památkové zóně.`
        );
      } else {
        setAiCheckSeverity('success');
        setAiCheckMessage(
          data.message ||
            '✓ Všechny trasy a směrové šipky byly úspěšně zkontrolovány a aktualizovány podle pravdy.'
        );
      }
      router?.refresh();
    } catch (err) {
      setAiCheckSeverity('error');
      setAiCheckMessage(err instanceof Error ? err.message : 'Chyba při spuštění AI kontroly.');
    } finally {
      setRunningAiCheck(false);
    }
  }

  async function handleArtworkFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setArtworkMessage('Soubor může mít maximálně 5 MB.');
      return;
    }
    setIsUploadingArtwork(true);
    setArtworkMessage('');
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const dataUrl = ev.target?.result as string;
      try {
        if (!effectiveProposalKey) throw new Error('Chybí identifikátor nabídky.');
        const response = await fetch(`/api/proposals/${encodeURIComponent(effectiveProposalKey)}/artwork`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientArtworkUrl: dataUrl, clientArtworkFileName: file.name }),
        });
        const result = await response.json().catch(() => null) as { error?: string } | null;
        if (!response.ok) throw new Error(result?.error || 'Nahrání podkladů selhalo.');
        setUploadedArtworkName(file.name);
        setArtworkMessage('Podklady byly úspěšně uloženy k nabídce. Před tiskem obdržíte elektronickou korekturu ke schválení.');
      } catch (err: unknown) {
        setArtworkMessage(err instanceof Error ? err.message : 'Podklady se nepodařilo nahrát.');
      } finally {
        setIsUploadingArtwork(false);
      }
    };
    reader.onerror = () => {
      setIsUploadingArtwork(false);
      setArtworkMessage('Soubor se nepodařilo načíst.');
    };
    reader.readAsDataURL(file);
  }

  function togglePointSelection(id: string) {
    setSelectedPointIds((prev) =>
      prev.includes(id) ? prev.filter((pId) => pId !== id) : [...prev, id]
    );
  }

  async function handleConfirmClientSelection() {
    if (!effectiveProposalKey) return;
    setSubmittingSelection(true);
    setSelectionMessage('');
    try {
      const res = await fetch(`/api/proposals/${encodeURIComponent(effectiveProposalKey)}/selection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selectedPointIds,
          name: clientName.trim() || undefined,
          email: clientEmail.trim() || undefined,
          note: clientNote.trim() || undefined,
        }),
      });
      if (res.ok) {
        setSelectionSubmitted(true);
      } else {
        const data = await res.json().catch(() => null) as { error?: string; message?: string } | null;
        setSelectionMessage(data?.error || data?.message || 'Výběr bodů se nepodařilo odeslat.');
      }
    } catch {
      setSelectionMessage('Výběr bodů se nepodařilo odeslat.');
    } finally {
      setSubmittingSelection(false);
    }
  }

  if (!navigation) return null;

  const durationOption = getDurationOption(selectedDuration);

  // Filter price rows dynamically for selected points strictly by user selection
  const activePoints = navigation.points.filter((p) =>
    selectedPointIds.includes(p.id)
  );

  const priceRows = activePoints.map((point) => {
    const calc = calculateNavigationPointPrice(point, selectedDuration);
    return {
      point,
      ...calc,
    };
  });

  const priceTotals = priceRows.reduce(
    (sum, row) => ({
      rental: sum.rental + row.rental,
      monthlyRate: sum.monthlyRate + row.monthlyRate,
      frame: sum.frame + row.frame,
      production: sum.production + row.production,
      installation: sum.installation + row.installation,
      removal: sum.removal + row.removal,
      subtotal: sum.subtotal + row.subtotal,
    }),
    { rental: 0, monthlyRate: 0, frame: 0, production: 0, installation: 0, removal: 0, subtotal: 0 }
  );

  const taxRate = Number(offer.taxRate || 21);
  const taxAmount = Math.round(priceTotals.subtotal * taxRate) / 100;
  const totalWithTax = priceTotals.subtotal + taxAmount;

  const rawTargets = (navigation as unknown as Record<string, unknown>)?.targets;
  const targets: Array<{
    id: string;
    name: string;
    address: string;
    latitude: number;
    longitude: number;
    note?: string;
    photoUrl?: string | null;
    color?: string;
  }> = Array.isArray(rawTargets) && rawTargets.length > 0
    ? rawTargets.map((t: Record<string, unknown>, idx: number) => ({
        id: String(t.id || `target-${idx + 1}`),
        name: String(t.name || `Prodejna ${idx + 1}`),
        address: String(t.address || ''),
        latitude: Number(t.latitude || 0),
        longitude: Number(t.longitude || 0),
        note: t.note ? String(t.note) : undefined,
        photoUrl: typeof t.photoUrl === 'string' ? t.photoUrl : null,
        color: typeof t.color === 'string' ? t.color : (idx === 0 ? '#be123c' : '#2563eb'),
      }))
    : [{
        id: 'target-1',
        name: navigation.targetName || 'Hlavní prodejna',
        address: navigation.targetAddress || '',
        latitude: navigation.targetLatitude,
        longitude: navigation.targetLongitude,
        note: navigation.targetNote || undefined,
        photoUrl: typeof targetPhotoUrl === 'string' ? targetPhotoUrl : null,
        color: '#be123c',
      }];

  const displayedPoints = activeBranchFilter === 'ALL'
    ? navigation.points
    : navigation.points.filter((p) => {
        const pTargetId = (p as unknown as Record<string, unknown>).targetId || targets[0].id;
        return pTargetId === activeBranchFilter;
      });

  const target = {
    latitude: targets[0]?.latitude || navigation.targetLatitude,
    longitude: targets[0]?.longitude || navigation.targetLongitude,
    label: targets[0]?.name || navigation.targetName,
    address: targets[0]?.address || navigation.targetAddress || undefined,
  };

  return (
    <section className="space-y-6">
      {/* Proposal Phase Banner */}
      {isLocationSelectionPhase ? (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500 text-white font-extrabold">
              1
            </span>
            <div>
              <h4 className="text-sm font-black uppercase tracking-wider text-amber-900">
                Fáze 1: Nezávazný lokační návrh rozmístění v terénu (ZDARMA)
              </h4>
              <p className="text-xs text-amber-800 font-medium">
                Vyberte na trase pozice navigačních bodů, které vám nejvíce vyhovují. Po schválení připravíme přesnou cenovou nabídku.
              </p>
            </div>
          </div>
          <div className="text-xs font-bold bg-amber-200/80 border border-amber-300 px-3 py-1.5 rounded-xl self-start md:self-auto shrink-0">
            ✓ Bez cenových závazků
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950 flex items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white font-extrabold">
              2
            </span>
            <div>
              <h4 className="text-sm font-black uppercase tracking-wider text-emerald-900">
                Fáze 2: Cenová nabídka navigační sítě
              </h4>
              <p className="text-xs text-emerald-800 font-medium">
                Kompletní rozpočet pronájmu, výroby a instalace navigačních cedulí pro vybrané pozice.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Target Business Banner (Multiple branches supported) */}
      <div className="overflow-hidden rounded-3xl border border-sky-800/60 bg-gradient-to-br from-sky-950 via-slate-900 to-slate-950 p-6 text-white shadow-xl lg:p-8">
        <div className="flex flex-col gap-5 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex items-start gap-4 flex-1 min-w-0">
            {targets[0]?.photoUrl || targetPhotoUrl ? (
              <button
                type="button"
                onClick={() => setActiveLightboxImage(toPhotoFullUrl(String(targets[0]?.photoUrl || targetPhotoUrl)))}
                className="h-16 w-24 sm:h-20 sm:w-32 rounded-2xl overflow-hidden border border-sky-400/40 shadow-lg bg-slate-900 shrink-0 relative group cursor-pointer text-left"
                title="Kliknutím zvětšit fotografii cílové prodejny"
              >
                <img
                  src={targets[0]?.photoUrl || (typeof targetPhotoUrl === 'string' ? targetPhotoUrl : undefined)}
                  alt={targets[0]?.name || 'Prodejna'}
                  className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                />
                <span className="absolute bottom-1 right-1 rounded-md bg-black/70 backdrop-blur-xs px-1.5 py-0.5 text-[9px] font-bold text-white flex items-center gap-0.5">
                  <Maximize2 size={10} />
                  Prodejna
                </span>
              </button>
            ) : (
              <div className="h-16 w-24 sm:h-20 sm:w-32 rounded-2xl bg-sky-950/70 border border-sky-400/30 flex flex-col items-center justify-center text-center p-2 shrink-0">
                <Store size={22} className="text-sky-400 mb-1" />
                <span className="text-[10px] font-bold text-sky-300">Cíl navigace</span>
              </div>
            )}
            <div className="space-y-2 flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="rounded-xl bg-rose-500/20 p-2 text-rose-400 border border-rose-500/30">
                  <Store size={22} />
                </span>
                <span className="text-xs font-extrabold uppercase tracking-widest text-sky-400">
                  {targets.length > 1 ? `Cílové provozovny navigace (${targets.length} poboček)` : 'Cílová provozovna navigace'}
                </span>
              </div>
              {targets.length === 1 ? (
                <>
                  <h2 className="text-2xl font-black tracking-tight text-white md:text-3xl">
                    {targets[0].name}
                  </h2>
                  <p className="text-sm font-medium text-slate-300">
                    📍 {targets[0].address || `${targets[0].latitude.toFixed(5)}, ${targets[0].longitude.toFixed(5)}`}
                  </p>
                {targets[0].note && (
                  <div className="mt-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs text-slate-300">
                    <strong>Poznámka k příjezdu:</strong> {targets[0].note}
                  </div>
                )}
              </>
            ) : (
              <div className="grid gap-3 pt-2 sm:grid-cols-2">
                {targets.map((t, idx) => (
                  <div
                    key={t.id}
                    className="rounded-2xl border border-slate-800 bg-slate-900/90 p-3.5 space-y-2 backdrop-blur-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: t.color || '#2563eb' }} />
                      <h4 className="font-extrabold text-white text-sm">#{idx + 1} {t.name}</h4>
                    </div>
                    <p className="text-xs text-slate-300">📍 {t.address || 'Poloha na mapě'}</p>
                    {t.photoUrl ? (
                      <img
                        alt={t.name}
                        className="h-24 w-full rounded-xl border border-slate-700 object-cover"
                        src={t.photoUrl}
                      />
                    ) : null}
                    {t.note && (
                      <p className="text-[11px] text-slate-400 italic">“{t.note}”</p>
                    )}
                  </div>
                ))}
              </div>
            )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 backdrop-blur-xs min-w-[200px]">
              <div className="text-xs font-bold text-slate-400">Celkový počet bodů trasy</div>
              <div className="mt-1 text-2xl font-black text-white">{navigation.points.length} navigačních cedulí</div>

            </div>

            {offer.campaignStrategy?.dateFrom && offer.campaignStrategy?.dateTo ? (
              <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 backdrop-blur-xs min-w-[200px]">
                <div className="text-xs font-bold text-slate-400">Termín kampaně</div>
                <div className="mt-1 text-base font-black text-white">
                  {new Date(offer.campaignStrategy.dateFrom as string).toLocaleDateString('cs-CZ')} – {new Date(offer.campaignStrategy.dateTo as string).toLocaleDateString('cs-CZ')}
                </div>
                <div className="mt-1 text-xs text-emerald-400 font-semibold">
                  ⏱️ {Math.max(1, Math.round((new Date(offer.campaignStrategy.dateTo as string).getTime() - new Date(offer.campaignStrategy.dateFrom as string).getTime()) / 86400000))} dní kampaně
                </div>
              </div>
            ) : null}

            {effectiveProposalKey && showOfferPdf ? <a
              href={`/api/proposals/${encodeURIComponent(effectiveProposalKey)}/pdf`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2.5 rounded-2xl bg-sky-500 px-5 py-3.5 text-xs font-black text-slate-950 shadow-lg hover:bg-sky-400 transition cursor-pointer shrink-0"
            >
              <FileDown size={18} /> Stáhnout PDF nabídku
            </a> : null}

            {effectiveProposalKey && showInstallationSheet ? <a
              href={`/api/proposals/${encodeURIComponent(effectiveProposalKey)}/installation-sheet`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2.5 rounded-2xl border border-slate-700 bg-slate-900 px-4 py-3.5 text-xs font-bold text-slate-200 shadow-lg hover:bg-slate-800 transition cursor-pointer shrink-0"
              title="Stáhnout montážní protokol s GPS a sloupky VO pro instalační techniky"
            >
              <ClipboardList size={18} className="text-amber-400" /> Montážní list
            </a> : null}

            {(isInternalOfferPage && offer.id) || effectiveProposalKey ? (() => {
              const hasSubset = selectedPointIds.length > 0 && selectedPointIds.length < navigation.points.length;
              const baseExportUrl =
                isInternalOfferPage && offer.id
                  ? `/api/offers/${encodeURIComponent(offer.id)}/navigation-export-zip`
                  : `/api/proposals/${encodeURIComponent(effectiveProposalKey!)}/navigation-export-zip`;
              const exportHref = hasSubset
                ? `${baseExportUrl}?pointIds=${encodeURIComponent(selectedPointIds.join(','))}`
                : baseExportUrl;
              return (
                <a
                  href={exportHref}
                  className="inline-flex items-center gap-2.5 rounded-2xl border border-emerald-400/50 bg-emerald-600 px-4 py-3.5 text-xs font-black text-white shadow-lg hover:bg-emerald-500 transition cursor-pointer shrink-0"
                  title="Stáhnout ZIP balíček pro agenturu / klienta: vizualizace pojmenované P01, P02… + mapa pozic (PNG, PDF, KMZ, KML, GeoJSON, HTML) + Excel/CSV/JSON"
                >
                  <Package size={17} />
                  <span>
                    {hasSubset
                      ? `Export pro agenturu – vybrané (${selectedPointIds.length}) ZIP`
                      : 'Export pro agenturu (ZIP: fotky + mapa)'}
                  </span>
                </a>
              );
            })() : null}
          </div>
        </div>
      </div>

      {/* 🧭 Client Point Selection & Interactive Guide */}
      <div className="rounded-3xl border-2 border-emerald-300 bg-gradient-to-r from-emerald-50/95 via-white to-sky-50/90 p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-sm font-black text-lg">
              ✓
            </span>
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-black text-slate-950">
                  Vyberte si navigační body do nabídky podle svých představ
                </h3>
                <span className={`rounded-full font-black text-xs px-2.5 py-0.5 border ${
                  selectedPointIds.length === navigation.points.length
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                    : 'bg-amber-100 text-amber-900 border-amber-300'
                }`}>
                  Vybráno: {selectedPointIds.length} z {navigation.points.length} bodů
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-700 leading-relaxed max-w-4xl">
                Nemusíte realizovat celou navrženou síť. Níže na mapě a v seznamu můžete u každého navigačního bodu kliknout na tlačítko <strong>„+ Vybrat do nabídky“</strong> nebo <strong>„✓ Vybráno v nabídce“</strong> a zvolit si pouze ty pozice, které vám vyhovují. Rozpočet a celková cena se automaticky přizpůsobí vašemu výběru.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-emerald-200/70 pt-3">
            <button
              type="button"
              disabled={selectionSubmitted}
              onClick={() => setSelectedPointIds([])}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-black text-slate-800 hover:bg-slate-100 transition shadow-2xs cursor-pointer disabled:opacity-50"
              title="Vynulovat a začít od 0 Kč – vyberete si jen to, co opravdu chcete"
            >
              0️⃣ Začít od 0 a naklikat si sám
            </button>
            <button
              type="button"
              disabled={selectionSubmitted}
              onClick={() => {
                const keyCount = Math.min(3, navigation.points.length);
                setSelectedPointIds(navigation.points.slice(0, keyCount).map((p) => p.id));
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 px-3.5 py-2 text-xs font-black text-sky-900 hover:bg-sky-100 transition shadow-2xs cursor-pointer disabled:opacity-50"
              title="Předvybrat 3 klíčové příjezdové body"
            >
              🎯 Základní trasa (3 body)
            </button>
            <button
              type="button"
              disabled={selectionSubmitted}
              onClick={() => setSelectedPointIds(navigation.points.map((p) => p.id))}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100/70 transition shadow-2xs cursor-pointer disabled:opacity-50"
            >
              ✓ Označit všech {navigation.points.length} bodů
            </button>
            <button
              type="button"
              disabled={selectionSubmitted}
              onClick={() => setSelectedPointIds([])}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition shadow-2xs cursor-pointer disabled:opacity-50"
            >
              Zrušit výběr
            </button>
            <a
              href="#nav-points-section"
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-700 transition shadow-xs cursor-pointer"
            >
              <Compass size={14} /> Přejít na výběr bodů
            </a>
          </div>
        </div>
      </div>


      {/* Branch Filter Tabs if multiple targets */}
      {targets.length > 1 && (
        <div className="flex items-center gap-2 flex-wrap bg-slate-100/90 border border-slate-200 p-2.5 rounded-2xl shadow-2xs">
          <span className="text-xs font-extrabold text-slate-700 px-2 flex items-center gap-1.5">
            <Store size={15} className="text-sky-700" /> Zobrazit body pro pobočku:
          </span>
          <button
            type="button"
            onClick={() => setActiveBranchFilter('ALL')}
            className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${
              activeBranchFilter === 'ALL'
                ? 'bg-sky-600 text-white shadow-xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            Všechny provozovny ({navigation.points.length})
          </button>
          {targets.map((t, tIdx) => {
            const count = navigation.points.filter((p) => {
              const ptId = (p as unknown as Record<string, unknown>).targetId || targets[0].id;
              return ptId === t.id;
            }).length;
            const isActive = activeBranchFilter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveBranchFilter(t.id)}
                style={{ borderColor: isActive ? t.color || '#be123c' : undefined }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition border cursor-pointer ${
                  isActive
                    ? 'bg-white text-slate-900 shadow-xs border-2'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: t.color || (tIdx === 0 ? '#be123c' : '#2563eb') }} />
                <span>#{tIdx + 1} {t.name}</span>
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-700 font-black">
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main Interactive Google Map & Detail Panel */}
      <div id="nav-points-section" className="scroll-mt-6 grid gap-6 xl:grid-cols-[440px_1fr] items-start">
        {/* Interactive Map (Compact Sticky Sidebar) */}
        <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm space-y-3 xl:sticky xl:top-4 z-10">
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 pt-1">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Compass size={18} className="text-sky-600" /> Trasa navigace
            </h3>
            <span className="text-xs font-semibold text-slate-500">
              {displayedPoints.length} bodů v zobrazení
            </span>
          </div>

          {/* AI Route & Direction Verification Toolbar for Internal Staff */}
          {isInternalOfferPage && (
            <div className="rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50/80 via-sky-50/60 to-blue-50/80 p-3 space-y-2">
              {(() => {
                const pointsWithRoutes = displayedPoints.filter((p) => {
                  const pObj = p as unknown as Record<string, unknown>;
                  return Boolean(pObj.routePolyline && pObj.arrowDirectionEnum);
                }).length;
                const allRoutesVerified = pointsWithRoutes === displayedPoints.length && displayedPoints.length > 0;
                return (
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 text-indigo-950">
                      <Sparkles size={16} className="text-indigo-600 shrink-0" />
                      <div>
                        <span className="font-bold">AI Kontrola tras a směrových rčení:</span>{' '}
                        {allRoutesVerified ? (
                          <span className="text-emerald-800 font-semibold">
                            ✓ Všech {pointsWithRoutes} bodů má ověřenou jízdní trasu a šipku.
                          </span>
                        ) : (
                          <span className="text-amber-800 font-semibold">
                            {pointsWithRoutes} z {displayedPoints.length} bodů má vypočtenou trasu.
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={runningAiCheck}
                        onClick={() => void handleRunAiCheck()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-3 py-1.5 text-xs font-bold text-indigo-900 shadow-2xs hover:bg-indigo-50 transition cursor-pointer disabled:opacity-50"
                        title="AI přepočte reálné trasy a směrové šipky podle jízdy k prodejně"
                      >
                        <RefreshCw size={13} className={runningAiCheck ? 'animate-spin text-indigo-600' : ''} />
                        <span>{runningAiCheck ? 'AI kontroluje...' : allRoutesVerified ? 'Znovu prověřit' : '✨ AI kontrola'}</span>
                      </button>
                      <a
                        href={`/offers/${offer.id}/navigation/edit`}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
                      >
                        Editor
                      </a>
                    </div>
                  </div>
                );
              })()}

              {aiCheckMessage && (
                <div
                  className={`rounded-xl px-3 py-2 text-xs font-medium border ${
                    aiCheckSeverity === 'success'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : aiCheckSeverity === 'warning'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-rose-200 bg-rose-50 text-rose-900'
                  }`}
                >
                  {aiCheckMessage}
                </div>
              )}
            </div>
          )}

          <GoogleNavigationOfferMap
            compact={true}
            readOnly
            target={target}
            targets={targets.map((t) => ({
              id: t.id,
              latitude: t.latitude,
              longitude: t.longitude,
              label: t.name,
              address: t.address,
              color: t.color,
            }))}
            points={displayedPoints.map((p) => {
              const pObj = p as unknown as Record<string, unknown>;
              return {
                id: p.id,
                label: p.label,
                latitude: p.latitude,
                longitude: p.longitude,
                arrowDirectionEnum: typeof pObj.arrowDirectionEnum === 'string' ? pObj.arrowDirectionEnum : undefined,
                pillarNumber: typeof pObj.pillarNumber === 'string' ? pObj.pillarNumber : undefined,
                pillarType: typeof pObj.pillarType === 'string' ? pObj.pillarType : undefined,
                routePolyline: typeof pObj.routePolyline === 'string' ? pObj.routePolyline : undefined,
                calculatedDistanceMeters: typeof pObj.calculatedDistanceMeters === 'number' ? pObj.calculatedDistanceMeters : undefined,
                targetId: typeof pObj.targetId === 'string' ? pObj.targetId : undefined,
                targetLatitude: typeof pObj.targetLatitude === 'number' ? pObj.targetLatitude : undefined,
                targetLongitude: typeof pObj.targetLongitude === 'number' ? pObj.targetLongitude : undefined,
                color: typeof pObj.color === 'string' ? pObj.color : undefined,
                navigationType: p.navigationType,
              };
            })}
            mode="point"
            selectedPointId={selectedPointId}
            selectedPointIds={selectedPointIds}
            onPointClick={(id) => {
              setSelectedPointId(id);
              const el = document.getElementById(`nav-point-card-${id}`);
              if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
              }
            }}
            onTargetSelect={() => {}}
            onPointMove={() => {}}
            onMapClick={() => {}}
          />
        </div>

        {/* Navigation Points Selector List & Selected Detail */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Navigační body {targets.length > 1 && activeBranchFilter !== 'ALL' ? `pro pobočku (${displayedPoints.length})` : `v nabídce (${navigation.points.length})`}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Vybrané body jsou zobrazeny s velkou fotodokumentací a směrovými rčeními.
              </p>
            </div>
            <span className={`text-xs font-bold px-3 py-1.5 rounded-xl border ${
              selectedPointIds.length === navigation.points.length
                ? 'text-emerald-800 bg-emerald-100 border-emerald-300'
                : 'text-amber-800 bg-amber-100 border-amber-300'
            }`}>
              Vybráno: {selectedPointIds.length} / {navigation.points.length} bodů
            </span>
          </div>

          <div className="space-y-4 max-h-[860px] overflow-y-auto pr-1 sm:pr-2">
            {displayedPoints.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-slate-500">
                <p className="text-sm font-semibold">Pro tuto pobočku zatím nejsou navrženy žádné navigační body.</p>
              </div>
            ) : (
              displayedPoints.map((point, index) => {
              const isSelected = selectedPointIds.includes(point.id);
              const isFocused = selectedPointId === point.id;
              const pObj = point as unknown as Record<string, unknown>;
              const pointCalc = calculateNavigationPointPrice(point, selectedDuration);
              const activePhoto = (typeof pObj.visualizedPhotoUrl === 'string' && pObj.visualizedPhotoUrl)
                ? pObj.visualizedPhotoUrl
                : (typeof pObj.sitePhotoUrl === 'string' && pObj.sitePhotoUrl ? pObj.sitePhotoUrl : null);

              if (isSelected) {
                // ==========================================
                // ENLARGED SELECTED NAVIGATION POINT CARD
                // ==========================================
                return (
                  <article
                    id={`nav-point-card-${point.id}`}
                    key={point.id}
                    onClick={() => setSelectedPointId(point.id)}
                    className={`cursor-pointer rounded-3xl border-2 transition-all duration-300 p-4 sm:p-5 relative overflow-hidden ${
                      isFocused
                        ? 'border-amber-500 bg-gradient-to-br from-amber-50/70 via-white to-amber-50/30 shadow-xl ring-4 ring-amber-400/40'
                        : 'border-emerald-500/80 bg-white ring-2 ring-emerald-500/15 shadow-md hover:shadow-lg'
                    }`}
                  >
                    {/* Header: Title, numbering, badges, and pricing */}
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl font-mono text-xs font-black shadow-xs ${
                          isFocused ? 'bg-amber-500 text-white' : 'bg-emerald-600 text-white'
                        }`}>
                          #{index + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-black text-slate-900 text-base sm:text-lg break-words">
                              {formatNavigationPointDesignation(getPointWithDistanceOverride(pObj), index, { audience }).fullTitle}
                            </h4>
                            {(() => {
                              const vis = getPointPinVisual({
                                color: typeof pObj.color === 'string' ? pObj.color : undefined,
                                navigationType: point.navigationType,
                              });
                              return (
                                <span
                                  className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold border shadow-2xs"
                                  style={{
                                    backgroundColor: `${vis.color}15`,
                                    borderColor: `${vis.color}45`,
                                    color: vis.color,
                                  }}
                                >
                                  <span>{vis.icon}</span>
                                  <span>{vis.label}</span>
                                </span>
                              );
                            })()}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 mt-1">
                            <span className="text-xs font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200">
                              {point.variant ? `Formát: ${point.variant}` : point.navigationType}
                            </span>
                            {Boolean(pObj.pillarNumber) && (
                              <span className="text-xs font-bold text-amber-900 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-200">
                                📍 Sloup VO č. {String(pObj.pillarNumber)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col sm:items-end gap-1.5 shrink-0 w-full sm:w-auto">
                        {pointCalc.monthlyRate > 0 && (
                          <div className="text-left sm:text-right">
                            <div className="text-base font-black text-slate-900 tabular-nums">
                              {money(pointCalc.monthlyRate)} <span className="text-xs font-medium text-slate-500">/ měs.</span>
                            </div>
                            <div className="text-[11px] font-bold text-emerald-800 bg-emerald-100/90 px-2 py-0.5 rounded-md inline-block">
                              jen cca {money(Math.round(pointCalc.monthlyRate / 30))} / den
                            </div>
                            {pointCalc.oneOffTotal > 0 && (
                              <div className="text-[11px] font-bold text-slate-600 mt-0.5">
                                Realizace na klíč: <span className="text-slate-900 font-black">{money(pointCalc.oneOffTotal)}</span>
                              </div>
                            )}
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={selectionSubmitted}
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePointSelection(point.id);
                          }}
                          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-70 w-full sm:w-auto bg-emerald-600 text-white shadow-xs hover:bg-emerald-700"
                        >
                          ✓ Vybráno v nabídce
                        </button>
                      </div>
                    </div>

                    {/* ENLARGED PHOTO & VISUALIZER */}
                    {activePhoto ? (
                      <div
                        className="mt-3.5 overflow-hidden rounded-2xl border border-slate-200 cursor-zoom-in relative group aspect-16/10 sm:h-72 w-full bg-slate-100 shadow-inner"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveLightboxImage(toPhotoFullUrl(String(activePhoto)));
                        }}
                      >
                        <img
                          src={toPhotoThumbnailUrl(String(activePhoto))}
                          alt={`Fotografie a vizualizace nosiče – ${point.label}`}
                          loading="lazy"
                          className="h-full w-full object-cover group-hover:scale-105 transition duration-500"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-transparent to-slate-950/20 opacity-60 group-hover:opacity-40 transition" />

                        {/* Top photo bar */}
                        <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none">
                          <span className="inline-flex items-center gap-1.5 rounded-xl bg-slate-950/80 backdrop-blur-md px-3 py-1.5 text-xs font-black text-white shadow-md">
                            <span>#{index + 1}</span>
                            <span className="text-slate-400">·</span>
                            <span>{point.variant || 'Nosič D-FLEX'}</span>
                          </span>

                          {Boolean(point.latitude && point.longitude) && (
                            <a
                              href={`https://www.google.com/maps?q=&layer=c&cbll=${point.latitude},${point.longitude}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-xl bg-slate-950/80 backdrop-blur-md px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-600 transition shadow-md"
                              title="Otevřít 360° Google Street View v novém okně"
                            >
                              <Eye size={13} className="text-sky-400" />
                              <span>Street View ↗</span>
                            </a>
                          )}
                        </div>

                        {/* Bottom photo bar */}
                        <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
                          <div className="pointer-events-auto flex items-center gap-2">
                            <ArrowBadge arrowEnum={typeof pObj.arrowDirectionEnum === 'string' ? pObj.arrowDirectionEnum : undefined} size="lg" />
                            <span className="inline-flex items-center gap-1 rounded-xl bg-slate-950/85 backdrop-blur-md px-3 py-1.5 text-xs font-black text-white shadow-md">
                              <Compass size={14} className="text-sky-400" />
                              {formatDistanceBadge(getPointWithDistanceOverride(pObj), { audience })}
                            </span>
                          </div>

                          <span className="inline-flex items-center gap-1 rounded-xl bg-black/60 backdrop-blur-md px-3 py-1.5 text-xs font-bold text-white opacity-0 group-hover:opacity-100 transition shadow-md">
                            🔍 Zvětšit snímek
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3.5 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-slate-500">
                        <p className="text-xs font-semibold">Fotografie umístění a vizualizace nosiče se připravuje naším týmem.</p>
                      </div>
                    )}

                    {/* Metadata Details Row */}
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                      <ArrowBadge arrowEnum={typeof pObj.arrowDirectionEnum === 'string' ? pObj.arrowDirectionEnum : undefined} />

                      <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-xs font-bold text-slate-700 border border-slate-200">
                        <Compass size={13} className="text-sky-600" />
                        {formatDistanceBadge(getPointWithDistanceOverride(pObj), { audience })}
                      </span>

                      {Boolean(pObj.pillarNumber) && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-xs font-bold text-amber-800 border border-amber-200">
                          📍 Sloup VO č. {String(pObj.pillarNumber)}
                        </span>
                      )}

                      {targets.length > 1 && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2 py-1 text-xs font-bold text-sky-900 border border-sky-200 truncate max-w-full">
                          🎯 Směr: {targets.find((t) => t.id === ((pObj.targetId as string) || targets[0].id))?.name || 'Prodejna'}
                        </span>
                      )}

                      {Boolean(point.latitude && point.longitude) && (
                        <a
                          href={`https://www.google.com/maps?q=&layer=c&cbll=${point.latitude},${point.longitude}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2 py-1 text-xs font-bold text-sky-700 border border-sky-200 hover:bg-sky-100 hover:text-sky-900 transition"
                          title="Otevřít 360° Google Street View v novém okně"
                        >
                          <Eye size={12} className="text-sky-600" />
                          <span>Street View ↗</span>
                        </a>
                      )}
                    </div>

                    {/* Address & Client Notes */}
                    {point.address && cleanDisplayAddress(point.address) && (
                      <div className="mt-2 text-xs font-medium text-slate-600">
                        📍 {cleanDisplayAddress(point.address)}
                      </div>
                    )}

                    {point.clientNote && formatNavigationClientNote(point.clientNote) && (
                      <p className="mt-2 rounded-xl bg-slate-50 p-2.5 text-xs text-slate-700 border border-slate-200/80 leading-relaxed">
                        {formatNavigationClientNote(point.clientNote)}
                      </p>
                    )}
                  </article>
                );
              }

              // ==========================================
              // COMPACT UNSELECTED NAVIGATION POINT CARD
              // ==========================================
              return (
                <article
                  id={`nav-point-card-${point.id}`}
                  key={point.id}
                  onClick={() => setSelectedPointId(point.id)}
                  className={`cursor-pointer rounded-2xl border p-4 transition-all duration-300 ${
                    isFocused
                      ? 'border-amber-500 bg-amber-50/70 shadow-lg ring-4 ring-amber-400/40'
                      : 'border-slate-200 bg-slate-50/80 opacity-75 hover:opacity-100 hover:bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl font-mono text-xs font-black ${
                        isFocused ? 'bg-amber-500 text-white' : 'bg-slate-200 text-slate-700'
                      }`}>
                        #{index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-bold text-slate-900 text-sm break-words">
                            {formatNavigationPointDesignation(getPointWithDistanceOverride(pObj), index, { audience }).fullTitle}
                          </h4>
                          {(() => {
                            const vis = getPointPinVisual({
                              color: typeof pObj.color === 'string' ? pObj.color : undefined,
                              navigationType: point.navigationType,
                            });
                            return (
                              <span
                                className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold border shadow-2xs"
                                style={{
                                  backgroundColor: `${vis.color}15`,
                                  borderColor: `${vis.color}45`,
                                  color: vis.color,
                                }}
                              >
                                <span>{vis.icon}</span>
                                <span>{vis.label}</span>
                              </span>
                            );
                          })()}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5 break-words">
                          {point.variant ? `Rozměr / varianta: ${point.variant}` : point.navigationType}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col sm:items-end gap-1.5 shrink-0 w-full sm:w-auto">
                      {pointCalc.monthlyRate > 0 && (
                        <div className="text-left sm:text-right">
                          <div className="text-xs font-black text-slate-900 tabular-nums">
                            {money(pointCalc.monthlyRate)} <span className="text-[10px] font-medium text-slate-500">/ měs.</span>
                          </div>
                          <div className="text-[10px] font-bold text-slate-500">
                            cca {money(Math.round(pointCalc.monthlyRate / 30))} / den
                          </div>
                          {pointCalc.oneOffTotal > 0 && (
                            <div className="text-[10px] font-medium text-slate-500 mt-0.5">
                              Realizace: <span className="text-slate-700 font-bold">{money(pointCalc.oneOffTotal)}</span>
                            </div>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={selectionSubmitted}
                        onClick={(e) => {
                          e.stopPropagation();
                          togglePointSelection(point.id);
                        }}
                        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-black transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-70 w-full sm:w-auto bg-sky-600 text-white shadow-xs hover:bg-sky-700"
                      >
                        + Vybrat do nabídky
                      </button>
                    </div>
                  </div>

                  {/* Metadata Row */}
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                    <ArrowBadge arrowEnum={typeof pObj.arrowDirectionEnum === 'string' ? pObj.arrowDirectionEnum : undefined} />

                    <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-xs font-bold text-slate-700 border border-slate-200">
                      <Compass size={13} className="text-sky-600" />
                      {formatDistanceBadge(getPointWithDistanceOverride(pObj), { audience })}
                    </span>

                    {Boolean(pObj.pillarNumber) && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-xs font-bold text-amber-800 border border-amber-200">
                        📍 Sloup {String(pObj.pillarNumber)}
                      </span>
                    )}

                    {targets.length > 1 && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2 py-1 text-xs font-bold text-sky-900 border border-sky-200 truncate max-w-full">
                        🎯 Směr: {targets.find((t) => t.id === ((pObj.targetId as string) || targets[0].id))?.name || 'Prodejna'}
                      </span>
                    )}

                    {Boolean(point.latitude && point.longitude) && (
                      <a
                        href={`https://www.google.com/maps?q=&layer=c&cbll=${point.latitude},${point.longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2 py-1 text-xs font-bold text-sky-700 border border-sky-200 hover:bg-sky-100 hover:text-sky-900 transition"
                        title="Otevřít 360° Google Street View v novém okně"
                      >
                        <Eye size={12} className="text-sky-600" />
                        <span>Street View ↗</span>
                      </a>
                    )}
                  </div>

                  {point.address && cleanDisplayAddress(point.address) && (
                    <div className="mt-2 text-xs font-medium text-slate-600">
                      📍 {cleanDisplayAddress(point.address)}
                    </div>
                  )}

                  {activePhoto && (
                    <div
                      className="mt-2.5 overflow-hidden rounded-xl border border-slate-200 cursor-zoom-in relative group"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveLightboxImage(toPhotoFullUrl(String(activePhoto)));
                      }}
                    >
                      <img
                        src={toPhotoThumbnailUrl(String(activePhoto))}
                        alt={`Fotografie – ${point.label}`}
                        loading="lazy"
                        className="h-32 w-full object-cover group-hover:scale-105 transition duration-300"
                      />
                    </div>
                  )}
                </article>
              );
            }))}
          </div>
        </div>
      </div>

      {/* ⭐ DEDICATED SHOWCASE: VYBRANÉ NAVIGAČNÍ BODY V NABÍDCE */}
      {activePoints.length > 0 && (
        <section className="mt-8 rounded-3xl border-2 border-emerald-300/80 bg-gradient-to-b from-emerald-50/60 via-white to-sky-50/30 p-6 sm:p-8 shadow-sm space-y-6" aria-labelledby="selected-navigation-showcase">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-emerald-200/80 pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-xl bg-emerald-600 text-white text-sm font-black shadow-xs">
                  ⭐
                </span>
                <h3 id="selected-navigation-showcase" className="text-xl sm:text-2xl font-black text-slate-950">
                  Vaše vybrané navigační body v nabídce ({activePoints.length})
                </h3>
              </div>
              <p className="text-xs sm:text-sm text-slate-600">
                Detailní vizuální přehled schválených navigačních cedulí na trase k provozovně včetně velkých fotografií umístění a směrových šipek.
              </p>
            </div>
            <a
              href="#nav-points-section"
              className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-sky-700 transition"
            >
              <Compass size={14} /> Zobrazit na mapě trasy ↑
            </a>
          </div>

          <div className="grid gap-6 sm:grid-cols-2">
            {activePoints.map((point, actIdx) => {
              const pObj = point as unknown as Record<string, unknown>;
              const pointIndex = navigation.points.findIndex((p) => p.id === point.id);
              const effectiveIndex = pointIndex >= 0 ? pointIndex : actIdx;
              const desig = formatNavigationPointDesignation(getPointWithDistanceOverride(pObj), effectiveIndex, { audience });
              const pointCalc = calculateNavigationPointPrice(point, selectedDuration);
              const activePhoto = (typeof pObj.visualizedPhotoUrl === 'string' && pObj.visualizedPhotoUrl)
                ? pObj.visualizedPhotoUrl
                : (typeof pObj.sitePhotoUrl === 'string' && pObj.sitePhotoUrl ? pObj.sitePhotoUrl : null);

              return (
                <article
                  key={`showcase-${point.id}`}
                  className="rounded-2xl border-2 border-emerald-400 bg-white p-5 shadow-md flex flex-col justify-between space-y-4 hover:shadow-lg transition-all"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white font-mono text-sm font-black shadow-xs">
                          #{effectiveIndex + 1}
                        </span>
                        <div>
                          <h4 className="text-base font-black text-slate-900 leading-tight">
                            {desig.fullTitle}
                          </h4>
                          <p className="text-xs text-slate-500 mt-0.5 font-medium">
                            {point.variant ? `Formát: ${point.variant}` : point.navigationType}
                          </p>
                        </div>
                      </div>

                      {pointCalc.monthlyRate > 0 && (
                        <div className="text-right shrink-0">
                          <span className="text-sm font-black text-slate-900">
                            {money(pointCalc.monthlyRate)} <span className="text-[10px] font-medium text-slate-500">/ měs.</span>
                          </span>
                          <div className="text-[10px] font-bold text-emerald-700">
                            jen cca {money(Math.round(pointCalc.monthlyRate / 30))} / den
                          </div>
                          {pointCalc.oneOffTotal > 0 && (
                            <div className="text-[10px] font-bold text-slate-600 mt-0.5">
                              Realizace na klíč: <span className="text-slate-900 font-black">{money(pointCalc.oneOffTotal)}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Big Showcase Photo */}
                    <div
                      className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100 cursor-zoom-in relative group aspect-16/10 sm:h-64 w-full"
                      onClick={() => activePhoto && setActiveLightboxImage(toPhotoFullUrl(String(activePhoto)))}
                    >
                      {activePhoto ? (
                        <>
                          <img
                            src={toPhotoThumbnailUrl(String(activePhoto))}
                            alt={`Fotografie nosiče – ${point.label}`}
                            loading="lazy"
                            className="h-full w-full object-cover group-hover:scale-105 transition duration-500"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/60 via-transparent to-transparent opacity-60 group-hover:opacity-40 transition" />
                          <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between text-white text-xs font-bold pointer-events-none">
                            <span className="bg-black/60 backdrop-blur-md px-2.5 py-1 rounded-lg">
                              {formatDistanceBadge(getPointWithDistanceOverride(pObj), { audience })}
                            </span>
                            <span className="bg-emerald-600/90 backdrop-blur-md px-2.5 py-1 rounded-lg flex items-center gap-1">
                              ✓ Zařazeno v trase
                            </span>
                          </div>
                        </>
                      ) : (
                        <div className="h-full flex flex-col items-center justify-center p-6 text-center text-slate-400 space-y-1">
                          <Compass size={28} className="text-slate-300" />
                          <span className="text-xs font-semibold text-slate-600">Terénní fotografie se připravuje</span>
                        </div>
                      )}
                    </div>

                    {/* Direction Badge and Pillar Information */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <ArrowBadge arrowEnum={typeof pObj.arrowDirectionEnum === 'string' ? pObj.arrowDirectionEnum : undefined} size="lg" />

                      <span className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-900 border border-sky-200">
                        <Compass size={13} className="text-sky-600" />
                        {formatDistanceBadge(getPointWithDistanceOverride(pObj), { audience })}
                      </span>

                      {Boolean(pObj.pillarNumber) && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800 border border-amber-200">
                          📍 Sloup VO č. {String(pObj.pillarNumber)}
                        </span>
                      )}
                    </div>

                    {point.address && cleanDisplayAddress(point.address) && (
                      <p className="text-xs text-slate-600 font-medium">
                        📍 {cleanDisplayAddress(point.address)}
                      </p>
                    )}

                    {point.clientNote && formatNavigationClientNote(point.clientNote) && (
                      <p className="text-xs rounded-xl bg-slate-50 p-2.5 text-slate-700 border border-slate-200/80 leading-relaxed">
                        {formatNavigationClientNote(point.clientNote)}
                      </p>
                    )}
                  </div>

                  <div className="border-t border-slate-100 pt-3 flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPointId(point.id);
                        const el = document.getElementById(`nav-point-card-${point.id}`);
                        if (el) {
                          el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                        } else {
                          const mapEl = document.getElementById('nav-points-section');
                          if (mapEl) mapEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                      }}
                      className="inline-flex items-center gap-1.5 text-sky-700 hover:text-sky-900 font-bold cursor-pointer"
                    >
                      <Compass size={13} />
                      <span>Zvýraznit na mapě</span>
                    </button>

                    {Boolean(point.latitude && point.longitude) && (
                      <a
                        href={`https://www.google.com/maps?q=&layer=c&cbll=${point.latitude},${point.longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-bold"
                      >
                        <Eye size={12} className="text-sky-600" />
                        <span>Street View ↗</span>
                      </a>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {!isLocationSelectionPhase ? (
        activePoints.length === 0 ? (
          <section className="overflow-hidden rounded-3xl border-2 border-dashed border-sky-300 bg-gradient-to-br from-sky-50/60 via-white to-emerald-50/40 p-8 sm:p-10 text-center shadow-xs space-y-4" aria-labelledby="navigation-pricing-heading">
            <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-sky-100 text-sky-700 font-black text-2xl shadow-inner">
              🧭
            </div>
            <div className="space-y-1.5 max-w-xl mx-auto">
              <h2 className="text-xl sm:text-2xl font-black text-slate-950" id="navigation-pricing-heading">
                Máte zvolený start od 0 bodů (rozpočet 0 Kč)
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Tento režim vám dává plnou kontrolu. Vyberte si výše na mapě nebo v kartách navigační body, které chcete do trasy k provozovně zařadit. Cenová kalkulace se vám okamžitě živě spočítá.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  const keyCount = Math.min(3, navigation.points.length);
                  setSelectedPointIds(navigation.points.slice(0, keyCount).map((p) => p.id));
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-3 text-xs sm:text-sm font-bold text-white shadow-md hover:bg-sky-500 transition cursor-pointer"
              >
                🎯 Zvolit základní trasu (3 body)
              </button>
              <button
                type="button"
                onClick={() => setSelectedPointIds(navigation.points.map((p) => p.id))}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-xs sm:text-sm font-bold text-slate-800 shadow-xs hover:bg-slate-50 transition cursor-pointer"
              >
                ✓ Označit všech {navigation.points.length} bodů
              </button>
            </div>
          </section>
        ) : (
        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm" aria-labelledby="navigation-pricing-heading">
          <div className="border-b border-slate-200 bg-slate-950 px-6 py-5 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-sky-400">Položkový rozpočet</p>
              <h2 className="mt-1 text-xl font-black" id="navigation-pricing-heading">Kompletní cenová nabídka</h2>
              <p className="mt-1 text-sm text-slate-300">Přehled ceny a vzdáleností vybraných navigačních bodů ({activePoints.length} z {navigation.points.length}).</p>
            </div>
            <div className="rounded-2xl bg-slate-900 border border-slate-800 px-4 py-2.5 sm:text-right shrink-0">
              <p className="text-[10px] text-slate-400 uppercase tracking-wider font-extrabold">Živý přepočet: {activePoints.length} z {navigation.points.length} bodů · {durationOption.shortLabel}</p>
              <p className="text-xl font-black text-emerald-400">{money(totalWithTax)} <span className="text-xs text-slate-300 font-normal">s DPH</span></p>
              <p className="text-[11px] font-bold text-sky-400 mt-0.5">
                jen cca {money(Math.round(priceTotals.monthlyRate / 30))} / den ({money(priceTotals.monthlyRate)}/měs.)
              </p>
            </div>
          </div>


          {/* Duration Selector Bar */}
          <div className="bg-slate-900 border-b border-slate-800 px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 text-white">
            <div className="flex items-center gap-2">
              <Calendar size={15} className="text-sky-400" />
              <span className="text-xs font-bold text-slate-300">Doba pronájmu:</span>
              <span className="text-xs font-black text-sky-300">{durationOption.label}</span>
              <span className="text-[11px] text-slate-400 hidden sm:inline">
                · Kliknutím přepnete cenovou kalkulaci pro různé délky kampaně
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
              {RENTAL_DURATION_OPTIONS.map((opt) => {
                const isActive = selectedDuration === opt.months;
                return (
                  <button
                    key={opt.months}
                    type="button"
                    onClick={() => setSelectedDuration(opt.months)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                      isActive
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800/70'
                    }`}
                  >
                    <span>{opt.shortLabel}</span>
                    {opt.badge && (
                      <span
                        className={`text-[9px] px-1.5 py-0.2 rounded font-black uppercase tracking-wider ${
                          isActive ? 'bg-sky-700 text-white' : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {opt.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[1050px] w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Označení bodu & Nosič</th>
                  <th className="px-3 py-3">Vzdálenost do cíle</th>
                  <th className="px-3 py-3 text-right">Počet</th>
                  <th className="px-3 py-3 text-right">Pronájem ({durationOption.shortLabel})</th>
                  <th className="px-3 py-3 text-right">Výroba rámu</th>
                  <th className="px-3 py-3 text-right">Výroba plochy</th>
                  <th className="px-3 py-3 text-right">Montáž</th>
                  <th className="px-3 py-3 text-right">Demontáž</th>
                  <th className="px-5 py-3 text-right">Celkem bez DPH</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {priceRows.map(({ point, quantity, rental, monthlyRate, frame, production, installation, removal, subtotal }) => {
                  const pObj = point as unknown as Record<string, unknown>;
                  const effectivePoint = getPointWithDistanceOverride(pObj);
                  const editState = distanceEdits[point.id] || { value: '', unit: 'METERS' as const, source: 'CALCULATED' as const };
                  const pointIndex = activePoints.indexOf(point);
                  const desig = formatNavigationPointDesignation(effectivePoint, pointIndex >= 0 ? pointIndex : 0, { audience });
                  const rawCalcMeters = typeof pObj.calculatedDistanceMeters === 'number' ? pObj.calculatedDistanceMeters : null;
                  return (
                    <tr key={point.id}>
                      <td className="px-5 py-4">
                        <p className="font-bold text-slate-900">{desig.fullTitle}</p>
                        <p className="mt-1 text-xs text-slate-500">{point.navigationType}{point.variant ? ` · ${point.variant}` : ''}</p>
                      </td>
                      <td className="px-3 py-4">
                        <div className="space-y-1.5">
                          <span className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-extrabold border ${
                            desig.isDistanceConfirmed
                              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                              : 'bg-sky-50 text-sky-900 border-sky-200'
                          }`}>
                            <Compass size={13} className={desig.isDistanceConfirmed ? 'text-emerald-600' : 'text-sky-600'} />
                            {formatDistanceBadge(effectivePoint, { audience })}
                          </span>
                          {isInternalOfferPage && !desig.isDistanceConfirmed && rawCalcMeters && rawCalcMeters > 0 && (
                            <div>
                              <button
                                type="button"
                                disabled={editState.saving}
                                onClick={() => void confirmCalculatedDistance(point.id, rawCalcMeters)}
                                className="rounded-lg bg-emerald-600 px-2 py-0.5 text-[10px] font-black text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                              >
                                ✓ Potvrdit pro klienta ({desig.calculatedDistance})
                              </button>
                            </div>
                          )}
                          {isInternalOfferPage && (
                            <div className="flex items-center gap-1 pt-0.5">
                              <input
                                type="text"
                                inputMode="decimal"
                                placeholder="Ručně (např. 350)"
                                className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-bold text-slate-900 focus:border-sky-500 focus:outline-hidden"
                                value={editState.value}
                                onChange={(e) =>
                                  setDistanceEdits((prev) => ({
                                    ...prev,
                                    [point.id]: {
                                      ...editState,
                                      value: e.target.value,
                                      source: e.target.value.trim() ? 'MANUAL' : 'CALCULATED',
                                      saved: false,
                                    },
                                  }))
                                }
                              />
                              <select
                                className="rounded-lg border border-slate-300 bg-white px-1.5 py-1 text-xs font-bold text-slate-800"
                                value={editState.unit}
                                onChange={(e) =>
                                  setDistanceEdits((prev) => ({
                                    ...prev,
                                    [point.id]: {
                                      ...editState,
                                      unit: e.target.value as 'METERS' | 'KILOMETERS',
                                      source: editState.value.trim() ? 'MANUAL' : editState.source,
                                      saved: false,
                                    },
                                  }))
                                }
                              >
                                <option value="METERS">m</option>
                                <option value="KILOMETERS">km</option>
                              </select>
                              <button
                                type="button"
                                disabled={editState.saving}
                                onClick={() => void saveInlineDistance(point.id)}
                                className="rounded-lg bg-sky-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
                              >
                                {editState.saving ? '…' : editState.saved ? '✓' : 'Uložit'}
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-4 text-right font-semibold text-slate-700">{quantity.toLocaleString('cs-CZ')} ks</td>
                      <td className="px-3 py-4 text-right text-slate-700">
                        <div className="font-bold">{money(rental)}</div>
                        <div className="text-[10px] text-sky-700 font-semibold">{money(monthlyRate)}/měs</div>
                      </td>
                      <td className="px-3 py-4 text-right text-slate-700">{money(frame)}</td>
                      <td className="px-3 py-4 text-right text-slate-700">{money(production)}</td>
                      <td className="px-3 py-4 text-right text-slate-700">{money(installation)}</td>
                      <td className="px-3 py-4 text-right text-slate-700">{money(removal)}</td>
                      <td className="px-5 py-4 text-right font-black text-slate-950">{money(subtotal)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="grid gap-5 border-t border-slate-200 bg-slate-50 p-6 lg:grid-cols-[1fr_340px]">
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div className="rounded-xl bg-white p-3 border">
                <dt className="text-slate-500 text-xs">Pronájem nosičů ({durationOption.shortLabel})</dt>
                <dd className="mt-1 font-bold text-slate-900">
                  {money(priceTotals.rental)}{' '}
                  <span className="text-[10px] text-sky-700 font-normal">
                    ({money(priceTotals.monthlyRate)}/měs)
                  </span>
                </dd>
              </div>
              <div className="rounded-xl bg-white p-3 border"><dt className="text-slate-500 text-xs">Výroba rámů (D-FLEX)</dt><dd className="mt-1 font-bold text-slate-900">{money(priceTotals.frame)}</dd></div>
              <div className="rounded-xl bg-white p-3 border"><dt className="text-slate-500 text-xs">Výroba reklamní plochy</dt><dd className="mt-1 font-bold text-slate-900">{money(priceTotals.production)}</dd></div>
              <div className="rounded-xl bg-white p-3 border"><dt className="text-slate-500 text-xs">Montáž / Instalace</dt><dd className="mt-1 font-bold text-slate-900">{money(priceTotals.installation)}</dd></div>
              <div className="rounded-xl bg-white p-3 border"><dt className="text-slate-500 text-xs">Demontáž / Deinstalace</dt><dd className="mt-1 font-bold text-slate-900">{money(priceTotals.removal)}</dd></div>
            </dl>
            <dl className="space-y-3 rounded-2xl bg-slate-950 p-5 text-white">
              <div className="flex justify-between gap-4 text-sm"><dt className="text-slate-300">Cena bez DPH</dt><dd className="font-bold">{money(priceTotals.subtotal)}</dd></div>
              <div className="flex justify-between gap-4 text-sm"><dt className="text-slate-300">DPH {taxRate.toLocaleString('cs-CZ')} %</dt><dd className="font-bold">{money(taxAmount)}</dd></div>
              <div className="flex justify-between gap-4 border-t border-slate-700 pt-3 text-lg"><dt className="font-black">Celkem včetně DPH</dt><dd className="font-black text-emerald-400">{money(totalWithTax)}</dd></div>
            </dl>
          </div>
        </section>
        )
      ) : null}


      {isLocationSelectionPhase ? (
        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 bg-slate-900 px-6 py-4 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-sky-400">Přehled navigačních bodů</p>
              <h3 className="mt-0.5 text-lg font-black">Tabulka navigačních bodů a vzdáleností ({navigation.points.length})</h3>
            </div>
            <div className="rounded-2xl bg-sky-950/80 border border-sky-800 px-4 py-2 text-center sm:text-right shrink-0">
              <span className="text-xs font-bold text-sky-300">Fáze 1 – Návrh rozmístění</span>
              <p className="text-xs font-black text-white mt-0.5">Cena bude doplněna v další fázi</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-[760px] w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 w-14">#</th>
                  <th className="px-5 py-3">Navigační bod & Lokalita</th>
                  <th className="px-4 py-3">Směr navedení</th>
                  <th className="px-4 py-3">Vzdálenost do cíle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {navigation.points.map((point, idx) => {
                  const pObj = point as unknown as Record<string, unknown>;
                  const effectivePoint = getPointWithDistanceOverride(pObj);
                  const editState = distanceEdits[point.id] || { value: '', unit: 'METERS' as const, source: 'CALCULATED' as const };
                  const desig = formatNavigationPointDesignation(effectivePoint, idx, { audience });
                  const rawCalcMeters = typeof pObj.calculatedDistanceMeters === 'number' ? pObj.calculatedDistanceMeters : null;
                  return (
                    <tr key={`phase1-row-${point.id}`}>
                      <td className="px-5 py-3.5 font-mono font-black text-sky-800">#{idx + 1}</td>
                      <td className="px-5 py-3.5">
                        <p className="font-bold text-slate-900">{desig.fullTitle}</p>
                        {point.address && cleanDisplayAddress(point.address) && (
                          <p className="text-xs text-slate-500 mt-0.5">📍 {cleanDisplayAddress(point.address)}</p>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <ArrowBadge arrowEnum={typeof pObj.arrowDirectionEnum === 'string' ? pObj.arrowDirectionEnum : undefined} />
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="space-y-1.5">
                          <span className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-extrabold border ${
                            desig.isDistanceConfirmed
                              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                              : 'bg-sky-50 text-sky-900 border-sky-200'
                          }`}>
                            <Compass size={13} className={desig.isDistanceConfirmed ? 'text-emerald-600' : 'text-sky-600'} />
                            {formatDistanceBadge(effectivePoint, { audience })}
                          </span>
                          {isInternalOfferPage && !desig.isDistanceConfirmed && rawCalcMeters && rawCalcMeters > 0 && (
                            <div>
                              <button
                                type="button"
                                disabled={editState.saving}
                                onClick={() => void confirmCalculatedDistance(point.id, rawCalcMeters)}
                                className="rounded-lg bg-emerald-600 px-2 py-0.5 text-[10px] font-black text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                              >
                                ✓ Potvrdit pro klienta ({desig.calculatedDistance})
                              </button>
                            </div>
                          )}
                          {isInternalOfferPage && (
                            <div className="flex items-center gap-1 pt-0.5">
                              <input
                                type="text"
                                inputMode="decimal"
                                placeholder="Ručně (např. 350)"
                                className="w-28 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-bold text-slate-900 focus:border-sky-500 focus:outline-hidden"
                                value={editState.value}
                                onChange={(e) =>
                                  setDistanceEdits((prev) => ({
                                    ...prev,
                                    [point.id]: {
                                      ...editState,
                                      value: e.target.value,
                                      source: e.target.value.trim() ? 'MANUAL' : 'CALCULATED',
                                      saved: false,
                                    },
                                  }))
                                }
                              />
                              <select
                                className="rounded-lg border border-slate-300 bg-white px-1.5 py-1 text-xs font-bold text-slate-800"
                                value={editState.unit}
                                onChange={(e) =>
                                  setDistanceEdits((prev) => ({
                                    ...prev,
                                    [point.id]: {
                                      ...editState,
                                      unit: e.target.value as 'METERS' | 'KILOMETERS',
                                      source: editState.value.trim() ? 'MANUAL' : editState.source,
                                      saved: false,
                                    },
                                  }))
                                }
                              >
                                <option value="METERS">m</option>
                                <option value="KILOMETERS">km</option>
                              </select>
                              <button
                                type="button"
                                disabled={editState.saving}
                                onClick={() => void saveInlineDistance(point.id)}
                                className="rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
                              >
                                {editState.saving ? '…' : editState.saved ? '✓ Uloženo' : 'Uložit'}
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {isLocationSelectionPhase ? (
        <div className="rounded-3xl border border-amber-200 bg-white p-6 text-center shadow-sm">
          {selectionSubmitted ? (
            <div className="mx-auto max-w-2xl">
              <CheckCircle2 className="mx-auto text-emerald-600" size={36} />
              <h2 className="mt-3 text-xl font-black text-slate-950">Výběr bodů byl odeslán</h2>
              <p className="mt-2 text-sm text-slate-600">Nyní pro vás připravíme přesnou cenovou nabídku pouze pro vámi vybrané pozice.</p>
            </div>
          ) : (
            <div className="mx-auto max-w-2xl">
              <h2 className="text-xl font-black text-slate-950">Potvrďte vybrané navigační body</h2>
              <p className="mt-2 text-sm text-slate-600">Tímto krokem ještě neschvalujete cenu ani realizaci. Odesíláte pouze výběr {selectedPointIds.length} z {navigation.points.length} bodů k nacenění.</p>
              {missingVisualCount > 0 ? (
                <p className="mt-3 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs font-medium text-sky-900">
                  ℹ️ U {missingVisualCount} {missingVisualCount === 1 ? 'bodu' : 'bodů'} ještě náš tým doplňuje terénní vizualizaci. Váš výběr lokalit k nacenění však můžete odeslat ihned.
                </p>
              ) : null}
              <div className="mt-4 grid gap-3 sm:grid-cols-2 text-left">
                <label className="text-xs font-semibold text-slate-700">
                  Vaše jméno
                  <input
                    type="text"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Např. Jan Novák"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                  />
                </label>
                <label className="text-xs font-semibold text-slate-700">
                  Váš e-mail
                  <input
                    type="email"
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    placeholder="jan.novak@firma.cz"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                  />
                </label>
              </div>
              <label className="mt-3 block text-left text-xs font-semibold text-slate-700">
                Poznámka k návrhu (volitelné)
                <textarea
                  value={clientNote}
                  onChange={(e) => setClientNote(e.target.value)}
                  placeholder="Např. preferujeme instalaci přednostně na vjezdu do areálu..."
                  rows={2}
                  className="mt-1 w-full rounded-xl border border-slate-200 p-2.5 text-sm text-slate-900 focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                />
              </label>
              <button
                type="button"
                disabled={submittingSelection || selectedPointIds.length === 0}
                onClick={() => void handleConfirmClientSelection()}
                className="mt-5 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300 cursor-pointer shadow-md"
              >
                <CheckCircle2 size={18} />
                {submittingSelection ? 'Odesílám výběr…' : 'Potvrdit body k nacenění'}
              </button>
              {selectionMessage ? <p className="mt-3 text-sm font-semibold text-red-700" role="alert">{selectionMessage}</p> : null}
            </div>
          )}
        </div>
      ) : null}

      {/* 🎨 Executive Proofing & Graphic Specification Studio Section */}
      <section className="relative overflow-hidden rounded-3xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900 p-6 md:p-8 text-white shadow-2xl ring-1 ring-white/10 space-y-6">
        {/* Subtle Ambient Glow */}
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-sky-500/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-24 h-80 w-80 rounded-full bg-indigo-500/10 blur-3xl" />

        {/* Section Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-800/80 pb-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-tr from-sky-500 to-blue-600 text-white shadow-lg shadow-sky-500/20">
              <span className="text-xl">🎨</span>
            </div>
            <div>
              <h3 className="text-lg font-black text-white tracking-tight">
                Grafický návrh a technické provedení navigační cedule
              </h3>
              <p className="text-xs font-medium text-slate-400">
                Přesný formát a tvar panelu se řídí pravidly města a konkrétním místem instalace.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-3.5 py-1.5 text-xs font-black text-sky-400 backdrop-blur-sm">
              <span className="h-2 w-2 rounded-full bg-sky-400 animate-pulse" />
              {isDefaultSeePoint && isHavirov
                ? 'Město: Havířov (horní půlkruh)'
                : isDefaultSeePoint && isOstrava
                ? 'Rozměr: 670 × 900 mm (Ostrava)'
                : targetCity
                ? `Lokalita: ${targetCity} (dle pasportu)`
                : 'Rozměr: 670 × 900 mm'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          {/* Left Column: Premium Interactive Graphic Artwork Frame (7 Cols) */}
          <div className="lg:col-span-7 flex flex-col items-center">
            {!((typeof (navigation as unknown as Record<string, unknown>).graphicArtworkUrl === 'string' && (navigation as unknown as Record<string, unknown>).graphicArtworkUrl)) ? (
              isDefaultSeePoint && isHavirov ? (
                <div className="w-full rounded-2xl border border-slate-800 bg-slate-950/80 p-6 md:p-7 text-center space-y-4 shadow-xl">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 text-2xl">
                    🏛️
                  </div>
                  <div className="space-y-1.5">
                    <h4 className="font-bold text-white text-base">Navigační systém – statutární město Havířov</h4>
                    <p className="text-xs text-slate-300 max-w-md mx-auto leading-relaxed">
                      V Havířově se využívá schválený formát panelu s horním půlkruhem (dle pasportu města Havířov).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <span className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-950/60 border border-indigo-700/50 px-3.5 py-1.5 text-xs font-bold text-indigo-300">
                      <span>📐</span> Atypický formát s horním půlkruhem
                    </span>
                    {showGraphicProofBadge && (
                      <span className="inline-flex items-center gap-1.5 rounded-xl bg-sky-950/60 border border-sky-700/50 px-3.5 py-1.5 text-xs font-bold text-sky-300">
                        <span>✨</span> Grafická korektura před tiskem
                      </span>
                    )}
                  </div>

                  {/* Real Photo Showcase for Havířov & Ostrava */}
                  <div className="pt-2 w-full space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                        <span>📸</span> Ukázky schválených navigačních cedulí v terénu
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Kliknutím zvětšíte
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                      {/* Havířov primary */}
                      <div
                        className="group relative rounded-xl border border-indigo-500/50 bg-slate-900/90 overflow-hidden cursor-pointer shadow-lg hover:border-indigo-400 hover:shadow-indigo-500/10 transition duration-300"
                        onClick={() => setActiveLightboxImage('/offer/real-havirov.jpg')}
                      >
                        <div className="relative h-44 w-full overflow-hidden bg-slate-950">
                          <img
                            src="/offer/real-havirov.jpg"
                            alt="Realizace Havířov – schválený atyp s horním půlkruhem na sloupu VO"
                            className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-transparent to-transparent opacity-70 group-hover:opacity-40 transition" />
                          <div className="absolute top-2 left-2 flex items-center gap-1.5">
                            <span className="rounded-lg bg-indigo-950/90 border border-indigo-600/60 px-2 py-0.5 text-[10px] font-black text-indigo-300 backdrop-blur-xs">
                              🏛️ Havířov (horní půlkruh)
                            </span>
                          </div>
                          <div className="absolute bottom-2 right-2 rounded-md bg-slate-950/85 border border-slate-700/60 px-2 py-0.5 text-[10px] font-semibold text-slate-300 backdrop-blur-xs flex items-center gap-1 group-hover:text-white transition">
                            <span>🔍</span> Zvětšit
                          </div>
                        </div>
                        <div className="p-3 bg-slate-950/90 border-t border-slate-800">
                          <p className="text-xs font-bold text-white truncate">Havířov – atypický formát s půlkruhem</p>
                          <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                            Schválený tvar s horním půlkruhem dle platného pasportu města Havířov na sloupu VO.
                          </p>
                        </div>
                      </div>

                      {/* Ostrava standard */}
                      <div
                        className="group relative rounded-xl border border-slate-800 bg-slate-900/90 overflow-hidden cursor-pointer shadow-lg hover:border-sky-500/50 hover:shadow-sky-500/10 transition duration-300"
                        onClick={() => setActiveLightboxImage('/offer/real-mcdonalds.jpg')}
                      >
                        <div className="relative h-44 w-full overflow-hidden bg-slate-950">
                          <img
                            src="/offer/real-mcdonalds.jpg"
                            alt="Ukázka realizace Ostrava – schválený rozměr 670 × 900 mm na sloupu VO"
                            className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-transparent to-transparent opacity-70 group-hover:opacity-40 transition" />
                          <div className="absolute top-2 left-2 flex items-center gap-1.5">
                            <span className="rounded-lg bg-sky-950/90 border border-sky-600/50 px-2 py-0.5 text-[10px] font-black text-sky-300 backdrop-blur-xs">
                              🏙️ Ostrava (670 × 900 mm)
                            </span>
                          </div>
                          <div className="absolute bottom-2 right-2 rounded-md bg-slate-950/85 border border-slate-700/60 px-2 py-0.5 text-[10px] font-semibold text-slate-300 backdrop-blur-xs flex items-center gap-1 group-hover:text-white transition">
                            <span>🔍</span> Zvětšit
                          </div>
                        </div>
                        <div className="p-3 bg-slate-950/90 border-t border-slate-800">
                          <p className="text-xs font-bold text-white truncate">Ostrava – instalace na sloupu VO</p>
                          <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                            Standardní rozměr 670 × 900 mm na sloupech VO (ve správě DPO a Ostravských komunikací).
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveLightboxImage('/offer/navigation-proof-template.jpg')}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/90 px-4 py-2 text-xs font-bold text-slate-300 hover:text-white hover:border-sky-500/50 transition cursor-pointer"
                      >
                        <span>📐</span> Zobrazit technický nákres šablony panelu (670 × 900 mm)
                      </button>
                    </div>
                  </div>
                </div>
              ) : isDefaultSeePoint && isOstrava ? (
                <div className="w-full rounded-2xl border border-slate-800 bg-slate-950/80 p-6 md:p-7 text-center space-y-4 shadow-xl">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-500/20 text-sky-400 border border-sky-500/30 text-2xl">
                    🏙️
                  </div>
                  <div className="space-y-1.5">
                    <h4 className="font-bold text-white text-base">Navigační systém – statutární město Ostrava</h4>
                    <p className="text-xs text-slate-300 max-w-md mx-auto leading-relaxed">
                      V Ostravě se využívá standardizovaný schválený formát panelu <strong>670 × 900 mm</strong> na sloupech veřejného osvětlení (ve správě Dopravního podniku Ostrava a Ostravských komunikací).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <span className="inline-flex items-center gap-1.5 rounded-xl bg-sky-950/60 border border-sky-700/50 px-3.5 py-1.5 text-xs font-bold text-sky-300">
                      <span>📐</span> Schválený rozměr 670 × 900 mm
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 border border-slate-700 px-3.5 py-1.5 text-xs font-bold text-slate-300">
                      <span>🏙️</span> Sloupy VO (DPO / Ostrava)
                    </span>
                    {showGraphicProofBadge && (
                      <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-950/60 border border-emerald-700/50 px-3.5 py-1.5 text-xs font-bold text-emerald-300">
                        <span>✨</span> Grafická korektura v ceně
                      </span>
                    )}
                  </div>

                  {/* Real Photo Showcase for Ostrava & Havířov */}
                  <div className="pt-2 w-full space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                        <span>📸</span> Ukázky schválených navigačních cedulí v terénu
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Kliknutím zvětšíte
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                      {/* Ostrava primary */}
                      <div
                        className="group relative rounded-xl border border-sky-500/50 bg-slate-900/90 overflow-hidden cursor-pointer shadow-lg hover:border-sky-400 hover:shadow-sky-500/10 transition duration-300"
                        onClick={() => setActiveLightboxImage('/offer/real-mcdonalds.jpg')}
                      >
                        <div className="relative h-44 w-full overflow-hidden bg-slate-950">
                          <img
                            src="/offer/real-mcdonalds.jpg"
                            alt="Ukázka realizace Ostrava – schválený rozměr 670 × 900 mm na sloupu VO"
                            className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-transparent to-transparent opacity-70 group-hover:opacity-40 transition" />
                          <div className="absolute top-2 left-2 flex items-center gap-1.5">
                            <span className="rounded-lg bg-sky-950/90 border border-sky-600/60 px-2 py-0.5 text-[10px] font-black text-sky-300 backdrop-blur-xs">
                              🏙️ Ostrava (670 × 900 mm)
                            </span>
                          </div>
                          <div className="absolute bottom-2 right-2 rounded-md bg-slate-950/85 border border-slate-700/60 px-2 py-0.5 text-[10px] font-semibold text-slate-300 backdrop-blur-xs flex items-center gap-1 group-hover:text-white transition">
                            <span>🔍</span> Zvětšit
                          </div>
                        </div>
                        <div className="p-3 bg-slate-950/90 border-t border-slate-800">
                          <p className="text-xs font-bold text-white truncate">Ostrava – instalace na sloupu VO</p>
                          <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                            Standardní rozměr 670 × 900 mm na sloupech VO (ve správě DPO a Ostravských komunikací).
                          </p>
                        </div>
                      </div>

                      {/* Havířov reference */}
                      <div
                        className="group relative rounded-xl border border-slate-800 bg-slate-900/90 overflow-hidden cursor-pointer shadow-lg hover:border-indigo-500/50 hover:shadow-indigo-500/10 transition duration-300"
                        onClick={() => setActiveLightboxImage('/offer/real-havirov.jpg')}
                      >
                        <div className="relative h-44 w-full overflow-hidden bg-slate-950">
                          <img
                            src="/offer/real-havirov.jpg"
                            alt="Realizace Havířov – schválený atyp s horním půlkruhem na sloupu VO"
                            className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-transparent to-transparent opacity-70 group-hover:opacity-40 transition" />
                          <div className="absolute top-2 left-2 flex items-center gap-1.5">
                            <span className="rounded-lg bg-indigo-950/90 border border-indigo-600/50 px-2 py-0.5 text-[10px] font-black text-indigo-300 backdrop-blur-xs">
                              🏛️ Havířov (horní půlkruh)
                            </span>
                          </div>
                          <div className="absolute bottom-2 right-2 rounded-md bg-slate-950/85 border border-slate-700/60 px-2 py-0.5 text-[10px] font-semibold text-slate-300 backdrop-blur-xs flex items-center gap-1 group-hover:text-white transition">
                            <span>🔍</span> Zvětšit
                          </div>
                        </div>
                        <div className="p-3 bg-slate-950/90 border-t border-slate-800">
                          <p className="text-xs font-bold text-white truncate">Havířov – atypický formát s půlkruhem</p>
                          <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                            Schválený tvar s horním půlkruhem dle platného pasportu města Havířov na sloupu VO.
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveLightboxImage('/offer/navigation-proof-template.jpg')}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/90 px-4 py-2 text-xs font-bold text-slate-300 hover:text-white hover:border-sky-500/50 transition cursor-pointer"
                      >
                        <span>📐</span> Zobrazit technický nákres šablony panelu (670 × 900 mm)
                      </button>
                    </div>
                  </div>
                </div>
              ) : isDefaultSeePoint ? (
                <div className="w-full rounded-2xl border border-slate-800 bg-slate-950/80 p-6 md:p-7 text-center space-y-4 shadow-xl">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-500/20 text-sky-400 border border-sky-500/30 text-2xl">
                    📍
                  </div>
                  <div className="space-y-1.5">
                    <h4 className="font-bold text-white text-base">Navigační systém – {targetCity || 'lokální značení'}</h4>
                    <p className="text-xs text-slate-300 max-w-md mx-auto leading-relaxed">
                      Přesný formát panelu se přizpůsobuje pasportu a technickým podmínkám daného města (standardní schválený rozměr 670 × 900 mm nebo schválený městský atyp).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <span className="inline-flex items-center gap-1.5 rounded-xl bg-sky-950/60 border border-sky-700/50 px-3.5 py-1.5 text-xs font-bold text-sky-300">
                      <span>📐</span> Formát dle pasportu města
                    </span>
                    {showGraphicProofBadge && (
                      <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-950/60 border border-emerald-700/50 px-3.5 py-1.5 text-xs font-bold text-emerald-300">
                        <span>✨</span> Grafická korektura v ceně
                      </span>
                    )}
                  </div>

                  {/* Real Photo Showcase for SeePoint standard formats */}
                  <div className="pt-2 w-full space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                        <span>📸</span> Ukázky schválených navigačních cedulí v terénu
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Kliknutím zvětšíte
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                      <div
                        className="group relative rounded-xl border border-slate-800 bg-slate-900/90 overflow-hidden cursor-pointer shadow-lg hover:border-sky-500/50 transition duration-300"
                        onClick={() => setActiveLightboxImage('/offer/real-mcdonalds.jpg')}
                      >
                        <div className="relative h-44 w-full overflow-hidden bg-slate-950">
                          <img
                            src="/offer/real-mcdonalds.jpg"
                            alt="Ostrava standard 670 × 900 mm"
                            className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-transparent to-transparent opacity-70 group-hover:opacity-40 transition" />
                          <div className="absolute top-2 left-2">
                            <span className="rounded-lg bg-sky-950/90 border border-sky-600/50 px-2 py-0.5 text-[10px] font-black text-sky-300 backdrop-blur-xs">
                              🏙️ Ostrava (670 × 900 mm)
                            </span>
                          </div>
                          <div className="absolute bottom-2 right-2 rounded-md bg-slate-950/85 border border-slate-700/60 px-2 py-0.5 text-[10px] font-semibold text-slate-300 backdrop-blur-xs flex items-center gap-1 group-hover:text-white transition">
                            <span>🔍</span> Zvětšit
                          </div>
                        </div>
                        <div className="p-3 bg-slate-950/90 border-t border-slate-800">
                          <p className="text-xs font-bold text-white truncate">Ostrava – standardní rozměr 670 × 900 mm</p>
                          <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">Schválený formát pro sloupy VO (DPO / Ostrava).</p>
                        </div>
                      </div>

                      <div
                        className="group relative rounded-xl border border-slate-800 bg-slate-900/90 overflow-hidden cursor-pointer shadow-lg hover:border-indigo-500/50 transition duration-300"
                        onClick={() => setActiveLightboxImage('/offer/real-havirov.jpg')}
                      >
                        <div className="relative h-44 w-full overflow-hidden bg-slate-950">
                          <img
                            src="/offer/real-havirov.jpg"
                            alt="Havířov atyp s půlkruhem"
                            className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-transparent to-transparent opacity-70 group-hover:opacity-40 transition" />
                          <div className="absolute top-2 left-2">
                            <span className="rounded-lg bg-indigo-950/90 border border-indigo-600/50 px-2 py-0.5 text-[10px] font-black text-indigo-300 backdrop-blur-xs">
                              🏛️ Havířov (horní půlkruh)
                            </span>
                          </div>
                          <div className="absolute bottom-2 right-2 rounded-md bg-slate-950/85 border border-slate-700/60 px-2 py-0.5 text-[10px] font-semibold text-slate-300 backdrop-blur-xs flex items-center gap-1 group-hover:text-white transition">
                            <span>🔍</span> Zvětšit
                          </div>
                        </div>
                        <div className="p-3 bg-slate-950/90 border-t border-slate-800">
                          <p className="text-xs font-bold text-white truncate">Havířov – atypický formát s půlkruhem</p>
                          <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">Schválený tvar dle pasportu města Havířov.</p>
                        </div>
                      </div>
                    </div>

                    <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveLightboxImage('/offer/navigation-proof-template.jpg')}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/90 px-4 py-2 text-xs font-bold text-slate-300 hover:text-white hover:border-sky-500/50 transition cursor-pointer"
                      >
                        <span>📐</span> Zobrazit technický nákres šablony panelu (670 × 900 mm)
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="w-full rounded-2xl border border-slate-800 bg-slate-950/80 p-8 text-center space-y-4 shadow-xl">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-500/20 text-sky-400 border border-sky-500/30 text-2xl">
                    📍
                  </div>
                  <div className="space-y-1.5">
                    <h4 className="font-bold text-white text-base">Navigační systém – {targetCity || 'lokální značení'}</h4>
                    <p className="text-xs text-slate-300 max-w-md mx-auto leading-relaxed">
                      Formát panelu a způsob umístění je nutné ověřit podle požadavků konkrétní lokality.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <span className="inline-flex items-center gap-1.5 rounded-xl bg-sky-950/60 border border-sky-700/50 px-3.5 py-1.5 text-xs font-bold text-sky-300">
                      <span>📐</span> Formát k ověření pro danou lokalitu
                    </span>
                    {showGraphicProofBadge && (
                      <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-950/60 border border-emerald-700/50 px-3.5 py-1.5 text-xs font-bold text-emerald-300">
                        <span>✨</span> Grafická korektura v ceně
                      </span>
                    )}
                  </div>
                </div>
              )
            ) : (
              <div
                className="group relative w-full overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-950/90 p-3 shadow-2xl transition duration-300 hover:border-sky-500/50 cursor-pointer"
                onClick={() =>
                  setActiveLightboxImage(
                    String((navigation as unknown as Record<string, unknown>).graphicArtworkUrl)
                  )
                }
              >
                {/* Studio Window Header Bar */}
                <div className="mb-2.5 flex items-center justify-between border-b border-slate-800/80 pb-2 px-1 text-[11px] font-bold text-slate-400">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-rose-500/80" />
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-500/80" />
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
                    <span className="ml-2 font-mono text-[10px] text-slate-400 uppercase tracking-wider">
                      NÁHLED GRAFICKÉHO MOTIVU
                    </span>
                  </div>
                  <span className="text-sky-400 group-hover:underline flex items-center gap-1">
                    🔍 Zvětšit náhled
                  </span>
                </div>

                {/* Artwork Image Container */}
                <div className="relative flex min-h-[300px] w-full items-center justify-center rounded-xl bg-slate-900 p-2 shadow-inner overflow-hidden">
                  <img
                    src={String((navigation as unknown as Record<string, unknown>).graphicArtworkUrl)}
                    alt="Grafický motiv cedule"
                    className="max-h-[360px] w-full object-contain rounded-lg transition transform duration-300 group-hover:scale-[1.02]"
                  />

                  {/* Hover overlay hint */}
                  <div className="absolute inset-0 bg-slate-950/40 opacity-0 group-hover:opacity-100 transition duration-300 flex items-center justify-center backdrop-blur-[2px]">
                    <span className="rounded-xl border border-white/30 bg-slate-900/90 px-4 py-2 text-xs font-bold text-white shadow-xl flex items-center gap-2">
                      🔍 Kliknutím otevřete detail v plné velikosti
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Specification Details & Feature Cards (5 Cols) */}
          <div className="lg:col-span-5 space-y-4">
            <h4 className="text-xs font-black uppercase tracking-wider text-sky-400 flex items-center gap-2">
              <span>📋</span> Technické parametry prvku:
            </h4>

            <div className="space-y-2.5 text-xs text-slate-300 font-medium">
              <div className="flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 shadow-xs">
                <span className="text-base leading-none">📐</span>
                <div>
                  <span className="font-bold text-white block">Rozměry panelu:</span>
                  {isDefaultSeePoint && isHavirov ? (
                    <span className="text-slate-400">Město Havířov používá schválený <strong>atypický tvar s horním půlkruhem</strong> (dle schváleného pasportu města Havířov).</span>
                  ) : isDefaultSeePoint && isOstrava ? (
                    <span className="text-slate-400">Standardní formát pro město Ostrava <strong>670 × 900 mm</strong> na sloupech VO.</span>
                  ) : (
                    <span className="text-slate-400">Standardní formát navigačních panelů (obvykle <strong>670 × 900 mm</strong>) přizpůsobený pasportu a technickým podmínkám daného města.</span>
                  )}
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 shadow-xs">
                <span className="text-base leading-none">🛡️</span>
                <div>
                  <span className="font-bold text-white block">Materiálové provedení:</span>
                  <span className="text-slate-400">Odolné certifikované materiály s UV stálým potiskem dle typu nosiče (sendvičové desky pro směrovky VO, hliníkové profily pro áčka, zátěžové PVC pro plachty a bannery).</span>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 shadow-xs">
                <span className="text-base leading-none">🎨</span>
                <div>
                  <span className="font-bold text-white block">Tisková grafika:</span>
                  <span className="text-slate-400">Matný černý podklad bez reflexních prvků, logo klienta, směrová šipka a vzdálenost k cíli.</span>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 shadow-xs">
                <span className="text-base leading-none">🔩</span>
                <div>
                  <span className="font-bold text-white block">Instalace a uchycení:</span>
                  <span className="text-slate-400">Nerezové ocelové pásky (Bandimex) na sloupy veřejného osvětlení nebo určené sloupky.</span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200 flex items-start gap-2.5">
              <span className="text-base leading-none shrink-0">💡</span>
              <span>Přesný rozměr pro danou lokalitu a finální grafický návrh budou před výrobou zaslány klientovi ke korektuře a odsouhlasení.</span>
            </div>

            {/* Dedicated Artwork & Logo Upload Studio Card */}
            <div className="pt-2">
              <div className="rounded-2xl border-2 border-dashed border-sky-400/60 bg-gradient-to-br from-sky-950/80 via-slate-900/95 to-blue-950/70 p-4 shadow-xl transition-all duration-300 hover:border-sky-400 hover:shadow-sky-500/10">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500 text-slate-950 font-black">
                      <Sparkles size={14} />
                    </span>
                    <span className="text-xs font-black uppercase tracking-wider text-sky-300">
                      Grafické podklady / Logo pro výrobu
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 border border-emerald-500/40 px-2 py-0.5 text-[10px] font-extrabold text-emerald-300">
                    Korektura před tiskem
                  </span>
                </div>

                <div className="mt-3">
                  {uploadedArtworkName ? (
                    <div className="rounded-xl border border-emerald-500/50 bg-emerald-950/40 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
                          <span className="text-xs font-black text-emerald-200">
                            Podklady úspěšně uloženy k nabídce
                          </span>
                        </div>
                        <span className="text-[10px] font-bold text-emerald-400/80 bg-emerald-900/60 px-2 py-0.5 rounded">
                          Uloženo k výrobě
                        </span>
                      </div>
                      <div className="flex items-center gap-2 rounded-lg bg-slate-950/80 p-2.5 text-xs font-mono font-bold text-sky-300 border border-slate-800">
                        <FileText size={15} className="text-sky-400 shrink-0" />
                        <span className="truncate">{uploadedArtworkName}</span>
                      </div>
                      <label className="flex items-center justify-center gap-1.5 pt-1 text-[11px] font-bold text-sky-400 hover:text-sky-300 underline cursor-pointer">
                        <span>🔄 Nahrát jiný soubor nebo aktualizovat verzi loga</span>
                        <input
                          type="file"
                          accept="image/*,.pdf,.ai,.eps,.svg"
                          className="hidden"
                          onChange={handleArtworkFileChange}
                        />
                      </label>
                    </div>
                  ) : (
                    <label className="group flex flex-col items-center justify-center gap-2.5 rounded-xl border border-sky-500/40 bg-sky-500/10 p-4 text-center transition cursor-pointer hover:bg-sky-500/20 hover:border-sky-400">
                      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-tr from-sky-500 to-blue-600 text-white shadow-lg shadow-sky-500/25 group-hover:scale-110 transition duration-300">
                        {isUploadingArtwork ? (
                          <RefreshCw size={22} className="animate-spin" />
                        ) : (
                          <UploadCloud size={24} />
                        )}
                      </div>
                      <div>
                        <span className="text-sm font-black text-white group-hover:text-sky-300 transition">
                          {isUploadingArtwork ? 'Nahrávám grafické podklady…' : 'Máte připravené logo či podklady?'}
                        </span>
                        <p className="text-[11px] text-slate-300 mt-0.5">
                          Můžete je přiložit rovnou k nabídce. Před zahájením výroby vám zašleme elektronický náhled panelu ke korektuře a schválení.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                        <span className="rounded bg-slate-900/90 border border-slate-700 px-2 py-0.5 text-[10px] font-bold text-slate-300">PDF</span>
                        <span className="rounded bg-slate-900/90 border border-slate-700 px-2 py-0.5 text-[10px] font-bold text-slate-300">AI / EPS</span>
                        <span className="rounded bg-slate-900/90 border border-slate-700 px-2 py-0.5 text-[10px] font-bold text-slate-300">SVG</span>
                        <span className="rounded bg-slate-900/90 border border-slate-700 px-2 py-0.5 text-[10px] font-bold text-slate-300">PNG / JPG</span>
                        <span className="text-[10px] font-medium text-slate-400">(max 5 MB)</span>
                      </div>
                      <input
                        type="file"
                        accept="image/*,.pdf,.ai,.eps,.svg"
                        disabled={isUploadingArtwork}
                        className="hidden"
                        onChange={handleArtworkFileChange}
                      />
                    </label>
                  )}
                </div>

                {artworkMessage ? (
                  <p className={`text-xs font-semibold pt-2 text-center ${artworkMessage.includes('úspěšně') ? 'text-emerald-400' : 'text-rose-400'}`} role="status">
                    {artworkMessage}
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 🏆 References & Realization Photo Gallery Section */}
      {(showReferences || showRealizations) && (
        <section className="rounded-3xl border border-slate-200 bg-white p-6 md:p-8 shadow-sm space-y-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 font-black text-xl shadow-xs border border-emerald-100">
                🏆
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Ukázky realizací a zkušenosti našich klientů
                </h3>
                <p className="text-xs text-slate-500 font-medium">
                  {targetCity
                    ? `Více než 400+ navigačních ploch a úspěšně zřízených tras na sloupech VO (${targetCity} a okolí).`
                    : 'Více než 400+ navigačních ploch a úspěšně zřízených tras na sloupech VO.'}
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-bold text-emerald-800">
              ✓ Profesionální instalace na VO
            </span>
          </div>

          {/* Realization Stats Badges */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-2xl border border-slate-100 bg-slate-50/80 p-4 text-center">
              <div className="text-xl md:text-2xl font-black text-slate-900">400+</div>
              <div className="text-[11px] font-semibold text-slate-500">Navigačních ploch na sloupech VO</div>
            </div>
            <div className="rounded-2xl border border-slate-100 bg-slate-50/80 p-4 text-center">
              <div className="text-xl md:text-2xl font-black text-slate-900">150+</div>
              <div className="text-[11px] font-semibold text-slate-500">Realizovaných tras a navigačních sítí</div>
            </div>
            <div className="rounded-2xl border border-slate-100 bg-slate-50/80 p-4 text-center">
              <div className="text-xl md:text-2xl font-black text-slate-900">3 mm</div>
              <div className="text-[11px] font-semibold text-slate-500">Odolný DIBOND & UV tisk</div>
            </div>
            <div className="rounded-2xl border border-slate-100 bg-slate-50/80 p-4 text-center">
              <div className="text-xl md:text-2xl font-black text-emerald-700">14 dní</div>
              <div className="text-[11px] font-semibold text-slate-500">Průměrná doba od schválení po instalaci</div>
            </div>
          </div>

          {/* Client Testimonials Grid */}
          {showReferences && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-5 space-y-3 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-black text-xs text-red-900 bg-red-100 px-2.5 py-1 rounded-lg">KFC ČR</span>
                    <span className="text-amber-500 text-xs font-bold">★★★★★</span>
                  </div>
                  <p className="text-xs text-slate-600 italic leading-relaxed">
                    „Perfektní řešení příjezdové navigace k našim restauracím a Drive-Thru z hlavních městských průtahů. Řidiči odbočí přesně tam, kde mají.“
                  </p>
                </div>
                <div className="text-[11px] font-bold text-slate-500 pt-2 border-t border-slate-200/60">
                  Navigační síť Drive-Thru • Ostrava & okrajové sídliště
                </div>
              </div>

              <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-5 space-y-3 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-black text-xs text-blue-900 bg-blue-100 px-2.5 py-1 rounded-lg">LIDL Česká republika</span>
                    <span className="text-amber-500 text-xs font-bold">★★★★★</span>
                  </div>
                  <p className="text-xs text-slate-600 italic leading-relaxed">
                    „Rychlé technické prověření sloupů VO, spolehlivá instalace a bezchybná fotodokumentace. Vše proběhlo přesně podle plánu.“
                  </p>
                </div>
                <div className="text-[11px] font-bold text-slate-500 pt-2 border-t border-slate-200/60">
                  Městské navádění prodejen • Havířov & Karviná
                </div>
              </div>

              <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-5 space-y-3 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-black text-xs text-amber-900 bg-amber-100 px-2.5 py-1 rounded-lg">Penny Market</span>
                    <span className="text-amber-500 text-xs font-bold">★★★★★</span>
                  </div>
                  <p className="text-xs text-slate-600 italic leading-relaxed">
                    „Přehledná navigační kampaň na klíčových křižovatkách efektivně navádí řidiče z hlavních tahů přímo k našim prodejnám.“
                  </p>
                </div>
                <div className="text-[11px] font-bold text-slate-500 pt-2 border-t border-slate-200/60">
                  Navigační cedule Dibond • Frýdek-Místek & Karviná
                </div>
              </div>
            </div>
          )}

          {/* Realization Photo Gallery Showcase */}
          {showRealizations && (
            <div className="rounded-2xl border border-slate-200 bg-gradient-to-r from-slate-900 to-slate-950 p-5 text-white space-y-4">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-base">📸</span>
                  <h4 className="font-bold text-sm text-white">Ukázka vybraných realizací navigačních nosičů v terénu</h4>
                </div>
                <span className="text-xs font-medium text-slate-400">
                  Ilustrační přehled různorodých klientů a typů instalací (400+ nosičů v síti)
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {/* 1. Penny Fryčovice */}
                <div
                  className="group relative h-56 rounded-xl border border-slate-800 bg-slate-900 overflow-hidden cursor-pointer flex flex-col justify-between"
                  onClick={() => setActiveLightboxImage('/offer/real-penny-frycovice.jpg')}
                >
                  <img
                    src="/offer/real-penny-frycovice.jpg"
                    alt="Ukázka realizace – Penny Market Fryčovice"
                    className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/40 to-transparent p-3.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <span className="font-black text-xs text-red-300 bg-red-950/90 px-2.5 py-1 rounded-lg border border-red-800/60 backdrop-blur-xs">PENNY Fryčovice</span>
                      <span className="text-[10px] font-bold text-emerald-300 bg-emerald-950/90 px-2 py-0.5 rounded border border-emerald-800/60 backdrop-blur-xs">✓ Instalováno na VO</span>
                    </div>
                    <div className="space-y-0.5 text-white">
                      <p className="text-xs font-bold flex items-center justify-between">
                        <span>📍 PENNY Market – Fryčovice (2,5 km)</span>
                        <span className="text-sky-400 text-[11px] group-hover:underline font-normal">🔍 Zvětšit</span>
                      </p>
                      <p className="text-[11px] text-slate-300 font-medium">Červená směrová cedule s odrazovou šipkou na betonovém sloupu VO.</p>
                    </div>
                  </div>
                </div>

                {/* 2. McDonald's */}
                <div
                  className="group relative h-56 rounded-xl border border-slate-800 bg-slate-900 overflow-hidden cursor-pointer flex flex-col justify-between"
                  onClick={() => setActiveLightboxImage('/offer/real-mcdonalds.jpg')}
                >
                  <img
                    src="/offer/real-mcdonalds.jpg"
                    alt="Ukázka realizace – McDonald's"
                    className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/40 to-transparent p-3.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <span className="font-black text-xs text-amber-300 bg-amber-950/90 px-2.5 py-1 rounded-lg border border-amber-800/60 backdrop-blur-xs">McDonald&apos;s</span>
                      <span className="text-[10px] font-bold text-emerald-300 bg-emerald-950/90 px-2 py-0.5 rounded border border-emerald-800/60 backdrop-blur-xs">✓ Instalováno na VO</span>
                    </div>
                    <div className="space-y-0.5 text-white">
                      <p className="text-xs font-bold flex items-center justify-between">
                        <span>📍 McDonald&apos;s – Navigace k provozovně (1,4 km)</span>
                        <span className="text-sky-400 text-[11px] group-hover:underline font-normal">🔍 Zvětšit</span>
                      </p>
                      <p className="text-[11px] text-slate-300 font-medium">Černá matná deska Dibond s logem a vzdáleností na sloupu veřejného osvětlení (VO).</p>
                    </div>
                  </div>
                </div>

                {/* 3. Havířov KFC */}
                <div
                  className="group relative h-56 rounded-xl border border-slate-800 bg-slate-900 overflow-hidden cursor-pointer flex flex-col justify-between"
                  onClick={() => setActiveLightboxImage('/offer/real-havirov.jpg')}
                >
                  <img
                    src="/offer/real-havirov.jpg"
                    alt="Ukázka realizace – KFC Havířov"
                    className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/40 to-transparent p-3.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <span className="font-black text-xs text-rose-300 bg-rose-950/90 px-2.5 py-1 rounded-lg border border-rose-800/60 backdrop-blur-xs">KFC Havířov</span>
                      <span className="text-[10px] font-bold text-emerald-300 bg-emerald-950/90 px-2 py-0.5 rounded border border-emerald-800/60 backdrop-blur-xs">✓ Horní půlkruh VO</span>
                    </div>
                    <div className="space-y-0.5 text-white">
                      <p className="text-xs font-bold flex items-center justify-between">
                        <span>📍 KFC Havířov – Národní třída (1,8 km)</span>
                        <span className="text-sky-400 text-[11px] group-hover:underline font-normal">🔍 Zvětšit</span>
                      </p>
                      <p className="text-[11px] text-slate-300 font-medium">Atypický formát s horním půlkruhem dle pasportu města Havířov na sloupu VO.</p>
                    </div>
                  </div>
                </div>

                {/* 4. LIDL */}
                <div
                  className="group relative h-56 rounded-xl border border-slate-800 bg-slate-900 overflow-hidden cursor-pointer flex flex-col justify-between"
                  onClick={() => setActiveLightboxImage('/offer/real-lidl.jpg')}
                >
                  <img
                    src="/offer/real-lidl.jpg"
                    alt="Ukázka realizace – LIDL"
                    className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/40 to-transparent p-3.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <span className="font-black text-xs text-blue-300 bg-blue-950/90 px-2.5 py-1 rounded-lg border border-blue-800/60 backdrop-blur-xs">LIDL Navigace</span>
                      <span className="text-[10px] font-bold text-sky-300 bg-sky-950/90 px-2 py-0.5 rounded border border-sky-800/60 backdrop-blur-xs">✓ Samostatný sloupek</span>
                    </div>
                    <div className="space-y-0.5 text-white">
                      <p className="text-xs font-bold flex items-center justify-between">
                        <span>📍 LIDL Česká republika (1,1 km)</span>
                        <span className="text-sky-400 text-[11px] group-hover:underline font-normal">🔍 Zvětšit</span>
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Trust & Performance Divider Strip (Breaks up heavy graphics flow) */}
      {showPartnershipGuarantee && (
        <section className="rounded-3xl border border-slate-800/80 bg-slate-900/60 p-6 md:p-8 backdrop-blur-md shadow-xl text-center space-y-5">
          <div className="max-w-3xl mx-auto space-y-2">
            <span className="text-[11px] font-black uppercase tracking-widest text-sky-300 bg-sky-950/80 px-3 py-1 rounded-full border border-sky-800/60 inline-block">
              🤝 Garance spolehlivého partnerství
            </span>
            <h4 className="text-lg sm:text-xl font-black text-white tracking-tight">
              Kompletní outdoorový servis od A do Z pod jednou střechou
            </h4>
            <p className="text-xs text-slate-300 font-medium leading-relaxed">
              Postaráme se o kompletní technickou realizaci – od prověření a pasportizace sloupů VO, přes velkoformátový tisk a bezpečnou montáž plošinami, až po záruční servis a fotodokumentaci.
            </p>
          </div>

          {/* 4 Key Trust Metrics */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5 max-w-4xl mx-auto pt-3 border-t border-slate-800/80">
            <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800/70 text-center space-y-1 hover:border-sky-700/50 transition">
              <span className="text-2xl font-black text-sky-400 block tracking-tight">400+</span>
              <span className="text-[11px] font-bold text-slate-300">Aktivních ploch v síti</span>
            </div>
            <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800/70 text-center space-y-1 hover:border-sky-700/50 transition">
              <span className="text-2xl font-black text-sky-400 block tracking-tight">15+ let</span>
              <span className="text-[11px] font-bold text-slate-300">Zkušeností v oboru</span>
            </div>
            <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800/70 text-center space-y-1 hover:border-sky-700/50 transition">
              <span className="text-2xl font-black text-sky-400 block tracking-tight">Bandimex</span>
              <span className="text-[11px] font-bold text-slate-300">Nerezové uchycení</span>
            </div>
            <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800/70 text-center space-y-1 hover:border-sky-700/50 transition">
              <span className="text-2xl font-black text-sky-400 block tracking-tight">48 hod</span>
              <span className="text-[11px] font-bold text-slate-300">Garance servisu</span>
            </div>
          </div>
        </section>
      )}

      {/* Realizátor nabídky - Conditional SeePOINT Portfolio or Multi-Tenant Technical Quality Standards */}
      {showAboutCompany && (
        <section className="rounded-3xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-900/95 to-sky-950/30 p-6 md:p-8 text-white shadow-2xl space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800/80 pb-5">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-sky-950/80 text-sky-300 border border-sky-800/60 mb-2">
                <span>🏢 Realizátor nabídky</span>
              </div>
              <h3 className="text-xl sm:text-2xl font-black tracking-tight text-white flex items-center gap-2.5">
                <span>{isDefaultSeePoint ? 'O společnosti SEEPOINT s.r.o.' : `O společnosti ${companyName}`}</span>
              </h3>
              <p className="text-xs text-slate-300 mt-1 font-medium max-w-2xl">
                {isDefaultSeePoint ? (
                  'Přední dodavatel outdoorové reklamy a výrobce originálních nosičů v Moravskoslezském kraji. Kromě navigačních systémů zajišťujeme kompletní reklamní servis pro malé i velké značky.'
                ) : (
                  'Kontaktní údaje dodavatele této nabídky.'
                )}
              </p>
            </div>
            {companyWebsite && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <a
                  href={companyWebsite.startsWith('http') ? companyWebsite : `https://${companyWebsite}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs shadow-lg shadow-sky-500/20 transition"
                >
                  <span>🌐 Navštívit {companyWebsite.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span>
                </a>
              </div>
            )}
          </div>

          {isDefaultSeePoint ? (
            /* 5 Core Pillars Grid - SeePOINT Portfolio & Media Types */
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* 1. Navigation */}
              <div className="group rounded-2xl border border-slate-800 bg-slate-950/80 overflow-hidden space-y-3 hover:border-sky-500/60 transition shadow-md flex flex-col justify-between">
                <div className="relative h-36 w-full overflow-hidden bg-slate-900">
                  <img
                    src="/images/media-types/navigation.jpg"
                    alt="Navigační systémy na sloupech VO a trolejí"
                    className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/30 to-transparent p-3 flex items-end">
                    <span className="font-extrabold text-xs text-sky-300 bg-sky-950/90 px-2.5 py-1 rounded-lg border border-sky-800/60 backdrop-blur-xs">🧭 Městská navigace (VO)</span>
                  </div>
                </div>
                <div className="p-4 pt-0 space-y-1 flex-1">
                  <h4 className="text-sm font-extrabold text-white">Navigační tabule a směrové panely</h4>
                  <p className="text-xs text-slate-400 font-medium leading-relaxed">Exkluzivní síť více než 400+ navigačních ploch na sloupech veřejného osvětlení u nejfrekventovanějších křižovatek a tahů. Dlouhodobá navigace zákazníků přímo k provozovně.</p>
                </div>
              </div>

              {/* 2. Citylight */}
              <div className="group rounded-2xl border border-slate-800 bg-slate-950/80 overflow-hidden space-y-3 hover:border-sky-500/60 transition shadow-md flex flex-col justify-between">
                <div className="relative h-36 w-full overflow-hidden bg-slate-900">
                  <img
                    src="/images/media-types/citylight.jpg"
                    alt="Prosvětlené Citylight CLV vitríny"
                    className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/30 to-transparent p-3 flex items-end">
                    <span className="font-extrabold text-xs text-amber-300 bg-amber-950/90 px-2.5 py-1 rounded-lg border border-amber-800/60 backdrop-blur-xs">💡 Prosvětlená reklama (CLV)</span>
                  </div>
                </div>
                <div className="p-4 pt-0 space-y-1 flex-1">
                  <h4 className="text-sm font-extrabold text-white">City Light Vitríny (CLV)</h4>
                  <p className="text-xs text-slate-400 font-medium leading-relaxed">Prestižní svítící vitríny na klíčových městských tepnách, u zastávek MHD a v pěších zónách. Zajišťují nepřetržitou viditelnost a dominanci vašich motivů ve dne i v noci.</p>
                </div>
              </div>

              {/* 3. Promo Tower */}
              <div className="group rounded-2xl border border-slate-800 bg-slate-950/80 overflow-hidden space-y-3 hover:border-sky-500/60 transition shadow-md flex flex-col justify-between">
                <div className="relative h-36 w-full overflow-hidden bg-slate-900">
                  <img
                    src="/images/media-types/promo-tower.jpg"
                    alt="Promo věže a velkoplošné konstrukce"
                    className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/30 to-transparent p-3 flex items-end">
                    <span className="font-extrabold text-xs text-teal-300 bg-teal-950/90 px-2.5 py-1 rounded-lg border border-teal-800/60 backdrop-blur-xs">🗼 Promo věže & Dominanty</span>
                  </div>
                </div>
                <div className="p-4 pt-0 space-y-1 flex-1">
                  <h4 className="text-sm font-extrabold text-white">Promo věže & věžní konstrukce</h4>
                  <p className="text-xs text-slate-400 font-medium leading-relaxed">Nepřehlédnutelné velkoplošné čtyřstranné věže a horizontální nosiče situované u nákupních zón, kruhových objezdů a vstupů do měst. Zásah tisíců řidičů denně.</p>
                </div>
              </div>

              {/* 4. City Poster */}
              <div className="group rounded-2xl border border-slate-800 bg-slate-950/80 overflow-hidden space-y-3 hover:border-sky-500/60 transition shadow-md flex flex-col justify-between">
                <div className="relative h-36 w-full overflow-hidden bg-slate-900">
                  <img
                    src="/images/media-types/city-poster.jpg"
                    alt="City Poster CLP plakátové vitríny"
                    className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/30 to-transparent p-3 flex items-end">
                    <span className="font-extrabold text-xs text-sky-300 bg-sky-950/90 px-2.5 py-1 rounded-lg border border-sky-800/60 backdrop-blur-xs">🖼️ City Poster & Vitríny</span>
                  </div>
                </div>
                <div className="p-4 pt-0 space-y-1 flex-1">
                  <h4 className="text-sm font-extrabold text-white">City Poster (CLP) & A0 bannery</h4>
                  <p className="text-xs text-slate-400 font-medium leading-relaxed">Městské plakátové vitríny a kampaňové plochy v těsné blízkosti poštám, úřadům, zdravotnickým zařízením a obchodním centrům pro cílenou regionální komunikaci.</p>
                </div>
              </div>

              {/* 5. Full Service & Manufacturing */}
              <div className="group rounded-2xl border border-slate-800 bg-slate-950/80 overflow-hidden space-y-3 hover:border-sky-500/60 transition shadow-md lg:col-span-2 flex flex-col justify-between">
                <div className="relative h-36 w-full overflow-hidden bg-slate-900">
                  <img
                    src="/images/media-types/promo-bench.jpg"
                    alt="Vlastní výroba, velkoformátový tisk a servis na klíč"
                    className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/30 to-transparent p-3 flex items-end justify-between">
                    <span className="font-extrabold text-xs text-emerald-300 bg-emerald-950/90 px-2.5 py-1 rounded-lg border border-emerald-800/60 backdrop-blur-xs">🪑 Mobiliář & Kompletní výroba na klíč</span>
                    <span className="font-bold text-[10px] text-sky-300 bg-sky-950/90 px-2.5 py-1 rounded-lg border border-sky-800/60">⚡ Servis do 48 hod</span>
                  </div>
                </div>
                <div className="p-4 pt-0 space-y-1 flex-1">
                  <h4 className="text-sm font-extrabold text-white">Vlastní tiskárna, zámečnictví & servis na klíč</h4>
                  <p className="text-xs text-slate-400 font-medium leading-relaxed">Disponujeme vlastní moderní tiskárnou, výrobou Dibond desek i montážními plošinami. Zabezpečíme technické prověření lokalit, profesionální instalaci i bleskovou servisní údržbu či čištění do 48 hodin.</p>
                </div>
              </div>
            </div>
          ) : null}

          {/* Contact Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-800/80 text-xs font-semibold text-slate-300">
            <div className="flex items-center gap-1.5">
              {companyAddress ? <span>📍 {companyAddress}</span> : null}
            </div>
            <div className="flex flex-wrap items-center gap-4">
              {companyPhone && <span>📞 {companyPhone}</span>}
              {companyEmail && <span>✉️ {companyEmail}</span>}
              {companyWebsite && (
                <a
                  href={companyWebsite.startsWith('http') ? companyWebsite : `https://${companyWebsite}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sky-400 font-bold hover:underline"
                >
                  {companyWebsite.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                </a>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Photo Lightbox Modal */}
      {activeLightboxImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4 backdrop-blur-md cursor-zoom-out"
          onClick={() => setActiveLightboxImage(null)}
        >
          <div
            className="relative max-h-[92vh] max-w-[92vw] overflow-hidden rounded-3xl border border-slate-700 bg-slate-900 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={activeLightboxImage}
              alt="Detail vizualizace"
              className="max-h-[82vh] max-w-[85vw] object-contain"
            />
            <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950 p-4 text-white text-xs font-bold">
              <span>🔍 Detail fotodokumentace / vizualizace navigační cedule</span>
              <button
                type="button"
                className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-bold text-white hover:bg-slate-700 transition"
                onClick={() => setActiveLightboxImage(null)}
              >
                ✕ Zavřít (Esc)
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Sticky floating route summary bar */}
      <aside aria-label="Rychlý přehled trasy" className="fixed bottom-4 inset-x-4 max-w-4xl mx-auto z-40 print:hidden transition-transform duration-300">
        <div className="rounded-2xl border border-slate-900 bg-slate-950/95 backdrop-blur-md p-3.5 sm:px-5 sm:py-3 text-white shadow-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 ring-1 ring-white/10">
          <div className="flex items-center gap-3">
            <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl font-black text-sm border ${
              activePoints.length > 0
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}>
              {activePoints.length}
            </span>
            <div>
              <div className="text-xs sm:text-sm font-extrabold text-white flex items-center gap-2 flex-wrap">
                <span>Navigační trasa: {activePoints.length} z {navigation.points.length} bodů</span>
                {activePoints.length > 0 && priceTotals.monthlyRate > 0 && (
                  <span className="text-[11px] font-semibold text-emerald-400 bg-emerald-950/90 px-2.5 py-0.5 rounded-full border border-emerald-800/80">
                    cca {money(Math.round(priceTotals.monthlyRate / 30))} / den
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-400">
                {activePoints.length === 0 ? (
                  <span>Zatím nemáte vybrán žádný bod (0 Kč) – klikněte na „+ Vybrat do nabídky“</span>
                ) : !isLocationSelectionPhase ? (
                  <span>Měsíční paušál: <strong className="text-white font-bold">{money(priceTotals.monthlyRate)}/měs.</strong> · Celkem {durationOption.shortLabel}: <strong className="text-white font-bold">{money(totalWithTax)} s DPH</strong></span>
                ) : (
                  <span>Vybrané body pro přesnou cenovou kalkulaci k provozovně</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
            {activePoints.length === 0 ? (
              <button
                type="button"
                onClick={() => {
                  const keyCount = Math.min(3, navigation.points.length);
                  setSelectedPointIds(navigation.points.slice(0, keyCount).map((p) => p.id));
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white shadow-md hover:bg-sky-500 transition cursor-pointer"
              >
                🎯 Doporučená trasa (3 body)
              </button>
            ) : (
              <a
                href={isLocationSelectionPhase ? '#nav-points-section' : '#navigation-pricing-heading'}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-4 py-2 text-xs font-black shadow-lg transition active:scale-95 cursor-pointer"
              >
                <CheckCircle2 size={15} />
                Potvrdit výběr ({activePoints.length} {activePoints.length === 1 ? 'bod' : activePoints.length < 5 ? 'body' : 'bodů'})
              </a>
            )}
          </div>
        </div>
      </aside>
    </section>
  );
}

