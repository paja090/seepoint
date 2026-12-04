'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Map as LeafletMap, TileLayer as LeafletTileLayer, Marker as LeafletMarker } from 'leaflet';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Layers,
  MapPin,
  Maximize2,
  Navigation,
  Search,
  X,
} from 'lucide-react';

export interface PublicSurfaceMapItem {
  id: string;
  code: string;
  surfaceName: string;
  carrierName: string;
  mediaTypeLabel: string;
  dimensionsLabel: string | null;
  directionLabel: string | null;
  city: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  photoUrl: string | null;
  priceMonthly: number | null;
  occupancyStatusLabel: string | null;
  isAvailable: boolean | null;
}

interface PublicSurfaceMapViewProps {
  organizationName: string;
  title: string;
  note: string | null;
  createdAt: string;
  showPrices: boolean;
  showOccupancy: boolean;
  items: PublicSurfaceMapItem[];
}

function escapePopupHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function PublicSurfaceMapView({
  organizationName,
  title,
  note,
  createdAt,
  showPrices,
  showOccupancy,
  items,
}: PublicSurfaceMapViewProps) {
  const [selectedCity, setSelectedCity] = useState<string>('');
  const [query, setQuery] = useState<string>('');
  const [mapLayer, setMapLayer] = useState<'roadmap' | 'satellite'>('roadmap');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [lightboxItem, setLightboxItem] = useState<PublicSurfaceMapItem | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const cities = useMemo(
    () => Array.from(new Set(items.map((i) => i.city).filter(Boolean))).sort(),
    [items]
  );

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (selectedCity && item.city !== selectedCity) return false;
      if (query.trim()) {
        const q = query.trim().toLowerCase();
        const hay = `${item.code} ${item.surfaceName} ${item.carrierName} ${item.city} ${item.address || ''} ${item.mediaTypeLabel} ${item.directionLabel || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, selectedCity, query]);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<LeafletMap | null>(null);
  const tileLayerRef = useRef<LeafletTileLayer | null>(null);
  const markersRef = useRef<Map<string, LeafletMarker>>(new Map());

  useEffect(() => {
    if (typeof window === 'undefined' || !mapContainerRef.current) return;
    let isSubscribed = true;

    async function initOrUpdateMap() {
      if (!document.getElementById('leaflet-css-public-surface-map')) {
        const link = document.createElement('link');
        link.id = 'leaflet-css-public-surface-map';
        link.rel = 'stylesheet';
        link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        document.head.appendChild(link);
      }

      const L = await import('leaflet');
      if (!isSubscribed || !mapContainerRef.current) return;

      if (!mapInstanceRef.current) {
        const container = mapContainerRef.current as HTMLDivElement & { _leaflet_id?: unknown };
        if (container._leaflet_id) {
          container._leaflet_id = null;
        }
        mapInstanceRef.current = L.map(mapContainerRef.current, {
          center: [49.82, 18.26],
          zoom: 11,
          attributionControl: true,
        });
      }

      const map = mapInstanceRef.current;

      if (tileLayerRef.current) {
        tileLayerRef.current.remove();
        tileLayerRef.current = null;
      }

      const tileUrl =
        mapLayer === 'satellite'
          ? 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'
          : 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}';

      tileLayerRef.current = L.tileLayer(tileUrl, {
        attribution: '&copy; Google Maps',
        maxZoom: 20,
      }).addTo(map);

      markersRef.current.forEach((m) => m.remove());
      markersRef.current.clear();

      const valid = filteredItems.filter(
        (i) =>
          i.latitude !== null &&
          i.longitude !== null &&
          Number.isFinite(i.latitude) &&
          Number.isFinite(i.longitude) &&
          (i.latitude !== 0 || i.longitude !== 0)
      );

      if (valid.length === 0) return;

      const bounds = L.latLngBounds([]);

      valid.forEach((item, index) => {
        const lat = item.latitude!;
        const lng = item.longitude!;
        bounds.extend([lat, lng]);

        const isSelected = item.id === activeId;
        const iconHtml = `
          <div style="
            display:flex;align-items:center;justify-content:center;
            width:${isSelected ? '34px' : '28px'};
            height:${isSelected ? '34px' : '28px'};
            background:${isSelected ? '#0284c7' : '#0f172a'};
            color:#ffffff;
            border:2.5px solid ${isSelected ? '#38bdf8' : '#ffffff'};
            border-radius:9999px;
            font-size:${isSelected ? '12px' : '11px'};
            font-weight:900;
            font-family:ui-sans-serif,system-ui,sans-serif;
            box-shadow:0 4px 12px rgba(15,23,42,0.45);
            transform:translate(-50%,-50%);
            cursor:pointer;
          ">${index + 1}</div>
        `;

        const icon = L.divIcon({
          className: 'seepoint-surface-pin',
          html: iconHtml,
          iconSize: [0, 0],
        });

        const marker = L.marker([lat, lng], { icon }).addTo(map);

        const popupHtml = `
          <div style="font-family:ui-sans-serif,system-ui,sans-serif;min-width:225px;max-width:260px;padding:2px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
              <span style="font-size:10px;font-weight:800;background:#e0f2fe;color:#0369a1;padding:2px 7px;border-radius:6px;">
                #${index + 1} · ${escapePopupHtml(item.code)}
              </span>
              <span style="font-size:10px;font-weight:700;color:#475569;">
                ${escapePopupHtml(item.mediaTypeLabel)}
              </span>
            </div>
            <strong style="font-size:13px;color:#0f172a;display:block;line-height:1.3;">
              ${escapePopupHtml(item.surfaceName)}
            </strong>
            <span style="font-size:11px;color:#475569;display:block;margin-top:2px;">
              ${escapePopupHtml([item.city, item.address].filter(Boolean).join(' · '))}
            </span>
            ${
              item.directionLabel
                ? `<div style="margin-top:4px;font-size:11px;color:#0284c7;font-weight:700;">Směr: ${escapePopupHtml(item.directionLabel)}</div>`
                : ''
            }
            ${
              item.photoUrl
                ? `<img src="${escapePopupHtml(item.photoUrl)}?thumbnail=1" alt="${escapePopupHtml(item.surfaceName)}" style="width:100%;height:110px;object-fit:cover;border-radius:8px;margin-top:8px;border:1px solid #cbd5e1;" />`
                : ''
            }
            <div style="display:flex;gap:6px;margin-top:8px;padding-top:6px;border-top:1px solid #e2e8f0;">
              <a href="https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}" target="_blank" rel="noopener noreferrer" style="flex:1;text-align:center;padding:5px 8px;background:#0284c7;color:#ffffff;border-radius:6px;font-size:11px;font-weight:700;text-decoration:none;">
                Google Maps ↗
              </a>
              <a href="https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}" target="_blank" rel="noopener noreferrer" style="flex:1;text-align:center;padding:5px 8px;background:#f1f5f9;color:#0f172a;border-radius:6px;font-size:11px;font-weight:700;text-decoration:none;border:1px solid #cbd5e1;">
                Street View ↗
              </a>
            </div>
          </div>
        `;

        marker.bindPopup(popupHtml);
        marker.on('click', () => {
          setActiveId(item.id);
          const cardEl = document.getElementById(`surface-card-${item.id}`);
          if (cardEl) cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });

        markersRef.current.set(item.id, marker);
      });

      if (!activeId) {
        if (valid.length === 1) {
          map.setView([valid[0].latitude!, valid[0].longitude!], 16);
        } else {
          map.fitBounds(bounds, { padding: [45, 45] });
        }
      }
    }

    void initOrUpdateMap();

    return () => {
      isSubscribed = false;
    };
  }, [filteredItems, mapLayer, activeId]);

  useEffect(() => {
    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  function focusOnMap(item: PublicSurfaceMapItem) {
    setActiveId(item.id);
    if (
      mapInstanceRef.current &&
      item.latitude !== null &&
      item.longitude !== null &&
      (item.latitude !== 0 || item.longitude !== 0)
    ) {
      mapInstanceRef.current.setView([item.latitude, item.longitude], 16, { animate: true });
      const marker = markersRef.current.get(item.id);
      if (marker) marker.openPopup();
    }
  }

  function handleCopyLink() {
    if (typeof window === 'undefined') return;
    void navigator.clipboard.writeText(window.location.href).then(() => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    });
  }

  const formattedDate = useMemo(() => {
    const d = new Date(createdAt);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });
  }, [createdAt]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/seepoint-app-icon.svg" alt="SeePOINT" className="h-9 w-9 rounded-xl shrink-0" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-sky-700">
                  {organizationName}
                </span>
                {formattedDate && (
                  <span className="text-[11px] text-slate-400 font-medium">· {formattedDate}</span>
                )}
              </div>
              <h1 className="text-lg sm:text-xl font-black text-slate-950 truncate">{title}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-1.5 text-xs font-extrabold text-sky-900">
              📍 {items.length}{' '}
              {items.length === 1 ? 'plocha' : items.length >= 2 && items.length <= 4 ? 'plochy' : 'ploch'}
            </span>
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100 transition cursor-pointer"
            >
              {copiedLink ? (
                <>
                  <CheckCircle2 size={14} className="text-emerald-600" />
                  <span className="text-emerald-700">Odkaz zkopírován</span>
                </>
              ) : (
                <>
                  <Copy size={14} />
                  <span>Kopírovat odkaz</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-5">
        {note && (
          <div className="rounded-2xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-sm text-slate-800">
            <strong className="font-bold text-sky-950 mr-1.5">Poznámka:</strong>
            <span>{note}</span>
          </div>
        )}

        {/* Search + City Filter + Map Layer Switch */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
            <div className="relative flex-1 max-w-xs">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Hledat kód, ulici, město…"
                className="w-full rounded-xl border border-slate-200 bg-white pl-8 pr-3 py-2 text-xs font-medium text-slate-800 focus:border-sky-500 focus:outline-none"
              />
            </div>

            {cities.length > 1 && (
              <select
                value={selectedCity}
                onChange={(e) => setSelectedCity(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
              >
                <option value="">Všechna města ({items.length})</option>
                {cities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setMapLayer('roadmap')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                mapLayer === 'roadmap' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers size={13} />
              <span>Mapa</span>
            </button>
            <button
              type="button"
              onClick={() => setMapLayer('satellite')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                mapLayer === 'satellite' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>🛰️ Satelit</span>
            </button>
          </div>
        </div>

        {/* Split Layout: Interactive Map + Cards List */}
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(340px,1fr)] items-start">
          {/* Interactive Map */}
          <div className="lg:sticky lg:top-20 rounded-3xl overflow-hidden border border-slate-200 bg-white shadow-sm">
            <div ref={mapContainerRef} className="h-[420px] sm:h-[560px] w-full z-10" />
          </div>

          {/* Surface Cards */}
          <div className="space-y-3">
            {filteredItems.map((item, index) => {
              const isSelected = activeId === item.id;
              const hasGps =
                item.latitude !== null &&
                item.longitude !== null &&
                (item.latitude !== 0 || item.longitude !== 0);

              return (
                <article
                  id={`surface-card-${item.id}`}
                  key={item.id}
                  onClick={() => focusOnMap(item)}
                  className={`rounded-2xl border bg-white p-3.5 shadow-2xs transition cursor-pointer ${
                    isSelected
                      ? 'border-sky-500 ring-2 ring-sky-500/20'
                      : 'border-slate-200 hover:border-sky-300'
                  }`}
                >
                  <div className="flex gap-3.5">
                    {/* Thumbnail */}
                    {item.photoUrl ? (
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          setLightboxItem(item);
                        }}
                        className="relative h-24 w-28 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 group"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`${item.photoUrl}?thumbnail=1`}
                          alt={item.surfaceName}
                          className="h-full w-full object-cover group-hover:scale-105 transition"
                        />
                        <span className="absolute bottom-1 right-1 rounded-md bg-slate-950/75 p-1 text-white">
                          <Maximize2 size={11} />
                        </span>
                      </div>
                    ) : (
                      <div className="flex h-24 w-28 shrink-0 flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-400 text-[11px] font-semibold">
                        <MapPin size={18} className="mb-1 text-slate-300" />
                        <span>Bez fotky</span>
                      </div>
                    )}

                    {/* Info */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-slate-900 px-1.5 text-[10px] font-black text-white">
                            {index + 1}
                          </span>
                          <span className="rounded bg-sky-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-sky-900">
                            {item.code}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500">
                            {item.mediaTypeLabel}
                            {item.dimensionsLabel ? ` · ${item.dimensionsLabel}` : ''}
                          </span>
                        </div>

                        {showOccupancy && item.occupancyStatusLabel && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                              item.isAvailable
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {item.occupancyStatusLabel}
                          </span>
                        )}
                      </div>

                      <h3 className="font-extrabold text-sm text-slate-950 leading-snug">
                        {item.surfaceName}
                      </h3>

                      <p className="text-xs text-slate-600 truncate">
                        {[item.city, item.address].filter(Boolean).join(' · ') || 'Lokalita neuvedena'}
                      </p>

                      {item.directionLabel && (
                        <p className="text-[11px] font-bold text-sky-700">
                          🧭 Směr: {item.directionLabel}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        {showPrices && item.priceMonthly !== null ? (
                          <span className="text-xs font-black text-emerald-700">
                            {item.priceMonthly.toLocaleString('cs-CZ')} Kč / měs.
                          </span>
                        ) : (
                          <span />
                        )}

                        {hasGps && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="flex items-center gap-2 text-[11px] font-bold"
                          >
                            <a
                              href={`https://www.google.com/maps/dir/?api=1&destination=${item.latitude},${item.longitude}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-sky-700 hover:underline"
                            >
                              <Navigation size={11} />
                              <span>Navigovat</span>
                            </a>
                            <a
                              href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${item.latitude},${item.longitude}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 hover:underline"
                            >
                              <span>Street View</span>
                              <ExternalLink size={10} />
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </main>

      {/* Photo Lightbox */}
      {lightboxItem && lightboxItem.photoUrl && (
        <div
          onClick={() => setLightboxItem(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl w-full rounded-2xl bg-slate-900 p-3 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setLightboxItem(null)}
              className="absolute right-4 top-4 z-10 rounded-full bg-slate-950/80 p-2 text-white hover:bg-slate-800 cursor-pointer"
            >
              <X size={18} />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxItem.photoUrl}
              alt={lightboxItem.surfaceName}
              className="max-h-[78vh] w-full object-contain rounded-xl bg-black"
            />
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-1 text-white">
              <div>
                <span className="font-mono text-xs font-bold text-sky-400 mr-2">
                  {lightboxItem.code}
                </span>
                <strong className="text-sm font-bold">{lightboxItem.surfaceName}</strong>
                <span className="text-xs text-slate-300 ml-2">
                  {[lightboxItem.city, lightboxItem.address].filter(Boolean).join(' · ')}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
