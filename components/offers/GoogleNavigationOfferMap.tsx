'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, MapPin, AlertCircle, RefreshCw, Layers, Eye, ExternalLink, X } from 'lucide-react';
import {
  NavigationPointMap,
  type NavigationMapPoint,
  type ExistingInstalledMapBoardItem,
} from './NavigationPointMap';
import { OSTRAVA_RESTRICTED_ZONES_GEOJSON } from '@/lib/maps/ostrava-restricted-zones-data';
import { OSTRAVA_HERITAGE_ZONES_GEOJSON } from '@/lib/maps/ostrava-heritage-zones-data';
import { getPointPinColor, getPointPinVisual } from '@/lib/offers/navigation-carrier-types';
import { evaluateNavigationZoning } from '@/lib/ai-offers/navigation-constraints';

export type { ExistingInstalledMapBoardItem };

declare global {
  interface Window {
    google?: {
      maps: {
        Map: new (element: HTMLElement, options: Record<string, unknown>) => unknown;
        Marker: new (options: Record<string, unknown>) => {
          setMap: (map: unknown) => void;
          addListener: (event: string, handler: (e: { latLng?: { lat: () => number; lng: () => number } }) => void) => void;
        };
        Polyline: new (options: Record<string, unknown>) => {
          setMap: (map: unknown) => void;
        };
        Polygon?: new (options: Record<string, unknown>) => {
          setMap: (map: unknown) => void;
        };
        LatLngBounds: new () => {
          extend: (point: { lat: number; lng: number }) => void;
        };
        Point: new (x: number, y: number) => unknown;
        geometry?: {
          encoding?: {
            decodePath: (encoded: string) => Array<{ lat: () => number; lng: () => number }>;
          };
        };
        Geocoder?: new () => {
          geocode: (
            request: { location: { lat: number; lng: number } },
            callback: (results: Array<{ formatted_address: string }> | null, status: string) => void
          ) => void;
        };
      };
    };
  }
}

export type GoogleOfferMapPoint = NavigationMapPoint & {
  arrowDirectionEnum?: string;
  pillarNumber?: string;
  pillarType?: string;
  routePolyline?: string;
  calculatedDistanceMeters?: number;
  targetId?: string;
  targetLatitude?: number;
  targetLongitude?: number;
};

export type SuggestedNavigationPoint = {
  id: string;
  title: string;
  latitude: number;
  longitude: number;
  score: number;
  reasons: string[];
  distanceMeters?: number;
  routeDurationSeconds?: number;
  routePolyline?: string;
  arrowDirection?: 'LEFT' | 'RIGHT' | 'STRAIGHT';
  circuit?: 'INNER' | 'OUTER';
  circuitLabel?: string;
};

type SearchResultItem = {
  placeId: string;
  title: string;
  subtitle: string;
  latitude: number;
  longitude: number;
};

export type NavigationMapTarget = {
  id?: string;
  latitude: number;
  longitude: number;
  label: string;
  address?: string;
  placeId?: string;
  color?: string;
};

export function GoogleNavigationOfferMap({
  target,
  targets,
  points,
  existingInstalledPoints = [],
  mode,
  onTargetSelect,
  onPointMove,
  onMapClick,
  compact = false,
  readOnly = false,
  userLocation,
  suggestionCount,
  maxRadiusKm = 5,
  onSuggestedPoints,
  selectedPointId,
  selectedPointIds,
  focusedExistingPointId,
  onPointClick,
  onExistingPointClick,
}: {
  target?: NavigationMapTarget;
  targets?: NavigationMapTarget[];
  points: GoogleOfferMapPoint[];
  existingInstalledPoints?: ExistingInstalledMapBoardItem[];
  mode: 'target' | 'point';
  onTargetSelect: (place: { label: string; address: string; latitude: number; longitude: number; placeId?: string }, targetId?: string) => void;
  onPointMove: (id: string, latitude: number, longitude: number, calculatedDistanceMeters?: number, polyline?: string, address?: string) => void;
  onMapClick: (latitude: number, longitude: number, address?: string) => void;
  compact?: boolean;
  readOnly?: boolean;
  userLocation?: { latitude: number; longitude: number };
  suggestionCount?: number;
  maxRadiusKm?: number;
  onSuggestedPoints?: (points: SuggestedNavigationPoint[], error?: string) => void;
  selectedPointId?: string | null;
  selectedPointIds?: string[];
  focusedExistingPointId?: string | null;
  onPointClick?: (id: string) => void;
  onExistingPointClick?: (board: ExistingInstalledMapBoardItem) => void;
}) {
  const apiKey =
    process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
    process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_API_KEY ||
    process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY ||
    process.env.NEXT_PUBLIC_GOOGLE_MAPS_KEY;

  // Places Autocomplete state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [sessionToken, setSessionToken] = useState<string>(() => typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `st-${Date.now()}`);
  const [mapsLoaded, setMapsLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [showRestrictedZones, setShowRestrictedZones] = useState(false);
  const [showHeritageZones, setShowHeritageZones] = useState(true);
  const [showExistingInstalled, setShowExistingInstalled] = useState(true);
  const [activeExistingBoard, setActiveExistingBoard] = useState<{
    board: ExistingInstalledMapBoardItem;
    index: number;
  } | null>(null);
  const [mapType, setMapType] = useState<'roadmap' | 'hybrid' | 'terrain'>('roadmap');

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<unknown>(null);
  const markersRef = useRef<Array<{ setMap: (map: unknown) => void }>>([]);
  const polylinesRef = useRef<Array<{ setMap: (map: unknown) => void }>>([]);
  const suggestionKeyRef = useRef('');
  const lastAutoFitKeyRef = useRef('');
  const callbacksRef = useRef({ onMapClick, onTargetSelect, readOnly });
  useEffect(() => {
    callbacksRef.current = { onMapClick, onTargetSelect, readOnly };
  }, [onMapClick, onTargetSelect, readOnly]);

  useEffect(() => {
    if (mapRef.current && typeof (mapRef.current as { setMapTypeId?: (t: string) => void }).setMapTypeId === 'function') {
      (mapRef.current as { setMapTypeId: (t: string) => void }).setMapTypeId(mapType);
    }
  }, [mapType]);

  const activeCategories = useMemo(() => {
    const catMap = new Map<string, { id: string; label: string; icon: string; color: string; count: number }>();
    points.forEach((p) => {
      const vis = getPointPinVisual(p);
      const key = `${vis.category.id}-${vis.color}`;
      const existing = catMap.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        catMap.set(key, {
          id: key,
          label: p.color ? (p.navigationType || vis.category.label) : vis.category.label,
          icon: vis.icon,
          color: vis.color,
          count: 1,
        });
      }
    });
    return Array.from(catMap.values());
  }, [points]);

  useEffect(() => {
    if ((!apiKey || loadError) && target && suggestionCount && onSuggestedPoints && suggestionKeyRef.current !== 'maps-unavailable') {
      suggestionKeyRef.current = 'maps-unavailable';
      onSuggestedPoints([], 'Google mapa není dostupná. Body lze doplnit ručně po vytvoření konceptu.');
    }
  }, [apiKey, loadError, onSuggestedPoints, suggestionCount, target]);

  // Load Google Maps Script
  useEffect(() => {
    if (!apiKey) {
      setLoadError(true);
      return;
    }

    const cbName = '__initGoogleMapsCallback';
    (window as unknown as Record<string, unknown>)[cbName] = () => {
      setMapsLoaded(true);
    };

    if (window.google?.maps?.Map) {
      setMapsLoaded(true);
      return;
    }

    const scriptId = 'google-maps-js-script';
    if (document.getElementById(scriptId)) {
      if (window.google?.maps?.Map) {
        setMapsLoaded(true);
      }
      return;
    }

    const script = document.createElement('script');
    script.id = scriptId;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=places,geometry&callback=${cbName}`;
    script.async = true;
    script.onerror = () => setLoadError(true);
    document.head.appendChild(script);
  }, [apiKey]);

  // Debounced Places Autocomplete
  useEffect(() => {
    if (!searchQuery || searchQuery.trim().length < 3 || !apiKey) {
      setSearchResults([]);
      return;
    }

    let isCurrent = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(
          `/api/geocode?q=${encodeURIComponent(searchQuery)}&sessiontoken=${sessionToken}`
        );
        if (res.ok && isCurrent) {
          const data = await res.json();
          if (Array.isArray(data)) {
            setSearchResults(
              data.slice(0, 5).map((item: Record<string, unknown>) => ({
                placeId: String(item.placeId || item.id || `loc-${item.latitude}-${item.longitude}`),
                title: String(item.label || '').split(',')[0] || String(item.label || ''),
                subtitle: String(item.label || '').split(',').slice(1).join(',').trim() || '',
                latitude: Number(item.latitude),
                longitude: Number(item.longitude),
              }))
            );
          }
        }
      } catch {
        /* fallback empty */
      } finally {
        if (isCurrent) setSearching(false);
      }
    }, 350);

    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [searchQuery, sessionToken, apiKey]);

  // Browser Directions API can work with a browser-restricted key even when the
  // server Routes API cannot. Analyse real approach routes and select their most
  // useful decision points instead of presenting geometric radial placeholders.
  useEffect(() => {
    if (!mapsLoaded || !target || !suggestionCount || !onSuggestedPoints) return;
    const key = `${target.latitude.toFixed(5)}:${target.longitude.toFixed(5)}:${suggestionCount}:${maxRadiusKm}`;
    if (suggestionKeyRef.current === key) return;
    suggestionKeyRef.current = key;
    let cancelled = false;

    type LatLngValue = { lat: () => number; lng: () => number };
    type DirectionStep = {
      start_location: LatLngValue;
      instructions?: string;
      maneuver?: string;
    };
    type DirectionRoute = {
      legs: Array<{ steps?: DirectionStep[]; distance?: { value: number }; duration?: { value: number } }>;
      overview_polyline?: string | { points?: string };
    };
    type DirectionResult = { routes: DirectionRoute[] };
    const maps = window.google?.maps as unknown as {
      DirectionsService?: new () => { route: (request: Record<string, unknown>, callback: (result: DirectionResult | null, status: string) => void) => void };
      TravelMode?: { DRIVING?: string };
    };
    if (!maps?.DirectionsService) {
      onSuggestedPoints([], 'Google Directions není pro tento klíč dostupné. Body lze doplnit ručně po vytvoření konceptu.');
      return;
    }

    const distanceBetween = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
      const earth = 6_371_000;
      const toRad = (value: number) => value * Math.PI / 180;
      const dLat = toRad(b.latitude - a.latitude);
      const dLng = toRad(b.longitude - a.longitude);
      const lat1 = toRad(a.latitude);
      const lat2 = toRad(b.latitude);
      const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
      return 2 * earth * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    };
    const requestRoute = (origin: { latitude: number; longitude: number }) => new Promise<DirectionRoute | null>((resolve) => {
      new maps.DirectionsService!().route({
        origin: { lat: origin.latitude, lng: origin.longitude },
        destination: { lat: target.latitude, lng: target.longitude },
        travelMode: maps.TravelMode?.DRIVING || 'DRIVING',
        provideRouteAlternatives: false,
      }, (result, status) => resolve(status === 'OK' ? result?.routes?.[0] ?? null : null));
    });
    const plainText = (html = '') => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    const arrowFor = (maneuver = ''): SuggestedNavigationPoint['arrowDirection'] =>
      /left|vlevo/i.test(maneuver) ? 'LEFT' : /right|vpravo/i.test(maneuver) ? 'RIGHT' : 'STRAIGHT';
    const directions = ['severu', 'severovýchodu', 'východu', 'jihovýchodu', 'jihu', 'jihozápadu', 'západu', 'severozápadu'];
    const radiusMeters = Math.max(1, maxRadiusKm) * 1000;
    const routeCount = Math.min(16, Math.max(4, suggestionCount));
    const latDelta = radiusMeters / 111_320;
    const lngDelta = radiusMeters / (111_320 * Math.max(0.2, Math.cos(target.latitude * Math.PI / 180)));
    const origins = Array.from({ length: routeCount }, (_, index) => {
      const angle = index * 2 * Math.PI / routeCount;
      return {
        latitude: target.latitude + Math.cos(angle) * latDelta,
        longitude: target.longitude + Math.sin(angle) * lngDelta,
        direction: directions[Math.round(index * 8 / routeCount) % 8],
      };
    });

    void Promise.all(origins.map(async (origin, routeIndex) => {
      const route = await requestRoute(origin);
      if (!route) return [];
      return (route.legs[0]?.steps ?? []).flatMap((step, stepIndex) => {
        const latitude = step.start_location.lat();
        const longitude = step.start_location.lng();
        const distanceMeters = distanceBetween({ latitude, longitude }, target);
        if (distanceMeters < 120 || distanceMeters > radiusMeters * 1.15) return [];
        const instruction = plainText(step.instructions);

        // Zoning evaluation respecting city context (Ostrava vs other regional agencies)
        const zoning = evaluateNavigationZoning({
          latitude,
          longitude,
          addressText: instruction,
          city: target.address,
        });

        // Exclude restricted highways & historical heritage zones (MPZ)
        if (!zoning.isAllowed) return [];

        const isTurn = /odboč|turn|exit|výjezd|kruhov|roundabout|merge|sjezd|držte|keep/i.test(`${instruction} ${step.maneuver ?? ''}`);
        const isMainRoad = /tříd|avenue|ulice|náměstí|nároží/i.test(instruction);
        const usefulDistance = distanceMeters >= 150 && distanceMeters <= 3_500;
        const score = Math.min(98, 58 + (isTurn ? 22 : 0) + (isMainRoad ? 10 : 0) + (usefulDistance ? 8 : 0));
        return [{
          routeIndex, stepIndex, direction: origin.direction, latitude, longitude, distanceMeters, instruction, score,
          maneuver: step.maneuver, zoningReason: zoning.reason, isRegulatedZone: zoning.isRegulatedZone, badge: zoning.badge,
        }];
      });
    })).then(async (groups) => {
      if (cancelled) return;
      const candidates = groups.flat().sort((a, b) => b.score - a.score || b.distanceMeters - a.distanceMeters);

      // Two-tier circuit partitioning:
      // Inner circuit: 120m - 750m (final approach and turns to venue)
      // Outer circuit: 750m - maxRadiusKm (major feeder intersections on main avenues)
      const innerPool = candidates.filter((c) => c.distanceMeters >= 120 && c.distanceMeters <= 750);
      const outerPool = candidates.filter((c) => c.distanceMeters > 750 && c.distanceMeters <= radiusMeters);

      const targetInner = Math.max(1, Math.floor(suggestionCount / 2));
      const targetOuter = suggestionCount - targetInner;

      const selected: typeof candidates = [];

      // 1. Pick inner circuit candidates
      for (const candidate of innerPool) {
        if (selected.filter((s) => s.distanceMeters <= 750).length >= targetInner) break;
        if (selected.some((existing) => distanceBetween(existing, candidate) < 140)) continue;
        if (selected.some((existing) => existing.routeIndex === candidate.routeIndex) && selected.length < routeCount) continue;
        selected.push(candidate);
      }

      // 2. Pick outer circuit candidates
      for (const candidate of outerPool) {
        if (selected.filter((s) => s.distanceMeters > 750).length >= targetOuter) break;
        if (selected.some((existing) => distanceBetween(existing, candidate) < 220)) continue;
        if (selected.some((existing) => existing.routeIndex === candidate.routeIndex) && selected.length < routeCount) continue;
        selected.push(candidate);
      }

      // 3. Complete quota from any pool if one tier had insufficient candidates
      for (const candidate of candidates) {
        if (selected.length >= suggestionCount) break;
        if (!selected.includes(candidate) && !selected.some((existing) => distanceBetween(existing, candidate) < 180)) {
          selected.push(candidate);
        }
      }

      const suggestions = await Promise.all(selected.map(async (candidate, index) => {
        const route = await requestRoute(candidate);
        const rawPolyline = route?.overview_polyline;
        const routePolyline = typeof rawPolyline === 'string' ? rawPolyline : rawPolyline?.points;
        const instruction = candidate.instruction || `rozhodovací místo při příjezdu od ${candidate.direction}`;
        const rawDist = route?.legs[0]?.distance?.value ?? candidate.distanceMeters;
        const roundedDist = Math.max(50, Math.round(rawDist / 50) * 50);

        const isInner = candidate.distanceMeters <= 750;
        const circuit: 'INNER' | 'OUTER' = isInner ? 'INNER' : 'OUTER';
        const circuitLabel = isInner ? 'Vnitřní okruh (dojezd k prodejně)' : 'Vnější okruh (hlavní křižovatka / tah)';
        const title = isInner
          ? `[Vnitřní okruh] Odbočení k cíli: ${instruction.slice(0, 75)}`
          : `[Vnější okruh] Hlavní křižovatka: ${instruction.slice(0, 75)}`;

        return {
          id: `route-point-${candidate.routeIndex + 1}-${candidate.stepIndex + 1}`,
          title,
          latitude: candidate.latitude,
          longitude: candidate.longitude,
          score: candidate.score,
          reasons: [
            isInner
              ? '🔵 Vnitřní okruh: Klíčový bod pro bezpečné finální odbočení řidičů přímo k cíli.'
              : '🟣 Vnější okruh: Bod zachycuje průjezd na hlavní městské třídě a navádí do lokality.',
            candidate.zoningReason || `Pokrývá příjezd od ${candidate.direction}.`,
            `${roundedDist} m před cílem (od ${candidate.direction}).`,
          ],
          distanceMeters: roundedDist,
          routeDurationSeconds: route?.legs[0]?.duration?.value,
          routePolyline,
          arrowDirection: arrowFor(candidate.maneuver),
          circuit,
          circuitLabel,
          index,
        } satisfies SuggestedNavigationPoint & { index: number };
      }));
      if (!cancelled) onSuggestedPoints(suggestions.map(({ index: _index, ...point }) => point), suggestions.length ? undefined : 'Google nenašel vhodná rozhodovací místa na příjezdových trasách.');
    }).catch(() => {
      if (!cancelled) onSuggestedPoints([], 'Analýzu příjezdových tras se nepodařilo dokončit.');
    });
    return () => { cancelled = true; };
  }, [mapsLoaded, maxRadiusKm, onSuggestedPoints, suggestionCount, target]);

  // Select Place Handler
  const handleSelectPlace = (item: SearchResultItem) => {
    onTargetSelect({
      label: item.title,
      address: item.subtitle || item.title,
      latitude: item.latitude,
      longitude: item.longitude,
      placeId: item.placeId,
    });
    setSearchQuery('');
    setSearchResults([]);
    setSessionToken(typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `st-${Date.now()}`);
  };

  // Render Google Map
  useEffect(() => {
    const googleMaps = window.google?.maps;
    if (!mapsLoaded || !containerRef.current || !googleMaps || typeof googleMaps.Map !== 'function') return;

    if (!mapRef.current) {
      const center = target ? { lat: target.latitude, lng: target.longitude } : { lat: 49.82, lng: 15.48 };
      const newMap = new googleMaps.Map(containerRef.current, {
        center,
        zoom: target ? 14 : 8,
        mapTypeId: mapType,
        mapTypeControl: true,
        streetViewControl: true,
        fullscreenControl: true,
        mapId: 'DEMO_MAP_ID',
      });

      (newMap as { addListener: (evt: string, fn: (e: { latLng?: { lat: () => number; lng: () => number } }) => void) => void }).addListener('click', (e) => {
        if (callbacksRef.current.readOnly) return;
        const handleClick = callbacksRef.current.onMapClick;
        if (e.latLng) {
          const lat = e.latLng.lat();
          const lng = e.latLng.lng();
          if (window.google?.maps?.Geocoder) {
            const geocoder = new window.google.maps.Geocoder();
            geocoder.geocode({ location: { lat, lng } }, (results, status) => {
              const street = (status === 'OK' && results?.[0]?.formatted_address) ? results[0].formatted_address : '';
              if (!callbacksRef.current.readOnly) handleClick(lat, lng, street);
            });
          } else {
            handleClick(lat, lng);
          }
        }
      });

      mapRef.current = newMap;
    }

    const map = mapRef.current;

    // Clear existing markers & polylines
    markersRef.current.forEach((m) => m.setMap(null));
    polylinesRef.current.forEach((p) => p.setMap(null));
    markersRef.current = [];
    polylinesRef.current = [];

    const bounds = new googleMaps.LatLngBounds();

    // 1. Target Markers (High quality SVG Glowing Brand Pin for each target)
    const effectiveTargets = targets && targets.length > 0 ? targets : (target ? [target] : []);

    effectiveTargets.forEach((tItem, tIndex) => {
      const targetPos = { lat: tItem.latitude, lng: tItem.longitude };
      bounds.extend(targetPos);

      const targetMarker = new googleMaps.Marker({
        position: targetPos,
        map,
        title: `CÍL (${tIndex + 1}): ${tItem.label}`,
        draggable: !readOnly && (Boolean(tItem.id) || effectiveTargets.length === 1),
        icon: {
          path: 'M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z',
          fillColor: tItem.color || (tIndex === 0 ? '#be123c' : '#2563eb'),
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 2,
          scale: 2,
          anchor: new googleMaps.Point(12, 22),
        },
      });

      if (!readOnly && (tItem.id || effectiveTargets.length === 1)) {
        targetMarker.addListener('dragend', (e) => {
          if (e.latLng) {
            const lat = e.latLng.lat();
            const lng = e.latLng.lng();
            if (window.google?.maps?.Geocoder) {
              const geocoder = new window.google.maps.Geocoder();
              geocoder.geocode({ location: { lat, lng } }, (results, status) => {
                const street = (status === 'OK' && results?.[0]?.formatted_address) ? results[0].formatted_address : tItem.address;
                if (callbacksRef.current.readOnly) return;
                callbacksRef.current.onTargetSelect({
                  label: tItem.label,
                  address: street || '',
                  latitude: lat,
                  longitude: lng,
                  placeId: tItem.placeId,
                }, tItem.id);
              });
            } else {
              callbacksRef.current.onTargetSelect({
                label: tItem.label,
                address: tItem.address || '',
                latitude: lat,
                longitude: lng,
                placeId: tItem.placeId,
              }, tItem.id);
            }
          }
        });
      }

      markersRef.current.push(targetMarker);
    });

    // Render Ostrava Municipal Restricted Advertising Zones (Nařízení č. 2/2020 a č. 11/2019)
    if (!readOnly && showRestrictedZones && googleMaps.Polygon) {
      try {
        const features = (OSTRAVA_RESTRICTED_ZONES_GEOJSON?.features ?? []) as Array<{
          geometry?: { coordinates?: number[][][] };
          properties?: { CISLO?: string; ID?: number };
        }>;
        features.forEach((feature) => {
          const rawCoords = feature.geometry?.coordinates?.[0];
          if (Array.isArray(rawCoords) && rawCoords.length > 0) {
            const path = rawCoords.map((coord) => ({
              lat: coord[1],
              lng: coord[0],
            }));
            const poly = new googleMaps.Polygon!({
              paths: path,
              strokeColor: '#ef4444',
              strokeOpacity: 0.85,
              strokeWeight: 2,
              fillColor: '#f87171',
              fillOpacity: 0.16,
              map,
            });
            polylinesRef.current.push(poly as unknown as { setMap: (map: unknown) => void });
          }
        });
      } catch {
        // Ignore if geometry fails
      }
    }

    // Render Ostrava Historical Heritage Zones (Městská památková zóna – MPZ: Moravská Ostrava, Poruba, Přívoz, Vítkovice)
    if (!readOnly && showHeritageZones && googleMaps.Polygon) {
      try {
        const features = (OSTRAVA_HERITAGE_ZONES_GEOJSON?.features ?? []) as Array<{
          geometry?: { coordinates?: number[][][] };
          properties?: { NAZEV?: string; USKP?: string };
        }>;
        features.forEach((feature) => {
          const rawCoords = feature.geometry?.coordinates?.[0];
          if (Array.isArray(rawCoords) && rawCoords.length > 0) {
            const path = rawCoords.map((coord) => ({
              lat: coord[1],
              lng: coord[0],
            }));
            const poly = new googleMaps.Polygon!({
              paths: path,
              strokeColor: '#d97706',
              strokeOpacity: 0.9,
              strokeWeight: 2,
              fillColor: '#f59e0b',
              fillOpacity: 0.22,
              map,
            });
            polylinesRef.current.push(poly as unknown as { setMap: (map: unknown) => void });
          }
        });
      } catch {
        // Ignore if geometry fails
      }
    }

    // 1b. Existing Installed ("Už visí v terénu") Navigation Boards (Emerald Green Pins)
    const validExistingPoints = existingInstalledPoints.filter(
      (b) =>
        typeof b.latitude === 'number' &&
        typeof b.longitude === 'number' &&
        Number.isFinite(b.latitude) &&
        Number.isFinite(b.longitude) &&
        Math.abs(b.latitude) > 0.01 &&
        Math.abs(b.longitude) > 0.01
    );

    let hasAnyBoundPoint = effectiveTargets.length > 0;

    if (showExistingInstalled) {
      validExistingPoints.forEach((board, exIdx) => {
        const exPos = { lat: board.latitude, lng: board.longitude };
        bounds.extend(exPos);
        hasAnyBoundPoint = true;

        const isFocusedExisting =
          focusedExistingPointId === board.id || activeExistingBoard?.board.id === board.id;

        const existingMarker = new googleMaps.Marker({
          position: exPos,
          map,
          title: `🟢 UŽ VISÍ #${exIdx + 1}: ${board.label}${
            board.pillarNumber ? ` (Sloup VO ${board.pillarNumber})` : ''
          }${board.address ? ` – ${board.address}` : ''}`,
          draggable: false,
          zIndex: isFocusedExisting ? 95000 : 320 + exIdx,
          label: {
            text: `✓${exIdx + 1}`,
            color: '#ffffff',
            fontWeight: '900',
            fontSize: isFocusedExisting ? '13px' : '11px',
          },
          icon: {
            path: 'M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z',
            fillColor: isFocusedExisting ? '#047857' : '#059669',
            fillOpacity: 1,
            strokeColor: isFocusedExisting ? '#fde047' : '#ffffff',
            strokeWeight: isFocusedExisting ? 3.5 : 2.5,
            scale: isFocusedExisting ? 2.65 : 2.15,
            anchor: new googleMaps.Point(12, 22),
            labelOrigin: new googleMaps.Point(12, 9),
          },
        });

        existingMarker.addListener('click', () => {
          setActiveExistingBoard({ board, index: exIdx });
          onExistingPointClick?.(board);
        });

        markersRef.current.push(existingMarker);
      });
    }

    // 2. Navigation Points Markers & Route Polylines
    points.forEach((point, index) => {
      const pointPos = { lat: point.latitude, lng: point.longitude };
      bounds.extend(pointPos);
      hasAnyBoundPoint = true;
      const isFocused = selectedPointId === point.id;
      const isChosen = selectedPointIds ? selectedPointIds.includes(point.id) : true;

      const pinColor = getPointPinColor(point);
      const visual = getPointPinVisual(point);

      const markerScale = isFocused ? 2.8 : isChosen ? 2.3 : 1.5;
      const strokeColor = isFocused ? '#fde047' : isChosen ? '#ffffff' : '#94a3b8';
      const strokeWeight = isFocused ? 3.5 : isChosen ? 2.5 : 1;
      const fillOpacity = isChosen || isFocused ? 1 : 0.55;
      const zIndex = isFocused ? 99999 : isChosen ? 500 + index : 50 + index;
      const fillColor = isFocused ? '#ea580c' : pinColor;

      const marker = new googleMaps.Marker({
        position: pointPos,
        map,
        title: `${visual.icon} #${index + 1} ${point.label} (${visual.label})${isChosen ? ' [Vybráno v nabídce]' : ' [Není vybráno]'}`,
        draggable: !readOnly,
        zIndex,
        label: {
          text: `#${index + 1}`,
          color: isChosen || isFocused ? '#ffffff' : '#e2e8f0',
          fontWeight: '900',
          fontSize: isFocused ? '14px' : isChosen ? '12px' : '10px',
        },
        icon: {
          path: 'M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z',
          fillColor,
          fillOpacity,
          strokeColor,
          strokeWeight,
          scale: markerScale,
          anchor: new googleMaps.Point(12, 22),
          labelOrigin: new googleMaps.Point(12, 9),
        },
      });

      marker.addListener('click', () => {
        setActiveExistingBoard(null);
        if (onPointClick) {
          onPointClick(point.id);
        }
      });

      marker.addListener('dragend', (e) => {
        if (e.latLng) {
          const lat = e.latLng.lat();
          const lng = e.latLng.lng();
          if (window.google?.maps?.Geocoder) {
            const geocoder = new window.google.maps.Geocoder();
            geocoder.geocode({ location: { lat, lng } }, (results, status) => {
              const street = (status === 'OK' && results?.[0]?.formatted_address) ? results[0].formatted_address : undefined;
              onPointMove(point.id, lat, lng, undefined, undefined, street);
            });
          } else {
            onPointMove(point.id, lat, lng);
          }
        }
      });

      markersRef.current.push(marker);

      // Render real road route polyline ONLY if point has routePolyline - no straight lines through the air
      if (point.routePolyline && googleMaps.geometry?.encoding) {
        try {
          const decoded = googleMaps.geometry.encoding.decodePath(point.routePolyline);
          if (decoded && decoded.length > 1) {
            const polylinePath = decoded.map((p) => ({ lat: p.lat(), lng: p.lng() }));
            const polyline = new googleMaps.Polyline({
              path: polylinePath,
              geodesic: true,
              strokeColor: isFocused ? '#ea580c' : isChosen ? (point.color || '#0284c7') : '#cbd5e1',
              strokeOpacity: isFocused ? 1 : isChosen ? 0.85 : 0.35,
              strokeWeight: isFocused ? 5 : isChosen ? 4 : 2,
              zIndex: isFocused ? 9999 : isChosen ? 50 : 10,
              map,
            });
            polylinesRef.current.push(polyline);
          }
        } catch {
          /* ignore decode errors - do NOT fall back to straight line through the air */
        }
      }
    });

    // 3. User Current GPS Location Marker
    if (userLocation) {
      const userPos = { lat: userLocation.latitude, lng: userLocation.longitude };
      bounds.extend(userPos);
      hasAnyBoundPoint = true;

      const userMarker = new googleMaps.Marker({
        position: userPos,
        map,
        title: 'Moje aktuální poloha (GPS)',
        zIndex: 99999,
        label: {
          text: '📍 Jste zde',
          color: '#2563eb',
          fontWeight: '900',
          fontSize: '11px',
        },
        icon: {
          path: 'M 0,0 m -7,0 a 7,7 0 1,0 14,0 a 7,7 0 1,0 -14,0',
          fillColor: '#3b82f6',
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 3,
          scale: 1.5,
        },
      });

      markersRef.current.push(userMarker);
    }

    const targetSig = effectiveTargets
      .map((t) => `${t.latitude.toFixed(4)},${t.longitude.toFixed(4)}`)
      .join('|');
    const existingSig = showExistingInstalled
      ? `${validExistingPoints.length}:${validExistingPoints[0]?.id || ''}`
      : 'hidden';
    const autoFitKey = `${targetSig}::${existingSig}::ro:${readOnly ? points.length : 0}`;

    if (
      hasAnyBoundPoint &&
      lastAutoFitKeyRef.current !== autoFitKey &&
      (map as { fitBounds?: (b: unknown, opts: unknown) => void }).fitBounds
    ) {
      lastAutoFitKeyRef.current = autoFitKey;
      (map as { fitBounds: (b: unknown, opts: unknown) => void }).fitBounds(bounds, {
        top: 50,
        bottom: 50,
        left: 50,
        right: 50,
      });
    }
  }, [
    mapsLoaded,
    target,
    targets,
    points,
    existingInstalledPoints,
    showExistingInstalled,
    activeExistingBoard,
    focusedExistingPointId,
    userLocation,
    onMapClick,
    onPointMove,
    onTargetSelect,
    readOnly,
    selectedPointId,
    selectedPointIds,
    onPointClick,
    onExistingPointClick,
    showRestrictedZones,
    showHeritageZones,
  ]);

  // Center/Pan smoothly to selected draft point when it changes
  useEffect(() => {
    if (!mapRef.current || !selectedPointId) return;
    const pt = points.find((p) => p.id === selectedPointId);
    if (!pt) return;
    const map = mapRef.current as { panTo?: (pos: { lat: number; lng: number }) => void };
    if (typeof map?.panTo === 'function') {
      map.panTo({ lat: pt.latitude, lng: pt.longitude });
    }
  }, [selectedPointId, points]);

  // Center/Pan smoothly to focused existing installed board when clicked in list/table
  useEffect(() => {
    if (!mapRef.current || !focusedExistingPointId) return;
    const idx = existingInstalledPoints.findIndex((p) => p.id === focusedExistingPointId);
    if (idx < 0) return;
    const board = existingInstalledPoints[idx];
    setActiveExistingBoard({ board, index: idx });
    const map = mapRef.current as {
      panTo?: (pos: { lat: number; lng: number }) => void;
      setZoom?: (z: number) => void;
      getZoom?: () => number;
    };
    if (typeof map?.panTo === 'function') {
      map.panTo({ lat: board.latitude, lng: board.longitude });
    }
    if (typeof map?.setZoom === 'function' && typeof map?.getZoom === 'function') {
      if ((map.getZoom() || 13) < 15) map.setZoom(16);
    }
  }, [focusedExistingPointId, existingInstalledPoints]);

  function fitAllMapPins() {
    const googleMaps = window.google?.maps;
    if (!mapRef.current || !googleMaps) return;
    const bounds = new googleMaps.LatLngBounds();
    let count = 0;
    const effectiveTargets = targets && targets.length > 0 ? targets : target ? [target] : [];
    effectiveTargets.forEach((t) => {
      bounds.extend({ lat: t.latitude, lng: t.longitude });
      count++;
    });
    if (showExistingInstalled) {
      existingInstalledPoints.forEach((b) => {
        if (Number.isFinite(b.latitude) && Number.isFinite(b.longitude) && Math.abs(b.latitude) > 0.01) {
          bounds.extend({ lat: b.latitude, lng: b.longitude });
          count++;
        }
      });
    }
    points.forEach((p) => {
      bounds.extend({ lat: p.latitude, lng: p.longitude });
      count++;
    });
    if (count > 0 && (mapRef.current as { fitBounds?: (b: unknown, opts: unknown) => void }).fitBounds) {
      (mapRef.current as { fitBounds: (b: unknown, opts: unknown) => void }).fitBounds(bounds, {
        top: 50,
        bottom: 50,
        left: 50,
        right: 50,
      });
    }
  }

  // Graceful Leaflet Fallback if API key missing or load error
  if (loadError || !apiKey) {
    return (
      <div className="space-y-2">
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-bold">
            <AlertCircle size={16} className="text-amber-600 shrink-0" /> Zobrazení náhradní mapy OpenStreetMap.
          </span>
        </div>
        <NavigationPointMap
          target={target ? { latitude: target.latitude, longitude: target.longitude, label: target.label } : undefined}
          targets={targets}
          points={points}
          existingInstalledPoints={showExistingInstalled ? existingInstalledPoints : []}
          readOnly={readOnly}
          mode={mode}
          onMapClick={onMapClick}
          onPointMove={(id, lat, lng) => { if (!readOnly) onPointMove(id, lat, lng); }}
          userLocation={userLocation}
          selectedPointId={selectedPointId}
          focusedExistingPointId={focusedExistingPointId}
          onPointClick={onPointClick}
          onExistingPointClick={onExistingPointClick}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Existing Hanging Boards Bar ("Už visí v terénu") */}
      {existingInstalledPoints.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50/90 px-3 py-2 text-xs">
          <label className="inline-flex items-center gap-2 font-extrabold text-emerald-950 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showExistingInstalled}
              onChange={(e) => setShowExistingInstalled(e.target.checked)}
              className="rounded text-emerald-600 focus:ring-emerald-500"
            />
            <span className="inline-flex h-5 items-center rounded-full bg-emerald-600 px-2 text-[10px] font-black text-white shadow-2xs">
              ✓ VISÍ ({existingInstalledPoints.length})
            </span>
            <span>Stávající tabule klienta v terénu (zelené špendlíky)</span>
          </label>
          <button
            type="button"
            onClick={fitAllMapPins}
            className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-extrabold text-emerald-900 hover:bg-emerald-100 transition cursor-pointer"
          >
            🔍 Zobrazit všechny body ({existingInstalledPoints.length + points.length})
          </button>
        </div>
      )}

      {/* Places Autocomplete Search Box */}
      {!compact && !readOnly && <div className="relative">
        <div className="flex items-center rounded-xl border border-slate-300 bg-white shadow-xs focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-500/20">
          <Search size={16} className="ml-3 text-slate-400 shrink-0" />
          <input
            type="text"
            placeholder="Vyhledat cílovou provozovnu v ČR (Google Places)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-transparent px-3 py-2.5 text-xs font-semibold text-slate-800 focus:outline-none"
          />
          {searching && <RefreshCw size={15} className="mr-3 text-sky-600 animate-spin shrink-0" />}
        </div>

        {/* Autocomplete Dropdown */}
        {searchResults.length > 0 && (
          <div className="absolute top-full left-0 right-0 z-30 mt-1 rounded-xl border border-slate-200 bg-white p-1 shadow-lg space-y-0.5">
            {searchResults.map((item) => (
              <button
                key={item.placeId}
                type="button"
                onClick={() => handleSelectPlace(item)}
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-sky-50 transition-all space-y-0.5"
              >
                <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <MapPin size={13} className="text-rose-500 shrink-0" /> {item.title}
                </div>
                {item.subtitle && <div className="text-[11px] text-slate-500 pl-4">{item.subtitle}</div>}
              </button>
            ))}
          </div>
        )}
      </div>}

      {/* Mode Status Indicator */}
      {!compact && !readOnly && <div className={`rounded-xl px-3 py-2 text-xs font-bold flex items-center justify-between ${
        mode === 'target' ? 'bg-rose-50 text-rose-800 border border-rose-200' : 'bg-sky-50 text-sky-800 border border-sky-200'
      }`}>
        <span>
          {mode === 'target'
            ? '📍 Kliknutím do mapy určíte polohu cílové provozovny (červený špendlík).'
            : '📍 Kliknutím do mapy přidáte nový navigační bod. Zelené špendlíky (✓) označují tabule, které už visí.'}
        </span>
        <span className="text-[11px] font-extrabold uppercase bg-white px-2 py-0.5 rounded shadow-xs">
          Google Maps API (Routes Enabled)
        </span>
      </div>}

      {/* Interactive Google Map Container & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 font-medium cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showRestrictedZones}
                onChange={(event) => setShowRestrictedZones(event.target.checked)}
                className="rounded text-rose-600 focus:ring-rose-500"
              />
              <span className="inline-block w-3 h-3 rounded-xs border border-rose-500 bg-rose-400/40" />
              <span>Ostrava – omezení reklamy (Nařízení 2/2020)</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 font-medium cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showHeritageZones}
                onChange={(event) => setShowHeritageZones(event.target.checked)}
                className="rounded text-amber-600 focus:ring-amber-500"
              />
              <span className="inline-block w-3 h-3 rounded-xs border border-amber-600 bg-amber-400/40" />
              <span>🏛️ Ostrava – památková zóna (MPZ)</span>
            </label>
          </div>
        )}
        <div className="flex items-center rounded-xl border border-slate-200 bg-white p-0.5 shadow-2xs ml-auto">
          <button
            type="button"
            onClick={() => setMapType('roadmap')}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition cursor-pointer ${
              mapType === 'roadmap'
                ? 'bg-sky-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Běžná mapa
          </button>
          <button
            type="button"
            onClick={() => setMapType('hybrid')}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition cursor-pointer ${
              mapType === 'hybrid'
                ? 'bg-sky-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Letecká / Satelitní
          </button>
          <button
            type="button"
            onClick={() => setMapType('terrain')}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition cursor-pointer ${
              mapType === 'terrain'
                ? 'bg-sky-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Terénní
          </button>
        </div>
      </div>

      <div className="relative">
        <div
          ref={containerRef}
          aria-label="Google mapa plánování navigace"
          className={`${compact ? 'h-[370px] md:h-[430px]' : 'h-[520px]'} w-full rounded-2xl border-2 border-slate-200 bg-slate-100 shadow-inner overflow-hidden`}
        />

        {/* Floating Detail Card when user clicks a green existing hanging board pin */}
        {activeExistingBoard && (
          <div className="absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-sm z-20 rounded-2xl border-2 border-emerald-400 bg-white/95 backdrop-blur-xs p-3.5 shadow-xl space-y-2 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
                  ✓ UŽ VISÍ V TERÉNU · #{activeExistingBoard.index + 1}
                </span>
                <p className="mt-1 font-black text-slate-900 text-sm">
                  {activeExistingBoard.board.label}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveExistingBoard(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                aria-label="Zavřít detail tabule"
              >
                <X size={14} />
              </button>
            </div>

            <div className="space-y-0.5 text-[11px] text-slate-600">
              {(activeExistingBoard.board.address || activeExistingBoard.board.city) && (
                <p>
                  <strong>Lokalita:</strong>{' '}
                  {[activeExistingBoard.board.address, activeExistingBoard.board.city]
                    .filter(Boolean)
                    .join(', ')}
                </p>
              )}
              {activeExistingBoard.board.pillarNumber && (
                <p>
                  <strong>Sloup VO:</strong> {activeExistingBoard.board.pillarNumber}
                </p>
              )}
              {activeExistingBoard.board.orientation && (
                <p>
                  <strong>Směr:</strong> {activeExistingBoard.board.orientation}
                </p>
              )}
              {activeExistingBoard.board.orderNumber && (
                <p>
                  <strong>Zakázka:</strong> {activeExistingBoard.board.orderNumber}
                </p>
              )}
              <p className="font-mono text-[10px] text-slate-400">
                GPS: {activeExistingBoard.board.latitude.toFixed(5)},{' '}
                {activeExistingBoard.board.longitude.toFixed(5)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
              <a
                href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${activeExistingBoard.board.latitude},${activeExistingBoard.board.longitude}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-emerald-700 transition"
              >
                <Eye size={12} /> 360° Street View <ExternalLink size={11} />
              </a>
              {activeExistingBoard.board.navigationOrderId && (
                <a
                  href={`/navigation/orders/${activeExistingBoard.board.navigationOrderId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100 transition"
                >
                  Detail zakázky ↗
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Carrier Types & Pin Colors Legend */}
      {(activeCategories.length > 0 || existingInstalledPoints.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 border border-slate-200 p-2.5 text-xs shadow-2xs">
          <span className="font-bold text-slate-500 text-[11px] uppercase tracking-wider flex items-center gap-1 shrink-0">
            <Layers size={13} className="text-slate-400" /> Body na mapě:
          </span>
          {existingInstalledPoints.length > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-extrabold text-emerald-900 border border-emerald-300 shadow-2xs">
              <span className="h-2.5 w-2.5 rounded-full shrink-0 bg-emerald-600 shadow-xs" />
              <span>✓ Už visí v terénu</span>
              <span className="rounded-full bg-emerald-200/80 px-1.5 py-0.5 text-[10px] text-emerald-950 font-black">
                {existingInstalledPoints.length}×
              </span>
            </span>
          )}
          {activeCategories.map((cat) => (
            <span
              key={cat.id}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-slate-800 border shadow-2xs"
              style={{ borderColor: `${cat.color}60` }}
            >
              <span className="h-2.5 w-2.5 rounded-full shrink-0 shadow-xs" style={{ backgroundColor: cat.color }} />
              <span>{cat.icon} {cat.label}</span>
              <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 font-black">{cat.count}×</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
