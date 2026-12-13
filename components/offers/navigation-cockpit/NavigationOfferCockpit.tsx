'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import type { OfferView } from '@/lib/offers/view-model';
import { NavigationSignVisualizer } from '@/components/navigation-documentation/NavigationSignVisualizer';
import { compressImageFile } from '@/lib/image-compress';
import {
  isRestrictedHighwayOr1stClassRoad,
  isOstravaRestrictedZone,
  evaluateNavigationZoning,
} from '@/lib/ai-offers/navigation-constraints';
import { formatNavigationPositionName } from '@/lib/navigation/navigation-naming';
import {
  inferArrowDirectionFromRoute,
  formatNavigationPointDetails,
  formatNavigationDistance,
  extractCleanStreetName,
} from '@/lib/ai-offers/route-direction-helper';
import {
  CARRIER_PIN_COLORS,
  detectCarrierCategory,
  formatNavigationPointDesignation,
  getPointPinColor,
  getPointPinVisual,
  parseDistanceTextToManual,
} from '@/lib/offers/navigation-carrier-types';
import type {
  ClientOption,
  DraftPoint,
  DraftTarget,
  NavigationWorkflowStep,
  PresentationSettings,
  CatalogRates,
} from './types';
import { TARGET_COLORS } from './types';
import {
  type RentalDurationMonths,
  inferDurationMonthsFromDates,
  addMonthsToDate,
  DEFAULT_NAVIGATION_RATES,
  detectPointMountingType,
  resolveNavigationCatalogRates,
  type NavigationPriceRuleLike,
} from '@/lib/offers/navigation-pricing';
import { NavigationOfferStepHeader } from './NavigationOfferStepHeader';
import { NavigationOfferBasicsStep } from './NavigationOfferBasicsStep';
import { NavigationTargetsStep } from './NavigationTargetsStep';
import { NavigationMapStep } from './NavigationMapStep';
import { NavigationPricingStep } from './NavigationPricingStep';
import { NavigationOfferReviewStep } from './NavigationOfferReviewStep';
import { NavigationCommandBar } from './NavigationCommandBar';

import type { ExistingInstalledMapBoardItem } from '../GoogleNavigationOfferMap';

export interface NavigationExpansionContext {
  navigationOrderId: string;
  orderNumber: string;
  clientId: string;
  clientName: string;
  city: string;
  targetName: string;
  targetAddress: string | null;
  targetLatitude: number;
  targetLongitude: number;
  existingBoards: ExistingInstalledMapBoardItem[];
}

export interface NavigationOfferCockpitProps {
  clients: ClientOption[];
  initialOffer?: OfferView;
  initialClientId?: string;
  organizationId?: string;
  initialMode?: 'LOCATION_SELECTION' | 'PRICED_QUOTE';
  expansionContext?: NavigationExpansionContext | null;
  initialExistingBoards?: ExistingInstalledMapBoardItem[];
  openDirectlyOnMap?: boolean;
}

export function NavigationOfferCockpit({
  clients: initialClients,
  initialOffer,
  initialClientId,
  organizationId,
  initialMode,
  expansionContext,
  initialExistingBoards = [],
  openDirectlyOnMap = false,
}: NavigationOfferCockpitProps) {
  const router = useRouter();
  const [clients, setClients] = useState<ClientOption[]>(initialClients);
  const [showExistingBoardsList, setShowExistingBoardsList] = useState(false);
  const [liveExpansionContext, setLiveExpansionContext] = useState<NavigationExpansionContext | null>(
    expansionContext ?? null
  );
  const [liveExistingBoards, setLiveExistingBoards] = useState<ExistingInstalledMapBoardItem[]>(() =>
    initialExistingBoards.length > 0
      ? initialExistingBoards
      : expansionContext?.existingBoards ?? []
  );

  // 1. Core Offer Basics
  const [clientId, setClientId] = useState(
    initialOffer?.clientId ?? expansionContext?.clientId ?? initialClientId ?? ''
  );
  const [title, setTitle] = useState(
    initialOffer?.title ??
      (expansionContext ? `Rozšíření navigace – ${expansionContext.clientName}` : 'Navigační kampaň')
  );
  const [campaignName, setCampaignName] = useState(
    initialOffer?.campaignName ??
      (expansionContext ? `Rozšíření navigace – ${expansionContext.clientName}` : 'Navigační značení')
  );
  const [city, setCity] = useState(
    initialOffer?.navigation?.city ?? expansionContext?.city ?? 'Ostrava'
  );
  const [validUntil, setValidUntil] = useState(initialOffer?.validUntil ?? '');
  const [dateFrom, setDateFrom] = useState((initialOffer?.campaignStrategy as Record<string, unknown> | null)?.dateFrom as string ?? '');
  const [dateTo, setDateTo] = useState((initialOffer?.campaignStrategy as Record<string, unknown> | null)?.dateTo as string ?? '');

  // Rental Duration State (1, 3, 6, 12, 24, 36 months)
  const [rentalDuration, setRentalDuration] = useState<RentalDurationMonths>(() => {
    const rawMonths = (initialOffer?.campaignStrategy as Record<string, unknown> | null)?.rentalDurationMonths;
    if (typeof rawMonths === 'number' && [1, 3, 6, 12, 24, 36].includes(rawMonths)) {
      return rawMonths as RentalDurationMonths;
    }
    const dFrom = ((initialOffer?.campaignStrategy as Record<string, unknown> | null)?.dateFrom as string | undefined) || initialOffer?.items?.[0]?.dateFrom;
    const dTo = ((initialOffer?.campaignStrategy as Record<string, unknown> | null)?.dateTo as string | undefined) || initialOffer?.items?.[0]?.dateTo;
    return inferDurationMonthsFromDates(dFrom, dTo);
  });

  function handleRentalDurationChange(months: RentalDurationMonths) {
    setRentalDuration(months);
    setHasUnsavedChanges(true);
    if (dateFrom) {
      const calculatedDateTo = addMonthsToDate(dateFrom, months);
      if (calculatedDateTo) {
        setDateTo(calculatedDateTo);
      }
    }
  }

  // 2. Proposal Mode (Fáze 1 vs Fáze 2)
  const defaultMode: 'LOCATION_SELECTION' | 'PRICED_QUOTE' =
    initialMode ||
    (initialOffer?.navigation?.proposalMode === 'PRICED_QUOTE' ? 'PRICED_QUOTE' : 'LOCATION_SELECTION');
  const [proposalMode, setProposalMode] = useState<'LOCATION_SELECTION' | 'PRICED_QUOTE'>(defaultMode);

  // 3. Workflow Steps
  const initialStep: NavigationWorkflowStep =
    initialMode === 'PRICED_QUOTE'
      ? 'PRICING_OR_REVIEW'
      : openDirectlyOnMap && !initialOffer
      ? 'MAP_POINTS'
      : initialOffer?.navigation?.targets && initialOffer.navigation.targets.length > 0
      ? 'TARGETS'
      : 'BASICS';
  const [currentStep, setCurrentStep] = useState<NavigationWorkflowStep>(initialStep);

  // 4. Targets Setup
  const [targets, setTargets] = useState<DraftTarget[]>(() => {
    if (initialOffer?.navigation?.targets && initialOffer.navigation.targets.length > 0) {
      return initialOffer.navigation.targets.map((t, idx) => ({
        id: t.id || `target-${idx + 1}`,
        stableKey: t.stableKey || undefined,
        name: t.name || `Prodejna ${idx + 1}`,
        address: t.address || '',
        latitude: t.latitude || 49.8346,
        longitude: t.longitude || 18.282,
        note: t.note || '',
        photoUrl: t.photoUrl || null,
        color: (t as { color?: string }).color || TARGET_COLORS[idx % TARGET_COLORS.length],
      }));
    }
    if (expansionContext) {
      return [
        {
          id: 'target-1',
          stableKey: 'target-1',
          name: expansionContext.targetName || expansionContext.clientName,
          address: expansionContext.targetAddress || expansionContext.city,
          latitude: expansionContext.targetLatitude || 49.8346,
          longitude: expansionContext.targetLongitude || 18.282,
          note: `Rozšíření stávající navigace (${expansionContext.orderNumber})`,
          photoUrl: null,
          color: TARGET_COLORS[0],
        },
      ];
    }
    if (initialOffer?.navigation?.targetName) {
      return [
        {
          id: 'target-1',
          stableKey: 'target-1',
          name: initialOffer.navigation.targetName,
          address: initialOffer.navigation.targetAddress || '',
          latitude: initialOffer.navigation.targetLatitude || 49.8346,
          longitude: initialOffer.navigation.targetLongitude || 18.282,
          note: initialOffer.navigation.targetNote || '',
          photoUrl: initialOffer.navigation.targetPhotoUrl || null,
          color: TARGET_COLORS[0],
        },
      ];
    }
    return [
      {
        id: 'target-1',
        stableKey: 'target-1',
        name: 'Prodejna 1',
        address: '',
        latitude: 49.8346,
        longitude: 18.282,
        color: TARGET_COLORS[0],
      },
    ];
  });

  // 5. Points Setup
  const [points, setPoints] = useState<DraftPoint[]>(() => {
    if (initialOffer?.navigation?.points && initialOffer.navigation.points.length > 0) {
      return initialOffer.navigation.points.map((p, idx) => ({
        id: p.id || `point-${idx + 1}`,
        stableKey: p.stableKey || undefined,
        label: p.label || `Navigační bod ${idx + 1}`,
        latitude: p.latitude,
        longitude: p.longitude,
        address: p.address || '',
        navigationType: p.navigationType || 'Směrová tabule',
        variant: p.variant || (initialOffer.navigation?.city === 'Havířov' ? 'Havířov – atyp s horním půlkruhem' : '670 × 900 mm'),
        orientation: p.orientation || '',
        quantity: String(p.quantity || 1),
        unitPrice: String(p.unitPrice || '0'),
        framePrice: String(p.framePrice || '0'),
        productionPrice: String(p.productionPrice || '0'),
        installationPrice: String(p.installationPrice || '0'),
        removalPrice: String(p.removalPrice || '0'),
        internalNote: p.internalNote || '',
        clientNote: p.clientNote || '',
        targetId: p.targetId || p.navigationTargetId || targets[0]?.id,
        targetLatitude: p.targetLatitude != null ? p.targetLatitude : undefined,
        targetLongitude: p.targetLongitude != null ? p.targetLongitude : undefined,
        calculatedDistanceMeters: p.calculatedDistanceMeters || undefined,
        manualDistanceValue: p.manualDistanceValue != null ? String(p.manualDistanceValue) : '',
        manualDistanceUnit: p.manualDistanceUnit === 'KILOMETERS' ? 'KILOMETERS' : 'METERS',
        distanceSource: p.distanceSource === 'MANUAL' ? 'MANUAL' : 'CALCULATED',
        arrowDirectionEnum: (p.arrowDirectionEnum as DraftPoint['arrowDirectionEnum']) || 'STRAIGHT',
        routePolyline: p.routePolyline || undefined,
        pillarNumber: p.pillarNumber || '',
        pillarType: p.pillarType || '',
        sitePhotoId: p.sitePhotoId || undefined,
        sitePhotoUrl: p.sitePhotoUrl || undefined,
        visualizedPhotoUrl: p.visualizedPhotoUrl || undefined,
        visualizationConfig: p.visualizationConfig || null,
        color: p.color || undefined,
        isSelectedByClient: p.isSelectedByClient !== false,
        isLabelManual: p.isLabelManual === true,
        isArrowManual: p.isArrowManual === true,
      }));
    }
    return [];
  });

  // 6. Presentation Settings & Notes
  const rawPres = (initialOffer?.campaignStrategy as Record<string, unknown> | null)?.presentationSettings as Record<string, unknown> | null;
  const [presentationSettings, setPresentationSettings] = useState<PresentationSettings>({
    cityConfirmed: rawPres?.cityConfirmed === true,
    showGraphicProofBadge: rawPres?.showGraphicProofBadge !== false,
    showReferences: rawPres?.showReferences !== false,
    showRealizations: rawPres?.showRealizations !== false,
    showPartnershipGuarantee: rawPres?.showPartnershipGuarantee !== false,
    showAboutCompany: rawPres?.showAboutCompany !== false,
  });

  const [graphicArtworkUrl, setGraphicArtworkUrl] = useState(initialOffer?.navigation?.graphicArtworkUrl ?? '');
  const [includeGraphicProof, setIncludeGraphicProof] = useState(initialOffer?.navigation?.includeGraphicProof !== false);
  const [internalNote, setInternalNote] = useState(initialOffer?.internalNote ?? '');
  const [clientMessage, setClientMessage] = useState(initialOffer?.clientMessage ?? '');

  // 7. UI & Interaction state
  const [mode, setMode] = useState<'target' | 'point'>('point');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [recalculatingRoutes, setRecalculatingRoutes] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [activeVisualizerPointId, setActiveVisualizerPointId] = useState<string | null>(null);
  const [savedOfferId, setSavedOfferId] = useState<string | undefined>(initialOffer?.id);
  const [savedPortalToken, setSavedPortalToken] = useState<string | undefined>(initialOffer?.portalToken);

  // Catalog rules and resolved rates
  const [catalogRules, setCatalogRules] = useState<NavigationPriceRuleLike[]>([]);
  const [catalogDefaults, setCatalogDefaults] = useState<CatalogRates>(DEFAULT_NAVIGATION_RATES);

  const selectedClient = clients.find((c) => c.id === clientId);

  // Load catalog price rules
  useEffect(() => {
    async function loadCatalog() {
      try {
        const resRules = await fetch('/api/offer-price-rules');
        if (resRules.ok) {
          const rules = await resRules.json();
          const rulesArray = Array.isArray(rules) ? (rules as NavigationPriceRuleLike[]) : [];
          setCatalogRules(rulesArray);
          const resolved = resolveNavigationCatalogRates(rulesArray, {
            clientSegment: selectedClient?.pricingSegment,
            city: city || initialOffer?.navigation?.city,
          });
          setCatalogDefaults(resolved);
        } else {
          setCatalogDefaults(DEFAULT_NAVIGATION_RATES);
        }
      } catch {
        setCatalogDefaults(DEFAULT_NAVIGATION_RATES);
      }
    }
    void loadCatalog();
  }, []);

  // Update catalog defaults when selected client or city changes
  useEffect(() => {
    if (catalogRules.length === 0) return;
    const resolved = resolveNavigationCatalogRates(catalogRules, {
      clientSegment: selectedClient?.pricingSegment,
      city: city || initialOffer?.navigation?.city,
    });
    setCatalogDefaults(resolved);
  }, [catalogRules, selectedClient?.pricingSegment, city, initialOffer?.navigation?.city]);

  // Dynamically load existing hanging navigation boards whenever clientId changes
  const initialLoadedClientRef = useRef<string>(
    (initialExistingBoards.length > 0 || expansionContext) ? (expansionContext?.clientId ?? initialOffer?.clientId ?? initialClientId ?? '') : ''
  );
  useEffect(() => {
    if (!clientId) {
      setLiveExistingBoards([]);
      setLiveExpansionContext(null);
      return;
    }
    if (initialLoadedClientRef.current === clientId) {
      return;
    }
    let cancelled = false;
    async function loadClientExistingBoards() {
      try {
        const res = await fetch(`/api/navigation/client-boards?clientId=${encodeURIComponent(clientId)}`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          existingBoards?: ExistingInstalledMapBoardItem[];
          expansionContext?: NavigationExpansionContext | null;
        };
        if (cancelled) return;
        initialLoadedClientRef.current = clientId;
        const boards = Array.isArray(data.existingBoards) ? data.existingBoards : [];
        setLiveExistingBoards(boards);
        setLiveExpansionContext(data.expansionContext ?? null);

        if (data.expansionContext && !initialOffer) {
          const ctx = data.expansionContext;
          setCity((prev) => (prev && prev !== 'Ostrava' ? prev : ctx.city || prev));
          setTargets((prev) => {
            if (prev.length === 1 && prev[0].name === 'Prodejna 1' && !prev[0].address) {
              return [
                {
                  ...prev[0],
                  name: ctx.targetName || ctx.clientName,
                  address: ctx.targetAddress || ctx.city,
                  latitude: ctx.targetLatitude || 49.8346,
                  longitude: ctx.targetLongitude || 18.282,
                },
              ];
            }
            return prev;
          });
        }
      } catch {
        // Non-blocking
      }
    }
    void loadClientExistingBoards();
    return () => {
      cancelled = true;
    };
  }, [clientId, initialOffer]);

  // Apply catalog rates to all points
  function applyCatalogRatesToAllPoints() {
    const segment = selectedClient?.pricingSegment || 'COMMERCIAL';
    const effectiveCity = city || initialOffer?.navigation?.city || 'Ostrava';

    setPoints((curr) =>
      curr.map((p) => {
        const mountingType = detectPointMountingType(p);
        const rates = resolveNavigationCatalogRates(catalogRules, {
          clientSegment: segment,
          city: effectiveCity,
          mountingType,
        });
        return {
          ...p,
          unitPrice: rates.rentalPrice,
          framePrice: rates.framePrice,
          productionPrice: rates.productionPrice,
          installationPrice: rates.installationPrice,
          removalPrice: rates.removalPrice,
        };
      })
    );

    const sampleRates = resolveNavigationCatalogRates(catalogRules, {
      clientSegment: segment,
      city: effectiveCity,
    });
    const clientDesc = selectedClient ? `${selectedClient.name} (${segment})` : `Segment ${segment}`;
    setMessage(
      `✓ Ceníkové sazby načteny pro ${points.length} bodů dle ceníku klienta [${clientDesc}] (roční nájem: ${sampleRates.rentalPrice} Kč/rok, rám: ${sampleRates.framePrice} Kč, tisk: ${sampleRates.productionPrice} Kč, montáž: ${sampleRates.installationPrice} Kč, demontáž: ${sampleRates.removalPrice} Kč).`
    );
    setHasUnsavedChanges(true);
  }

  // Apply catalog rates to single point
  function applyCatalogRatesToPoint(pointId: string) {
    const segment = selectedClient?.pricingSegment || 'COMMERCIAL';
    const effectiveCity = city || initialOffer?.navigation?.city || 'Ostrava';

    setPoints((curr) =>
      curr.map((p) => {
        if (p.id !== pointId) return p;
        const mountingType = detectPointMountingType(p);
        const rates = resolveNavigationCatalogRates(catalogRules, {
          clientSegment: segment,
          city: effectiveCity,
          mountingType,
        });
        return {
          ...p,
          unitPrice: rates.rentalPrice,
          framePrice: rates.framePrice,
          productionPrice: rates.productionPrice,
          installationPrice: rates.installationPrice,
          removalPrice: rates.removalPrice,
        };
      })
    );
    setMessage(`✓ Ceníkové sazby načteny pro vybraný bod dle ceníku klienta.`);
    setHasUnsavedChanges(true);
  }

  // Reverse geocoding helper
  async function reverseGeocodeLocation(lat: number, lng: number): Promise<string> {
    try {
      const res = await fetch(`/api/geocode?lat=${lat}&lng=${lng}`);
      if (!res.ok) return '';
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) return data[0].label || '';
      if (data?.label) return String(data.label);
      return '';
    } catch {
      return '';
    }
  }

  // Client-side DirectionsService helper for browser fallback
  function computeBrowserDirectionsRoute(
    fromLat: number,
    fromLng: number,
    toLat: number,
    toLng: number
  ): Promise<{ calculatedDistanceMeters?: number; routePolyline?: string; routeDistanceMeters?: number } | null> {
    return new Promise((resolve) => {
      try {
        if (typeof window === 'undefined') return resolve(null);
        const maps = window.google?.maps as unknown as {
          DirectionsService?: new () => {
            route: (
              request: Record<string, unknown>,
              callback: (
                result: {
                  routes?: Array<{
                    overview_polyline?: string | { points?: string };
                    legs?: Array<{ distance?: { value?: number } }>;
                  }>;
                } | null,
                status: string
              ) => void
            ) => void;
          };
          TravelMode?: { DRIVING?: string };
        };
        if (!maps?.DirectionsService) return resolve(null);

        new maps.DirectionsService().route(
          {
            origin: { lat: fromLat, lng: fromLng },
            destination: { lat: toLat, lng: toLng },
            travelMode: maps.TravelMode?.DRIVING || 'DRIVING',
          },
          (result, status) => {
            if (status === 'OK' && result?.routes?.[0]) {
              const first = result.routes[0];
              const rawPoly = first.overview_polyline;
              const polyline = typeof rawPoly === 'string' ? rawPoly : rawPoly?.points;
              const rawDist = first.legs?.[0]?.distance?.value;
              const rounded =
                typeof rawDist === 'number' && rawDist > 0 ? Math.max(50, Math.round(rawDist / 50) * 50) : undefined;
              return resolve({
                calculatedDistanceMeters: rounded,
                routeDistanceMeters: rounded,
                routePolyline: polyline || undefined,
              });
            }
            resolve(null);
          }
        );
      } catch {
        resolve(null);
      }
    });
  }

  // Google Routes calculation (server-side with client-side fallback)
  async function fetchRouteInfo(
    fromLat: number,
    fromLng: number,
    toLat: number,
    toLng: number
  ): Promise<{ calculatedDistanceMeters?: number; routePolyline?: string; routeDistanceMeters?: number }> {
    // 1. Primary: Server-side Google Routes API (/api/navigation-routes)
    try {
      const res = await fetch('/api/navigation-routes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ originLat: fromLat, originLng: fromLng, destLat: toLat, destLng: toLng }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.status === 'OK' && typeof data.distanceMeters === 'number' && data.polyline) {
          const rounded = Math.max(50, Math.round(data.distanceMeters / 50) * 50);
          return {
            calculatedDistanceMeters: rounded,
            routeDistanceMeters: rounded,
            routePolyline: data.polyline,
          };
        }
      }
    } catch {
      /* fallback to client DirectionsService below */
    }

    // 2. Fallback: Browser DirectionsService using loaded Google Maps SDK
    try {
      const clientRoute = await computeBrowserDirectionsRoute(fromLat, fromLng, toLat, toLng);
      if (clientRoute && clientRoute.routePolyline) {
        return clientRoute;
      }
    } catch {
      /* fallback empty */
    }

    return {};
  }

  // Recalculate routes, directions, zoning, and naming for all points (AI Kontrola)
  async function recalculateAllRoutes(targetList = targets) {
    setRecalculatingRoutes(true);
    setMessage('✨ AI kontrola: Přepočítávám reálné trasy, směrové šipky a ověřuji zóny...');
    try {
      let zoningAlertCount = 0;
      const updated = await Promise.all(
        points.map(async (p, idx) => {
          const ptTarget = targetList.find((t) => t.id === p.targetId) || targetList[0];
          if (!ptTarget?.latitude || !ptTarget?.longitude) return p;

          // 1. Driving route calculation
          const info = await fetchRouteInfo(p.latitude, p.longitude, ptTarget.latitude, ptTarget.longitude);

          // 2. Truthful arrow direction from geometry (preserve user's manual arrow if set)
          let arrowDir = p.arrowDirectionEnum;
          let turnText: 'vpravo' | 'vlevo' | 'rovně' = 'rovně';
          let turnVerb = 'Pokračovat rovně';
          if (info.routePolyline) {
            const inferred = inferArrowDirectionFromRoute(
              { latitude: p.latitude, longitude: p.longitude },
              { latitude: ptTarget.latitude, longitude: ptTarget.longitude },
              info.routePolyline
            );
            if (!p.isArrowManual) {
              arrowDir = inferred.arrowDirection;
              turnText = inferred.turnText;
              turnVerb = inferred.turnVerb;
            } else {
              turnText =
                arrowDir === 'LEFT' || arrowDir === 'SLANTED_LEFT'
                  ? 'vlevo'
                  : arrowDir === 'RIGHT' || arrowDir === 'SLANTED_RIGHT'
                  ? 'vpravo'
                  : 'rovně';
              turnVerb =
                turnText === 'vlevo'
                  ? 'Odbočit vlevo'
                  : turnText === 'vpravo'
                  ? 'Odbočit vpravo'
                  : 'Pokračovat rovně';
            }
          }

          // 3. Address resolution
          let addr = p.address;
          if (!addr || addr.startsWith('[') || addr.includes('Příjezdový bod')) {
            const fresh = await reverseGeocodeLocation(p.latitude, p.longitude);
            if (fresh) {
              addr = fresh;
            } else if (addr) {
              addr = addr.replace(/^\[.*?\]\s*/g, '').replace(/^(Příjezdový\s+bod|Rozhodovací\s+bod|Navigační\s+bod)\s*(na|v|po)?\s*/i, '').trim();
            }
          }
          const streetPart = extractCleanStreetName(addr || p.address) || (city || 'město');

          // 4. Municipal zoning evaluation
          const zoning = evaluateNavigationZoning({
            latitude: p.latitude,
            longitude: p.longitude,
            addressText: addr || streetPart,
            city,
          });
          if (!zoning.isAllowed) {
            zoningAlertCount++;
          }

          // 5. Real road distance & canonical label
          const distMeters = info.calculatedDistanceMeters ?? p.calculatedDistanceMeters;
          const canonicalLabel = formatNavigationPositionName({
            positionNumber: idx + 1,
            street: streetPart,
            city,
            distanceMeters: distMeters,
            direction: turnText,
          });

          // 6. Circuit tagging and truthful rationale
          const simpleArrow: 'LEFT' | 'RIGHT' | 'STRAIGHT' =
            arrowDir === 'LEFT' || arrowDir === 'SLANTED_LEFT'
              ? 'LEFT'
              : arrowDir === 'RIGHT' || arrowDir === 'SLANTED_RIGHT'
              ? 'RIGHT'
              : 'STRAIGHT';

          const circuit = (distMeters || 1000) <= 750 ? 'INNER' : 'OUTER';
          const details = formatNavigationPointDetails({
            circuit,
            streetPart,
            arrowDirection: simpleArrow,
            turnText,
            turnVerb,
            distanceMeters: distMeters || 0,
            zoning,
            index: idx + 1,
          });

          const updatedClientNote = details.commercialPitch;

          return {
            ...p,
            ...info,
            address: addr || p.address,
            label: p.isLabelManual && p.label.trim() ? p.label : canonicalLabel,
            clientNote: updatedClientNote,
            ...(arrowDir && !p.isArrowManual ? { arrowDirectionEnum: arrowDir } : {}),
            targetId: ptTarget.id,
            targetLatitude: ptTarget.latitude,
            targetLongitude: ptTarget.longitude,
          };
        })
      );
      setPoints(updated);
      setHasUnsavedChanges(true);
      if (zoningAlertCount > 0) {
        setMessage(
          `⚠️ AI zkontrolovala všech ${updated.length} bodů: trasy, směrové šipky a vzdálenosti byly aktualizovány. Pozor: ${zoningAlertCount} bodů leží v regulované/historické zóně města!`
        );
      } else {
        setMessage(
          `✓ AI zkontrolovala všech ${updated.length} bodů: trasy, směrové šipky (vpravo/vlevo/rovně), vzdálenosti i směrová rčení byla úspěšně aktualizována podle pravdy.`
        );
      }
    } catch {
      setMessage('Chyba při AI kontrole tras a směrových rčení.');
    } finally {
      setRecalculatingRoutes(false);
    }
  }

  // Add point on map click or button
  async function handleMapClick(lat: number, lng: number, passedAddress?: string) {
    if (mode === 'target') {
      const active = targets[0];
      if (active) {
        setTargets(targets.map((t) => (t.id === active.id ? { ...t, latitude: lat, longitude: lng, address: passedAddress || t.address } : t)));
        setMode('point');
      }
      return;
    }

    let addr = passedAddress;
    if (!addr) {
      addr = await reverseGeocodeLocation(lat, lng);
    }

    const streetPart = addr ? addr.split(',')[0]?.trim() : '';

    const nextIdx = points.length + 1;
    const defaultVariant = city === 'Havířov' ? 'Havířov – atyp s horním půlkruhem' : '670 × 900 mm';
    const ptTarget = targets[0];

    let routeInfo: { calculatedDistanceMeters?: number; routePolyline?: string; routeDistanceMeters?: number } = {};
    let arrowDir: 'LEFT' | 'RIGHT' | 'STRAIGHT' = 'STRAIGHT';
    if (ptTarget?.latitude && ptTarget?.longitude) {
      routeInfo = await fetchRouteInfo(lat, lng, ptTarget.latitude, ptTarget.longitude);
      if (routeInfo.routePolyline) {
        const inferred = inferArrowDirectionFromRoute(
          { latitude: lat, longitude: lng },
          { latitude: ptTarget.latitude, longitude: ptTarget.longitude },
          routeInfo.routePolyline
        );
        arrowDir = inferred.arrowDirection;
      }
    }

    const autoLabel = formatNavigationPositionName({
      positionNumber: nextIdx,
      street: streetPart || addr || city,
      city,
      distanceMeters: routeInfo.calculatedDistanceMeters,
      direction: arrowDir === 'LEFT' ? 'vlevo' : arrowDir === 'RIGHT' ? 'vpravo' : 'rovně',
    });

    const newPoint: DraftPoint = {
      id: `point-${Date.now()}`,
      label: autoLabel,
      latitude: lat,
      longitude: lng,
      address: addr,
      navigationType: 'Směrová tabule',
      variant: defaultVariant,
      quantity: '1',
      unitPrice: catalogDefaults.rentalPrice || '0',
      framePrice: catalogDefaults.framePrice || '0',
      productionPrice: catalogDefaults.productionPrice || '0',
      installationPrice: catalogDefaults.installationPrice || '0',
      removalPrice: catalogDefaults.removalPrice || '0',
      targetId: ptTarget?.id,
      targetLatitude: ptTarget?.latitude,
      targetLongitude: ptTarget?.longitude,
      arrowDirectionEnum: arrowDir,
      isSelectedByClient: true,
      ...routeInfo,
    };

    setPoints((curr) => [...curr, newPoint]);
    setHasUnsavedChanges(true);
  }

  function handleAddPoint() {
    const refLat = points[points.length - 1]?.latitude || targets[0]?.latitude || 49.8346;
    const refLng = points[points.length - 1]?.longitude || targets[0]?.longitude || 18.282;
    void handleMapClick(refLat + 0.001, refLng + 0.001);
  }

  async function handlePointMove(
    id: string,
    lat: number,
    lng: number,
    _dist?: number,
    _poly?: string,
    passedAddress?: string
  ) {
    let freshAddress = passedAddress;
    if (!freshAddress) {
      freshAddress = await reverseGeocodeLocation(lat, lng);
    }

    const currentPoint = points.find((p) => p.id === id);
    const ptTarget = targets.find((t) => t.id === currentPoint?.targetId) || targets[0];

    let routeInfo: { calculatedDistanceMeters?: number; routePolyline?: string; routeDistanceMeters?: number } = {};
    let arrowDir: 'LEFT' | 'RIGHT' | 'STRAIGHT' | undefined = undefined;
    if (ptTarget?.latitude && ptTarget?.longitude) {
      routeInfo = await fetchRouteInfo(lat, lng, ptTarget.latitude, ptTarget.longitude);
      if (routeInfo.routePolyline) {
        const inferred = inferArrowDirectionFromRoute(
          { latitude: lat, longitude: lng },
          { latitude: ptTarget.latitude, longitude: ptTarget.longitude },
          routeInfo.routePolyline
        );
        arrowDir = inferred.arrowDirection;
      }
    }

    setPoints((curr) =>
      curr.map((p) =>
        p.id === id
          ? {
              ...p,
              latitude: lat,
              longitude: lng,
              ...(freshAddress ? { address: freshAddress } : {}),
              ...routeInfo,
              ...(arrowDir && !p.isArrowManual ? { arrowDirectionEnum: arrowDir } : {}),
            }
          : p
      )
    );
    setHasUnsavedChanges(true);
  }

  async function handleUploadSitePhoto(pointId: string, file: File) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setMessage('Fotografie musí být JPG, PNG nebo WebP do 5 MB.');
      return;
    }
    const persisted = initialOffer?.navigation?.points.some((p) => p.id === pointId);
    if (!persisted) {
      setMessage('Nejprve nabídku uložte jako koncept. Poté lze nahrát fotografie.');
      return;
    }

    try {
      const form = new FormData();
      form.set('file', file);
      form.set('navigationPointId', pointId);
      form.set('type', 'LOCATION');
      const res = await fetch('/api/photos', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok || !data.id || !data.url) throw new Error(data.error || 'Nahrání selhalo');

      setPoints((curr) =>
        curr.map((p) => (p.id === pointId ? { ...p, sitePhotoId: data.id, sitePhotoUrl: data.url } : p))
      );
      setMessage('✓ Fotografie sloupu byla úspěšně nahrána.');
      setHasUnsavedChanges(true);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Chyba při nahrávání fotografie.');
    }
  }

  // Canonical save method
  async function handleSave(options?: { redirect?: boolean }) {
    const primaryTarget = targets[0];
    if (!primaryTarget || !primaryTarget.latitude || !primaryTarget.longitude) {
      setMessage('Nejprve označte alespoň jedno cílové místo (prodejnu) v mapě.');
      setCurrentStep('TARGETS');
      return;
    }
    if (!primaryTarget.name.trim()) {
      setMessage('Zadejte název cílového místa / prodejny.');
      setCurrentStep('TARGETS');
      return;
    }
    if (points.length === 0) {
      setMessage('Přidejte alespoň jeden navigační bod trasy.');
      setCurrentStep('MAP_POINTS');
      return;
    }

    // Price validation strictly for PRICED_QUOTE mode
    if (
      proposalMode === 'PRICED_QUOTE' &&
      points.some((p) =>
        [p.unitPrice, p.framePrice, p.productionPrice, p.installationPrice, p.removalPrice].some(
          (price) => price.trim() === '' || !Number.isFinite(Number(price)) || Number(price) < 0
        )
      )
    ) {
      setMessage('Doplňte vlastní ceny u všech bodů. Pokud se položka neúčtuje, zadejte výslovně 0.');
      setCurrentStep('PRICING_OR_REVIEW');
      return;
    }

    setSaving(true);
    setMessage('');

    const body = {
      clientId,
      title,
      campaignName,
      validUntil,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      rentalDurationMonths: rentalDuration,
      contactPerson: selectedClient?.contactPerson,
      contactEmail: selectedClient?.email,
      contactPhone: selectedClient?.phone,
      city,
      targetName: primaryTarget.name,
      targetAddress: primaryTarget.address,
      targetLatitude: primaryTarget.latitude,
      targetLongitude: primaryTarget.longitude,
      targetNote: primaryTarget.note || '',
      targetPhotoUrl: primaryTarget.photoUrl || null,
      targets: targets.map((t) => ({
        id: t.id,
        name: t.name,
        address: t.address,
        latitude: t.latitude,
        longitude: t.longitude,
        note: t.note,
        photoUrl: t.photoUrl,
        color: t.color,
      })),
      internalNote,
      clientMessage,
      proposalMode,
      graphicArtworkUrl,
      includeGraphicProof,
      presentationSettings: {
        cityConfirmed: Boolean(city.trim()),
        showGraphicProofBadge: presentationSettings.showGraphicProofBadge,
        showReferences: presentationSettings.showReferences,
        showRealizations: presentationSettings.showRealizations,
        showPartnershipGuarantee: presentationSettings.showPartnershipGuarantee,
        showAboutCompany: presentationSettings.showAboutCompany,
      },
      points: points.map((p) => {
        const effectiveTargetId = p.targetId || targets[0]?.id;
        const ptTarget = targets.find((t) => t.id === effectiveTargetId) || targets[0];
        return {
          ...p,
          targetId: effectiveTargetId,
          navigationTargetId: effectiveTargetId,
          targetLatitude: ptTarget?.latitude,
          targetLongitude: ptTarget?.longitude,
        };
      }),
    };

    const targetOfferIdForRequest = savedOfferId || initialOffer?.id;
    const shouldRedirect = options?.redirect ?? (currentStep === 'PRICING_OR_REVIEW');

    try {
      const res = await fetch(
        targetOfferIdForRequest ? `/api/offers/navigation/${targetOfferIdForRequest}` : '/api/offers/navigation',
        {
          method: targetOfferIdForRequest ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );

      const data = await res.json() as { id?: string; error?: string; token?: string };
      if (!res.ok || !data.id) {
        throw new Error(data.error || 'Uložení navigační nabídky selhalo.');
      }

      const finalOfferId = data.id || targetOfferIdForRequest;
      if (finalOfferId) {
        setSavedOfferId(finalOfferId);
      }
      if (data.token) {
        setSavedPortalToken(data.token);
      }
      setHasUnsavedChanges(false);

      if (shouldRedirect && finalOfferId) {
        setMessage('✓ Navigační nabídka byla úspěšně uložena. Přesměrovávám na přehled...');
        router.push(`/offers/${finalOfferId}`);
        router.refresh();
      } else {
        setMessage('✓ Navigační nabídka byla úspěšně uložena.');
        if (!initialOffer?.id && data.id && typeof window !== 'undefined') {
          window.history.replaceState(null, '', `/offers/${data.id}/navigation/edit`);
        }
        router.refresh();
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Chyba při ukládání nabídky.');
      setSaving(false);
    } finally {
      if (!shouldRedirect) {
        setSaving(false);
      }
    }
  }

  // Step transitions
  const stepOrder: NavigationWorkflowStep[] = ['BASICS', 'TARGETS', 'MAP_POINTS', 'PRICING_OR_REVIEW'];
  const currentIndex = stepOrder.indexOf(currentStep);

  function handleNextStep() {
    if (currentIndex < stepOrder.length - 1) {
      setCurrentStep(stepOrder[currentIndex + 1]);
    }
  }

  function handlePrevStep() {
    if (currentIndex > 0) {
      setCurrentStep(stepOrder[currentIndex - 1]);
    }
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Top back navigation link */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href={
            expansionContext
              ? `/navigation/orders/${expansionContext.navigationOrderId}`
              : savedOfferId || initialOffer?.id
              ? `/offers/${savedOfferId || initialOffer?.id}`
              : '/offers'
          }
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 transition"
        >
          <ArrowLeft size={14} />
          <span>
            {expansionContext
              ? `Zpět na navigační zakázku ${expansionContext.orderNumber}`
              : savedOfferId || initialOffer?.id
              ? 'Zpět na přehled nabídky'
              : 'Zpět na přehled nabídek'}
          </span>
        </Link>
      </div>

      {/* EXPANSION MODE BANNER: EXISTING ACTIVE BOARDS OF THE CLIENT */}
      {liveExistingBoards.length > 0 && (
        <div className="rounded-2xl border border-emerald-300 bg-gradient-to-r from-emerald-50 via-white to-sky-50/70 p-4 shadow-2xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
                  ✓ Klient už má v terénu {liveExistingBoards.length} visících tabulí
                </span>
                {liveExpansionContext && (
                  <span className="text-xs font-black text-slate-900">
                    {liveExpansionContext.clientName}
                    {liveExpansionContext.orderNumber ? ` (${liveExpansionContext.orderNumber})` : ''}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-700">
                Všech <strong>{liveExistingBoards.length} stávajících tabulí, které už visí</strong>, je v kroku <strong>Mapa &amp; body</strong> vykresleno přímo na mapě <strong>zelenými špendlíky (✓1–✓{liveExistingBoards.length})</strong>. Kliknutím do mapy přidáte nové rozšiřující tabule.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {currentStep !== 'MAP_POINTS' && (
                <button
                  type="button"
                  onClick={() => setCurrentStep('MAP_POINTS')}
                  className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-700 transition cursor-pointer shadow-2xs"
                >
                  🗺️ Zobrazit na mapě ({liveExistingBoards.length} visících) →
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowExistingBoardsList((v) => !v)}
                className="rounded-xl border border-emerald-300 bg-white px-3 py-1.5 text-xs font-extrabold text-emerald-900 hover:bg-emerald-50 transition cursor-pointer"
              >
                {showExistingBoardsList
                  ? 'Skrýt seznam ↑'
                  : `Seznam visících (${liveExistingBoards.length}) ↓`}
              </button>
            </div>
          </div>

          {showExistingBoardsList && (
            <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3 border-t border-emerald-200/70 pt-2.5">
              {liveExistingBoards.map((b, i) => (
                <div
                  key={b.id}
                  className="rounded-xl border border-emerald-200/80 bg-white px-2.5 py-1.5 text-[11px] text-slate-700"
                >
                  <span className="font-black text-slate-900">
                    <span className="text-emerald-700 mr-1">✓{i + 1}.</span>
                    {b.label}
                  </span>
                  {b.pillarNumber ? (
                    <span className="ml-1 text-[10px] font-mono text-emerald-800">(sloup {b.pillarNumber})</span>
                  ) : null}
                  {(b.address || b.city) ? (
                    <div className="text-[10px] text-slate-500">
                      {[b.address, b.city].filter(Boolean).join(', ')}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Step Header & Prominent Mode Selector */}
      <NavigationOfferStepHeader
        currentStep={currentStep}
        onStepChange={setCurrentStep}
        proposalMode={proposalMode}
        onProposalModeChange={(newMode) => {
          setProposalMode(newMode);
          setHasUnsavedChanges(true);
        }}
        targetCount={targets.length}
        pointCount={points.length}
        hasSelectionSubmitted={initialOffer?.navigation?.selectionSubmitted === true}
      />

      {/* Step 1: Basics */}
      {currentStep === 'BASICS' && (
        <NavigationOfferBasicsStep
          clients={clients}
          selectedClientId={clientId}
          onClientChange={(id) => {
            setClientId(id);
            setHasUnsavedChanges(true);
          }}
          campaignName={campaignName}
          onCampaignNameChange={(name) => {
            setCampaignName(name);
            setTitle(name);
            setHasUnsavedChanges(true);
          }}
          city={city}
          onCityChange={(c) => {
            setCity(c);
            setHasUnsavedChanges(true);
          }}
          validUntil={validUntil}
          onValidUntilChange={(val) => {
            setValidUntil(val);
            setHasUnsavedChanges(true);
          }}
          dateFrom={dateFrom}
          onDateFromChange={(val) => {
            setDateFrom(val);
            setHasUnsavedChanges(true);
            if (val && dateTo) {
              setRentalDuration(inferDurationMonthsFromDates(val, dateTo));
            } else if (val && !dateTo) {
              const nextTo = addMonthsToDate(val, rentalDuration);
              if (nextTo) setDateTo(nextTo);
            }
          }}
          dateTo={dateTo}
          onDateToChange={(val) => {
            setDateTo(val);
            setHasUnsavedChanges(true);
            if (dateFrom && val) {
              setRentalDuration(inferDurationMonthsFromDates(dateFrom, val));
            }
          }}
          rentalDuration={rentalDuration}
          onRentalDurationChange={handleRentalDurationChange}
          onClientCreated={(created) => {
            setClients((curr) => [...curr, created]);
          }}
        />
      )}

      {/* Step 2: Targets */}
      {currentStep === 'TARGETS' && (
        <NavigationTargetsStep
          targets={targets}
          onTargetsChange={(nextTargets) => {
            setTargets(nextTargets);
            setHasUnsavedChanges(true);
          }}
          selectedClient={selectedClient}
          points={points}
          onContinueToMap={() => setCurrentStep('MAP_POINTS')}
        />
      )}

      {/* Step 3: Map & Points */}
      {currentStep === 'MAP_POINTS' && (
        <NavigationMapStep
          points={points}
          targets={targets}
          existingInstalledPoints={liveExistingBoards}
          onPointsChange={(nextPoints) => {
            setPoints(nextPoints);
            setHasUnsavedChanges(true);
          }}
          onTargetsChange={(nextTargets) => {
            setTargets(nextTargets);
            setHasUnsavedChanges(true);
          }}
          mode={mode}
          onModeChange={setMode}
          onAddPoint={handleAddPoint}
          onMapClick={handleMapClick}
          onPointMove={handlePointMove}
          onRecalculateRoutes={recalculateAllRoutes}
          recalculatingRoutes={recalculatingRoutes}
          proposalMode={proposalMode}
          onOpenVisualizer={(ptId) => setActiveVisualizerPointId(ptId)}
          onUploadSitePhoto={handleUploadSitePhoto}
          onApplyCatalogRatesToPoint={applyCatalogRatesToPoint}
        />
      )}

      {/* Step 4: Pricing (PRICED_QUOTE) OR Review (LOCATION_SELECTION) */}
      {currentStep === 'PRICING_OR_REVIEW' && (
        <>
          {proposalMode === 'PRICED_QUOTE' ? (
            <NavigationPricingStep
              points={points}
              onPointsChange={(nextPoints) => {
                setPoints(nextPoints);
                setHasUnsavedChanges(true);
              }}
              onApplyCatalogRates={applyCatalogRatesToAllPoints}
              onApplyCatalogRatesToPoint={applyCatalogRatesToPoint}
              hasSelectionSubmitted={initialOffer?.navigation?.selectionSubmitted === true}
              rentalDuration={rentalDuration}
              onRentalDurationChange={handleRentalDurationChange}
              catalogDefaults={catalogDefaults}
              selectedClientName={selectedClient?.name}
              selectedClientSegment={selectedClient?.pricingSegment ?? undefined}
            />
          ) : (
            <NavigationOfferReviewStep
              selectedClient={selectedClient}
              campaignName={campaignName}
              city={city}
              validUntil={validUntil}
              dateFrom={dateFrom}
              dateTo={dateTo}
              targets={targets}
              points={points}
              presentationSettings={presentationSettings}
              onPresentationSettingsChange={(pres) => {
                setPresentationSettings(pres);
                setHasUnsavedChanges(true);
              }}
              graphicArtworkUrl={graphicArtworkUrl}
              onGraphicArtworkUrlChange={(url) => {
                setGraphicArtworkUrl(url);
                setHasUnsavedChanges(true);
              }}
              includeGraphicProof={includeGraphicProof}
              onIncludeGraphicProofChange={(val) => {
                setIncludeGraphicProof(val);
                setHasUnsavedChanges(true);
              }}
              internalNote={internalNote}
              onInternalNoteChange={(note) => {
                setInternalNote(note);
                setHasUnsavedChanges(true);
              }}
              clientMessage={clientMessage}
              onClientMessageChange={(msg) => {
                setClientMessage(msg);
                setHasUnsavedChanges(true);
              }}
              savedOfferId={savedOfferId || initialOffer?.id}
              portalToken={savedPortalToken || initialOffer?.portalToken}
            />
          )}
        </>
      )}

      {/* Sticky Bottom Command Bar */}
      <NavigationCommandBar
        currentStep={currentStep}
        onPrevStep={handlePrevStep}
        onNextStep={handleNextStep}
        onSave={handleSave}
        saving={saving}
        hasUnsavedChanges={hasUnsavedChanges}
        message={message}
        isLastStep={currentStep === 'PRICING_OR_REVIEW'}
      />

      {/* AI Visualizer Modal */}
      {activeVisualizerPointId && (() => {
        const ptIdx = points.findIndex((p) => p.id === activeVisualizerPointId);
        const pt = ptIdx >= 0 ? points[ptIdx] : null;
        if (!pt) return null;
        const desig = formatNavigationPointDesignation(pt, ptIdx, { audience: 'INTERNAL' });
        const initialDist = desig.confirmedDistance || desig.calculatedDistance || '';
        return (
          <NavigationSignVisualizer
            key={pt.id}
            pointLabel={desig.fullTitle}
            initialSignText={campaignName || selectedClient?.name || 'Navigace'}
            distanceText={initialDist}
            arrowDirectionEnum={pt.arrowDirectionEnum || 'STRAIGHT'}
            orientation={pt.orientation || 'Jednostranná'}
            initialPhotoUrl={pt.sitePhotoUrl || null}
            initialConfig={pt.visualizationConfig ?? null}
            isDistanceConfirmed={desig.isDistanceConfirmed}
            onClose={() => setActiveVisualizerPointId(null)}
            onSaveVisualization={(dataUrl, savedConfig, syncedFields) => {
              const parsedDist = syncedFields?.distanceText
                ? parseDistanceTextToManual(syncedFields.distanceText)
                : null;
              setPoints((curr) =>
                curr.map((p) => {
                  if (p.id !== activeVisualizerPointId) return p;
                  return {
                    ...p,
                    visualizedPhotoUrl: dataUrl,
                    visualizationConfig: savedConfig ?? p.visualizationConfig ?? null,
                    ...(parsedDist
                      ? {
                          manualDistanceValue: parsedDist.value,
                          manualDistanceUnit: parsedDist.unit,
                          distanceSource: 'MANUAL' as const,
                        }
                      : {}),
                    ...(syncedFields?.arrowDirectionEnum
                      ? {
                          arrowDirectionEnum: syncedFields.arrowDirectionEnum as DraftPoint['arrowDirectionEnum'],
                          isArrowManual: true,
                        }
                      : {}),
                  };
                })
              );
              setActiveVisualizerPointId(null);
              setHasUnsavedChanges(true);
            }}
          />
        );
      })()}
    </div>
  );
}
