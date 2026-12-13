'use client';

import { useEffect, useRef, useState } from 'react';
import type { LayerGroup, Map as LeafletMap } from 'leaflet';
import { OSTRAVA_RESTRICTED_ZONES_GEOJSON } from '@/lib/maps/ostrava-restricted-zones-data';
import { OSTRAVA_HERITAGE_ZONES_GEOJSON } from '@/lib/maps/ostrava-heritage-zones-data';
import { getPointPinColor, getPointPinVisual } from '@/lib/offers/navigation-carrier-types';

export type NavigationMapPoint = {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
  orientation?: string;
  navigationType?: string;
  carrierType?: string;
  color?: string;
};

export type ExistingInstalledMapBoardItem = {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
  address?: string | null;
  city?: string | null;
  pillarNumber?: string | null;
  carrierCode?: string | null;
  orientation?: string | null;
  status?: string;
  orderNumber?: string | null;
  navigationOrderId?: string | null;
};

export function NavigationPointMap({
  target,
  targets,
  points,
  existingInstalledPoints = [],
  mode,
  onMapClick,
  onPointMove,
  selectedPointId,
  focusedExistingPointId,
  onPointClick,
  onExistingPointClick,
  readOnly = false,
}: {
  target?: { latitude: number; longitude: number; label: string; color?: string };
  targets?: Array<{ latitude: number; longitude: number; label: string; color?: string }>;
  points: NavigationMapPoint[];
  existingInstalledPoints?: ExistingInstalledMapBoardItem[];
  mode: 'target' | 'point';
  readOnly?: boolean;
  onMapClick: (latitude: number, longitude: number) => void;
  onPointMove: (id: string, latitude: number, longitude: number) => void;
  userLocation?: { latitude: number; longitude: number };
  selectedPointId?: string | null;
  focusedExistingPointId?: string | null;
  onPointClick?: (id: string) => void;
  onExistingPointClick?: (board: ExistingInstalledMapBoardItem) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layerRef = useRef<LayerGroup | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const clickRef = useRef(onMapClick);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const moveRef = useRef(onPointMove);
  const pointClickRef = useRef(onPointClick);

  clickRef.current = onMapClick;
  moveRef.current = onPointMove;
  pointClickRef.current = onPointClick;

  useEffect(() => {
    let cancelled = false;
    void import('leaflet').then((L) => {
      if (cancelled || !element.current || mapRef.current) return;
      const map = L.map(element.current, { center: [49.82, 15.48], zoom: 8, scrollWheelZoom: true });
      L.tileLayer('https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
        attribution: '&copy; Google Maps',
        maxZoom: 20,
      }).addTo(map);

      map.on('click', (event) => { if (!readOnlyRef.current) clickRef.current(event.latlng.lat, event.latlng.lng); });
      mapRef.current = map;

      // Public regional reference layers (Ostrava regulated advertising zone & MPZ historical heritage zone)
      try {
        const restrictedZones = L.geoJSON(OSTRAVA_RESTRICTED_ZONES_GEOJSON, {
          style: {
            color: '#dc2626',
            fillColor: '#ef4444',
            fillOpacity: 0.16,
            weight: 2,
            dashArray: '5, 5',
          },
          onEachFeature: (feature: { properties?: { CISLO?: string; ID?: string } }, polyLayer: import('leaflet').Layer) => {
            const num = feature.properties?.CISLO || feature.properties?.ID || '';
            polyLayer.bindTooltip(`Zóna zákazu šíření reklamy č. ${num} (Nařízení města č. 2/2020 a č. 11/2019)`, {
              sticky: true,
            });
          },
        });

        const heritageZones = L.geoJSON(OSTRAVA_HERITAGE_ZONES_GEOJSON, {
          style: {
            color: '#d97706',
            fillColor: '#f59e0b',
            fillOpacity: 0.22,
            weight: 2,
          },
          onEachFeature: (feature: { properties?: { NAZEV?: string; USKP?: string } }, polyLayer: import('leaflet').Layer) => {
            const name = feature.properties?.NAZEV || '';
            const uskp = feature.properties?.USKP ? ` (ÚSKP ${feature.properties.USKP})` : '';
            polyLayer.bindTooltip(`🏛️ Městská památková zóna ${name}${uskp} – zákaz navigačních tabulí na sloupech VO`, {
              sticky: true,
            });
          },
        });

        if (!readOnlyRef.current) {
          L.control.layers({}, {
            '🚫 Ostrava – zóna omezení reklamy': restrictedZones,
            '🏛️ Ostrava – památková zóna (MPZ)': heritageZones,
          }).addTo(map);
        }
      } catch {
        // Ignore if geometry fails
      }

      layerRef.current = L.layerGroup().addTo(map);
      setMapReady(true);
    });

    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    void import('leaflet').then((L) => {
      layer.clearLayers();
      const bounds = L.latLngBounds([]);

      // 1. Target markers (Prodejna / Cíl - Premium Glowing Wave Pin for each target)
      const effectiveTargets = targets && targets.length > 0 ? targets : (target ? [target] : []);

      effectiveTargets.forEach((tItem, tIndex) => {
        const pinColor = tItem.color || (tIndex === 0 ? '#be123c' : '#2563eb');
        const gradStart = tIndex === 0 ? '#f43f5e' : '#3b82f6';
        const gradEnd = pinColor;

        const targetHtml = `
          <div style="position: relative; display: flex; flex-direction: column; align-items: center; cursor: pointer;">
            <div style="
              position: absolute;
              top: -8px;
              width: 52px;
              height: 52px;
              border-radius: 50%;
              background: rgba(225, 29, 72, 0.25);
              box-shadow: 0 0 12px ${pinColor}99;
            "></div>
            <svg width="40" height="52" viewBox="0 0 40 52" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0px 8px 12px ${pinColor}80);">
              <path d="M20 0C8.954 0 0 8.954 0 20C0 32.5 17 49 19.15 51.1C19.62 51.56 20.38 51.56 20.85 51.1C23 49 40 32.5 40 20C40 8.954 31.046 0 20 0Z" fill="url(#targetGrad-${tIndex})"/>
              <circle cx="20" cy="20" r="13" fill="#FFFFFF"/>
              <text x="20" y="25" text-anchor="middle" font-size="15">🏬</text>
              <defs>
                <linearGradient id="targetGrad-${tIndex}" x1="0" y1="0" x2="40" y2="52" gradientUnits="userSpaceOnUse">
                  <stop stop-color="${gradStart}"/>
                  <stop offset="1" stop-color="${gradEnd}"/>
                </linearGradient>
              </defs>
            </svg>
            <div style="
              margin-top: -6px;
              background: ${pinColor};
              color: #ffffff;
              padding: 3px 10px;
              border-radius: 12px;
              font-family: system-ui, -apple-system, sans-serif;
              font-size: 11px;
              font-weight: 800;
              white-space: nowrap;
              border: 2px solid #ffffff;
              box-shadow: 0 4px 10px rgba(0,0,0,0.3);
            ">
              🎯 PRODEJNA: ${tItem.label}
            </div>
          </div>
        `;

        const targetIcon = L.divIcon({
          html: targetHtml,
          className: 'custom-target-pin',
          iconSize: [140, 80],
          iconAnchor: [70, 52],
        });

        const targetMarker = L.marker([tItem.latitude, tItem.longitude], {
          icon: targetIcon,
          title: `CÍL (${tIndex + 1}): ${tItem.label}`,
          zIndexOffset: 1000,
        });

        targetMarker.addTo(layer);
        bounds.extend([tItem.latitude, tItem.longitude]);
      });

      // 1b. Existing Installed ("Už visí") Navigation Boards (Emerald Green Pins)
      existingInstalledPoints.forEach((existingPt, exIdx) => {
        if (
          typeof existingPt.latitude !== 'number' ||
          typeof existingPt.longitude !== 'number' ||
          !Number.isFinite(existingPt.latitude) ||
          !Number.isFinite(existingPt.longitude) ||
          Math.abs(existingPt.latitude) < 0.01
        ) {
          return;
        }
        const isFocused = focusedExistingPointId === existingPt.id;
        const existingHtml = `
          <div style="position: relative; display: flex; flex-direction: column; align-items: center; cursor: pointer;">
            <div style="
              position: absolute;
              top: -28px;
              background: ${isFocused ? '#064e3b' : '#059669'};
              color: #ffffff;
              padding: 2px 8px;
              border-radius: 9px;
              font-family: system-ui, -apple-system, sans-serif;
              font-size: 10px;
              font-weight: 800;
              white-space: nowrap;
              border: 2px solid ${isFocused ? '#fde047' : '#ffffff'};
              box-shadow: 0 4px 10px rgba(5, 150, 105, 0.45);
            ">
              ✓ VISÍ #${exIdx + 1}: ${existingPt.label}
            </div>
            <svg width="${isFocused ? 38 : 32}" height="${isFocused ? 50 : 42}" viewBox="0 0 36 48" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M18 0C8.059 0 0 8.059 0 18C0 29.25 15.3 45.225 17.235 47.19C17.658 47.613 18.342 47.613 18.765 47.19C20.7 45.225 36 29.25 36 18C36 8.059 27.941 0 18 0Z" fill="#059669"/>
              <circle cx="18" cy="18" r="11" fill="#FFFFFF" stroke="${isFocused ? '#fde047' : '#10b981'}" stroke-width="2.5"/>
              <text x="18" y="22" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-weight="900" font-size="11" fill="#065f46">✓${exIdx + 1}</text>
            </svg>
          </div>
        `;
        const existingIcon = L.divIcon({
          html: existingHtml,
          className: 'custom-existing-nav-pin',
          iconSize: [140, 72],
          iconAnchor: [70, isFocused ? 50 : 42],
        });
        const exMarker = L.marker([existingPt.latitude, existingPt.longitude], {
          icon: existingIcon,
          draggable: false,
          title: `Už visí #${exIdx + 1}: ${existingPt.label}`,
          zIndexOffset: isFocused ? 1400 : 350 - exIdx,
        });
        exMarker.on('click', () => {
          onExistingPointClick?.(existingPt);
        });
        exMarker.addTo(layer);
        bounds.extend([existingPt.latitude, existingPt.longitude]);
      });

      // 2. Navigation Points markers (Sleek Blue / Vibrant Gold Selected Pin with Number & Arrow)
      points.forEach((point, index) => {
        const pointNumber = index + 1;
        const isSelected = selectedPointId === point.id;
        const arrow = point.orientation?.includes('vpravo')
          ? '➔'
          : point.orientation?.includes('vlevo')
          ? '⬅'
          : point.orientation?.includes('rovně')
          ? '⬆'
          : '🧭';

        const pinColor = getPointPinColor(point);
        const visual = getPointPinVisual(point);
        const gradStart = isSelected ? '#ea580c' : pinColor;
        const gradEnd = isSelected ? '#c2410c' : pinColor;
        const strokeColor = isSelected ? '#fde047' : pinColor;

        const pointHtml = `
          <div style="position: relative; display: flex; flex-direction: column; align-items: center; cursor: pointer;">
            <div style="
              position: absolute;
              top: -30px;
              background: ${isSelected ? '#ea580c' : '#0f172a'};
              color: #ffffff;
              padding: 3px 9px;
              border-radius: 10px;
              font-family: system-ui, -apple-system, sans-serif;
              font-size: 11px;
              font-weight: 800;
              white-space: nowrap;
              border: 2px solid ${isSelected ? '#fde047' : pinColor};
              box-shadow: 0 4px 12px ${isSelected ? 'rgba(234, 88, 12, 0.6)' : 'rgba(0,0,0,0.3)'};
              display: flex;
              align-items: center;
              gap: 4px;
            ">
              <span>${visual.icon} #${pointNumber}</span>
              <span style="color: ${isSelected ? '#fef08a' : '#38bdf8'};">${arrow}</span>
              <span>${point.label}</span>
            </div>

            <svg width="${isSelected ? 42 : 36}" height="${isSelected ? 56 : 48}" viewBox="0 0 36 48" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0px 6px 10px ${isSelected ? 'rgba(234, 88, 12, 0.7)' : 'rgba(0,0,0,0.35)'});">
              <path d="M18 0C8.059 0 0 8.059 0 18C0 29.25 15.3 45.225 17.235 47.19C17.658 47.613 18.342 47.613 18.765 47.19C20.7 45.225 36 29.25 36 18C36 8.059 27.941 0 18 0Z" fill="url(#pointGrad_${index})"/>
              <circle cx="18" cy="18" r="12" fill="#FFFFFF" stroke="${strokeColor}" stroke-width="2.5"/>
              <text x="18" y="22" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-weight="900" font-size="13" fill="${isSelected ? '#ea580c' : '#0f172a'}">#${pointNumber}</text>
              <defs>
                <linearGradient id="pointGrad_${index}" x1="0" y1="0" x2="36" y2="48" gradientUnits="userSpaceOnUse">
                  <stop stop-color="${gradStart}"/>
                  <stop offset="1" stop-color="${gradEnd}"/>
                </linearGradient>
              </defs>
            </svg>
          </div>
        `;

        const pointIcon = L.divIcon({
          html: pointHtml,
          className: 'custom-nav-pin',
          iconSize: [160, 80],
          iconAnchor: [80, isSelected ? 56 : 48],
        });

        const marker = L.marker([point.latitude, point.longitude], {
          icon: pointIcon,
          draggable: !readOnly,
          title: point.label,
          zIndexOffset: isSelected ? 1500 : 500 - index,
        });

        marker.on('click', () => {
          pointClickRef.current?.(point.id);
        });

        marker.on('dragend', () => {
          if (readOnlyRef.current) return;
          const pos = marker.getLatLng();
          moveRef.current(point.id, pos.lat, pos.lng);
        });

        marker.addTo(layer);
        bounds.extend([point.latitude, point.longitude]);

        // Draw smooth polyline route line connecting to target
        if (target) {
          L.polyline(
            [
              [point.latitude, point.longitude],
              [target.latitude, target.longitude],
            ],
            {
              color: isSelected ? '#ea580c' : '#0284c7',
              weight: isSelected ? 4 : 3,
              dashArray: '8, 8',
              opacity: isSelected ? 0.9 : 0.7,
            },
          ).addTo(layer);
        }
      });

      if (bounds.isValid()) {
        map.fitBounds(bounds.pad(0.35), { maxZoom: 16, animate: false });
      }
    });
  }, [points, existingInstalledPoints, target, targets, selectedPointId, focusedExistingPointId, onExistingPointClick, readOnly, mapReady]);

  // Pan to selected point or focused existing point when it changes
  useEffect(() => {
    if (!mapRef.current) return;
    if (selectedPointId) {
      const pt = points.find((p) => p.id === selectedPointId);
      if (pt) mapRef.current.panTo([pt.latitude, pt.longitude], { animate: true });
      return;
    }
    if (focusedExistingPointId) {
      const ex = existingInstalledPoints.find((p) => p.id === focusedExistingPointId);
      if (ex) mapRef.current.panTo([ex.latitude, ex.longitude], { animate: true });
    }
  }, [selectedPointId, focusedExistingPointId, points, existingInstalledPoints]);

  return (
    <div>
      {!readOnly && <div className={`mb-2 rounded-xl px-3 py-2 text-xs font-bold ${mode === 'target' ? 'bg-rose-100 text-rose-800' : 'bg-sky-100 text-sky-800'}`}>
        {mode === 'target'
          ? '📍 Kliknutím do mapy určíte cílovou prodejnu (červený špendlík 🏬).'
          : '📍 Kliknutím do mapy přidáte nový navigační bod. Body lze přesouvat tažením myší.'}
      </div>}
      <div aria-label="Mapa plánování navigace" className="h-[520px] overflow-hidden rounded-2xl border-2 border-slate-200 bg-slate-100 shadow-inner" ref={element} />
    </div>
  );
}
