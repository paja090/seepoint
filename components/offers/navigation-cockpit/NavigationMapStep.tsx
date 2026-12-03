'use client';

import { useState } from 'react';
import {
  Plus,
  Crosshair,
  Sparkles,
  Eye,
} from 'lucide-react';
import type { DraftPoint, DraftTarget } from './types';
import { GoogleNavigationOfferMap } from '../GoogleNavigationOfferMap';
import { NavigationPointList } from './NavigationPointList';
import { NavigationPointDrawer } from './NavigationPointDrawer';
import { NavigationStreetViewModal } from './NavigationStreetViewModal';

interface NavigationMapStepProps {
  points: DraftPoint[];
  targets: DraftTarget[];
  onPointsChange: (points: DraftPoint[]) => void;
  onTargetsChange: (targets: DraftTarget[]) => void;
  mode: 'target' | 'point';
  onModeChange: (mode: 'target' | 'point') => void;
  onAddPoint: () => void;
  onMapClick: (lat: number, lng: number, address?: string) => void;
  onPointMove: (id: string, lat: number, lng: number, calculatedDist?: number, polyline?: string, address?: string) => void;
  onRecalculateRoutes: () => Promise<void>;
  recalculatingRoutes: boolean;
  proposalMode: 'LOCATION_SELECTION' | 'PRICED_QUOTE';
  onOpenVisualizer?: (pointId: string) => void;
  onUploadSitePhoto?: (pointId: string, file: File) => void;
  onApplyCatalogRatesToPoint?: (pointId: string) => void;
}

export function NavigationMapStep({
  points,
  targets,
  onPointsChange,
  onTargetsChange,
  mode,
  onModeChange,
  onAddPoint,
  onMapClick,
  onPointMove,
  onRecalculateRoutes,
  recalculatingRoutes,
  proposalMode,
  onOpenVisualizer,
  onUploadSitePhoto,
  onApplyCatalogRatesToPoint,
}: NavigationMapStepProps) {
  const [selectedPointId, setSelectedPointId] = useState<string | null>(points[0]?.id || null);
  const [editingPoint, setEditingPoint] = useState<DraftPoint | null>(null);
  const [streetViewPoint, setStreetViewPoint] = useState<DraftPoint | null>(null);

  const activeTarget = targets[0];

  function handleSelectPoint(id: string) {
    setSelectedPointId(id);
  }

  function handleOpenDetail(point: DraftPoint) {
    setEditingPoint(point);
    setSelectedPointId(point.id);
  }

  function handleCloseDetail() {
    setEditingPoint(null);
  }

  function handleUpdatePoint(id: string, updates: Partial<DraftPoint>) {
    onPointsChange(
      points.map((p) => (p.id === id ? { ...p, ...updates } : p))
    );
    if (editingPoint && editingPoint.id === id) {
      setEditingPoint((prev) => (prev ? { ...prev, ...updates } : null));
    }
  }

  function handleDuplicatePoint(id: string) {
    const original = points.find((p) => p.id === id);
    if (!original) return;

    const newPoint: DraftPoint = {
      ...original,
      id: `point-${Date.now()}`,
      label: `${original.label} (kopie)`,
      latitude: original.latitude + 0.0003,
      longitude: original.longitude + 0.0003,
      stableKey: undefined,
      sitePhotoId: undefined,
      sitePhotoUrl: undefined,
      visualizedPhotoUrl: undefined,
    };

    const next = [...points, newPoint];
    onPointsChange(next);
    setSelectedPointId(newPoint.id);
  }

  function handleDeletePoint(id: string) {
    const next = points.filter((p) => p.id !== id);
    onPointsChange(next);
    if (selectedPointId === id) {
      setSelectedPointId(next[0]?.id || null);
    }
    if (editingPoint?.id === id) {
      setEditingPoint(null);
    }
  }

  function handleMovePoint(fromIndex: number, toIndex: number) {
    if (fromIndex < 0 || fromIndex >= points.length || toIndex < 0 || toIndex >= points.length) return;
    const updated = [...points];
    const [moved] = updated.splice(fromIndex, 1);
    updated.splice(toIndex, 0, moved);
    onPointsChange(updated);
  }

  return (
    <div className="space-y-4">
      {/* Top Action Toolbar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onAddPoint}
            className="rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-sky-700 transition flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={15} />
            <span>+ Přidat navigační bod</span>
          </button>

          <button
            type="button"
            onClick={() => onModeChange('target')}
            className={`rounded-xl px-3.5 py-2 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              mode === 'target'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Crosshair size={14} />
            <span>Zaměřit cíl ({activeTarget?.name || 'Prodejnu'})</span>
          </button>

          {points.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const targetPt = points.find((p) => p.id === selectedPointId) || points[0];
                setStreetViewPoint(targetPt);
              }}
              className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-bold text-sky-900 hover:bg-sky-100 hover:border-sky-300 shadow-2xs transition flex items-center gap-1.5 cursor-pointer"
              title="Otevřít 360° Street View průzkum pro ověření sloupů VO a odečtení čísel sloupů z kanceláře"
            >
              <Eye size={14} className="text-sky-600" />
              <span>360° Street View (průzkum VO)</span>
            </button>
          )}

          {targets.length > 0 && points.length > 0 && (
            <button
              type="button"
              disabled={recalculatingRoutes}
              onClick={() => void onRecalculateRoutes()}
              className="rounded-xl border border-indigo-200 bg-gradient-to-r from-indigo-50 via-sky-50 to-blue-50 px-3.5 py-2 text-xs font-black text-indigo-950 hover:border-indigo-300 hover:from-indigo-100 hover:to-blue-100 shadow-2xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              title="Spustit AI kontrolu: vypočte reálné trasy, směry šipek (vpravo/vlevo/rovně), vzdálenosti, zóny a pravdivá směrová rčení"
            >
              <Sparkles size={14} className={`text-indigo-600 ${recalculatingRoutes ? 'animate-spin' : ''}`} />
              <span>{recalculatingRoutes ? 'AI kontroluje trasy a směry...' : '✨ AI Kontrola tras a směrových rčení'}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-500 font-semibold">
          <span>
            📍 <strong>{points.length}</strong> {points.length === 1 ? 'bod' : points.length < 5 ? 'body' : 'bodů'}
          </span>
          <span>·</span>
          <span>
            🎯 <strong>{targets.length}</strong> {targets.length === 1 ? 'prodejna' : targets.length < 5 ? 'prodejny' : 'prodejen'}
          </span>
        </div>
      </div>

      {/* Main Workspace: Compact Sticky Map (5 cols) + Spacious Points List (7 cols) */}
      <div className="grid gap-4 lg:grid-cols-12 items-start">
        {/* Left Column: Compact Sticky Map (5 of 12 cols = 42%) */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-3 shadow-xs lg:sticky lg:top-4 z-10">
          <GoogleNavigationOfferMap
            compact={true}
            mode={mode}
            targets={targets.map((t) => ({
              id: t.id,
              latitude: t.latitude,
              longitude: t.longitude,
              label: t.name,
              address: t.address,
              color: t.color,
            }))}
            target={activeTarget ? {
              id: activeTarget.id,
              latitude: activeTarget.latitude,
              longitude: activeTarget.longitude,
              label: activeTarget.name || 'Cíl navigace',
              address: activeTarget.address,
              color: activeTarget.color,
            } : undefined}
            onTargetSelect={(place, targetId) => {
              const moved = targetId ? targets.find((t) => t.id === targetId) : activeTarget;
              if (moved) {
                const updated = {
                  ...moved,
                  latitude: place.latitude,
                  longitude: place.longitude,
                  name: moved.name || place.label,
                  address: place.address || moved.address,
                };
                onTargetsChange(targets.map((t) => (t.id === moved.id ? updated : t)));
                onModeChange('point');
              }
            }}
            onMapClick={onMapClick}
            onPointMove={onPointMove}
            points={points}
            selectedPointId={selectedPointId}
            onPointClick={(id) => {
              setSelectedPointId(id);
              const pt = points.find((p) => p.id === id);
              if (pt) setEditingPoint(pt);
            }}
          />
        </div>

        {/* Right Column: Spacious Points List (7 of 12 cols = 58%) */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <span>Navigační body trasy</span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-black text-slate-700">
                {points.length}
              </span>
            </h3>
            <span className="text-[11px] text-slate-400">Kliknutím otevřete detail</span>
          </div>

          <NavigationPointList
            points={points}
            targets={targets}
            selectedPointId={selectedPointId}
            onSelectPoint={handleSelectPoint}
            onOpenDetail={handleOpenDetail}
            onOpenStreetView={(pt) => setStreetViewPoint(pt)}
            onDuplicatePoint={handleDuplicatePoint}
            onDeletePoint={handleDeletePoint}
            onMovePoint={handleMovePoint}
            proposalMode={proposalMode}
          />
        </div>
      </div>

      {/* Slide-over Side Drawer for Point Details */}
      {editingPoint && (() => {
        const activeIndex = points.findIndex((p) => p.id === editingPoint.id);
        const activePoint = activeIndex >= 0 ? points[activeIndex] : editingPoint;
        return (
          <NavigationPointDrawer
            point={activePoint}
            pointIndex={activeIndex >= 0 ? activeIndex : 0}
            onClose={handleCloseDetail}
            onUpdatePoint={handleUpdatePoint}
            targets={targets}
            proposalMode={proposalMode}
            onOpenVisualizer={onOpenVisualizer}
            onUploadSitePhoto={onUploadSitePhoto}
            onOpenStreetView={(pt) => setStreetViewPoint(pt)}
            onApplyCatalogRatesToPoint={(ptId) => {
              onApplyCatalogRatesToPoint?.(ptId);
            }}
            onRecalculateRoute={async (_ptId) => {
              await onRecalculateRoutes();
            }}
          />
        );
      })()}

      {/* 360° Street View Modal for Rapid Field Verification */}
      {streetViewPoint && (
        <NavigationStreetViewModal
          point={points.find((p) => p.id === streetViewPoint.id) || streetViewPoint}
          points={points}
          onClose={() => setStreetViewPoint(null)}
          onSelectPoint={(pt) => {
            setStreetViewPoint(pt);
            setSelectedPointId(pt.id);
          }}
          onUpdatePoint={handleUpdatePoint}
          onAdoptLocation={onPointMove}
          onOpenVisualizer={onOpenVisualizer}
        />
      )}
    </div>
  );
}
