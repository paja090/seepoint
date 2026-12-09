'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Map, MapPin, Navigation, Plus, Trash2, X } from 'lucide-react';
import type { NavigationOrderDetail } from '@/lib/navigation/types';
import { DEFAULT_NAVIGATION_RATES } from '@/lib/offers/navigation-pricing';

type BoardDraftRow = {
  id: string;
  label: string;
  city: string;
  address: string;
  pillarNumber: string;
  mountingType: 'LIGHT_POLE' | 'COLUMN' | 'TRACTION';
  variant: string;
  arrowDirection: string;
  distanceMeters: string;
  gpsOrMapInput: string;
  unitPrice: string;
  productionPrice: string;
  installationPrice: string;
  note: string;
};

function createEmptyRow(defaultCity: string, nextIndex: number): BoardDraftRow {
  return {
    id: `row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: `P${nextIndex} - `,
    city: defaultCity || 'Ostrava',
    address: '',
    pillarNumber: '',
    mountingType: 'LIGHT_POLE',
    variant: '670 × 900 mm',
    arrowDirection: 'Rovně',
    distanceMeters: '',
    gpsOrMapInput: '',
    unitPrice: DEFAULT_NAVIGATION_RATES.rentalPrice,
    productionPrice: DEFAULT_NAVIGATION_RATES.productionPrice,
    installationPrice: DEFAULT_NAVIGATION_RATES.installationPrice,
    note: '',
  };
}

export function AddNavigationBoardsModal({
  open,
  navigationOrderId,
  orderNumber,
  clientId,
  clientName,
  defaultCity = 'Ostrava',
  existingBoardsCount = 0,
  onClose,
  onSuccess,
}: {
  open: boolean;
  navigationOrderId: string;
  orderNumber: string;
  clientId: string;
  clientName: string;
  defaultCity?: string;
  existingBoardsCount?: number;
  onClose: () => void;
  onSuccess: (updatedOrder: NavigationOrderDetail, message: string) => void;
}) {
  const [rows, setRows] = useState<BoardDraftRow[]>(() => [
    createEmptyRow(defaultCity, existingBoardsCount + 1),
  ]);
  const [switchToActiveWorkflow, setSwitchToActiveWorkflow] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  function updateRow(id: string, patch: Partial<BoardDraftRow>) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  function handleAddRow() {
    setRows((prev) => [
      ...prev,
      createEmptyRow(defaultCity, existingBoardsCount + prev.length + 1),
    ]);
  }

  function handleRemoveRow(id: string) {
    setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const cleanRows = rows.filter((r) => r.label.trim().length > 0 && r.label.trim() !== `P${existingBoardsCount + 1} -`);
    if (cleanRows.length === 0) {
      setError('Vyplňte název / umístění alespoň u jedné nové navigační tabule (např. „P18 - Rudná - 600 m vpravo“).');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/navigation/orders/${encodeURIComponent(navigationOrderId)}/points`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boards: cleanRows,
          switchToActiveWorkflow,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || 'Nepodařilo se přidat nové navigační tabule.');
      }
      onSuccess(json.order, json.message || 'Nové navigační tabule byly přidány do zakázky.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba při ukládání nových tabulí.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-5 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        {/* HEADER */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-gradient-to-r from-sky-950 via-slate-900 to-indigo-950 px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-sky-500 text-white shadow-sm">
              <Navigation className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base sm:text-lg font-black">
                  Rozšířit navigaci o nové tabule ({clientName})
                </h3>
                <span className="rounded-full bg-sky-400/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-sky-200">
                  {orderNumber} · stávajících {existingBoardsCount} tabulí
                </span>
              </div>
              <p className="text-xs text-slate-300">
                Přidejte 1 nebo více nových navigačních tabulí přímo do zakázky, nebo je nejprve navrhněte na mapě jako nabídku.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label="Zavřít"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* ALTERNATIVE WORKFLOW CALLOUT: VISUAL MAP PROPOSAL */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-100 bg-indigo-50/80 px-5 py-3 text-xs">
          <div className="flex items-center gap-2 text-indigo-950">
            <Map className="h-4 w-4 shrink-0 text-indigo-600" />
            <span>
              <strong>Tip:</strong> Chcete klientovi nejprve poslat vizuální návrh nových pozic s mapou, trasou a Street View ke schválení?
            </span>
          </div>
          <Link
            href={`/offers/new/navigation?clientId=${encodeURIComponent(clientId)}&expandOrderId=${encodeURIComponent(navigationOrderId)}`}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-indigo-700 shadow-2xs shrink-0"
          >
            <span>🗺️ Otevřít návrh rozšíření na mapě (Nabídka) →</span>
          </Link>
        </div>

        {/* FORM BODY */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
              {error}
            </div>
          )}

          <div className="space-y-4">
            {rows.map((row, idx) => (
              <div
                key={row.id}
                className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3 shadow-2xs"
              >
                <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-sky-900">
                    <MapPin className="h-3.5 w-3.5 text-sky-600" />
                    Nová navigační tabule #{idx + 1}
                  </span>
                  {rows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveRow(row.id)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Odebrat</span>
                    </button>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-6">
                    <label className="block text-[11px] font-bold text-slate-700">
                      Označení a popis pozice *
                    </label>
                    <input
                      type="text"
                      required
                      value={row.label}
                      onChange={(e) => updateRow(row.id, { label: e.target.value })}
                      placeholder="např. P17 - Rudná - 800 m vpravo"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 focus:border-sky-500 outline-none"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-700">Město</label>
                    <input
                      type="text"
                      value={row.city}
                      onChange={(e) => updateRow(row.id, { city: e.target.value })}
                      placeholder="Ostrava"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-sky-500 outline-none"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-700">Ulice / Křižovatka</label>
                    <input
                      type="text"
                      value={row.address}
                      onChange={(e) => updateRow(row.id, { address: e.target.value })}
                      placeholder="např. Rudná u sjezdu"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-sky-500 outline-none"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-700">Číslo sloupu VO</label>
                    <input
                      type="text"
                      value={row.pillarNumber}
                      onChange={(e) => updateRow(row.id, { pillarNumber: e.target.value })}
                      placeholder="např. 412 (volitelné)"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-sky-500 outline-none"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-700">Typ nosiče</label>
                    <select
                      value={row.mountingType}
                      onChange={(e) =>
                        updateRow(row.id, {
                          mountingType: e.target.value as BoardDraftRow['mountingType'],
                        })
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                    >
                      <option value="LIGHT_POLE">Sloup VO</option>
                      <option value="COLUMN">Samostatný sloupek</option>
                      <option value="TRACTION">Trakční vedení</option>
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700">Směr šipky</label>
                    <select
                      value={row.arrowDirection}
                      onChange={(e) => updateRow(row.id, { arrowDirection: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                    >
                      <option value="Rovně">↑ Rovně</option>
                      <option value="Vpravo">↱ Vpravo</option>
                      <option value="Vlevo">↰ Vlevo</option>
                      <option value="Otočit se">↶ Otočit se</option>
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700">Vzdálenost (m)</label>
                    <input
                      type="number"
                      min="0"
                      value={row.distanceMeters}
                      onChange={(e) => updateRow(row.id, { distanceMeters: e.target.value })}
                      placeholder="např. 800"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700">Rozměr tabule</label>
                    <select
                      value={row.variant}
                      onChange={(e) => updateRow(row.id, { variant: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                    >
                      <option value="670 × 900 mm">670 × 900 mm</option>
                      <option value="800 × 1200 mm">800 × 1200 mm</option>
                      <option value="500 × 700 mm">500 × 700 mm</option>
                      <option value="Atypický rozměr">Atypický rozměr</option>
                    </select>
                  </div>

                  <div className="sm:col-span-6">
                    <label className="block text-[11px] font-bold text-slate-700">
                      GPS souřadnice nebo odkaz z Google Map
                    </label>
                    <input
                      type="text"
                      value={row.gpsOrMapInput}
                      onChange={(e) => updateRow(row.id, { gpsOrMapInput: e.target.value })}
                      placeholder="Vložte odkaz z Google Maps nebo např. 49.85679, 18.25951"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-sky-500 outline-none"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700">Pronájem (Kč)</label>
                    <input
                      type="number"
                      min="0"
                      value={row.unitPrice}
                      onChange={(e) => updateRow(row.id, { unitPrice: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700">Výroba (Kč)</label>
                    <input
                      type="number"
                      min="0"
                      value={row.productionPrice}
                      onChange={(e) => updateRow(row.id, { productionPrice: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700">Montáž (Kč)</label>
                    <input
                      type="number"
                      min="0"
                      value={row.installationPrice}
                      onChange={(e) => updateRow(row.id, { installationPrice: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                    />
                  </div>

                  <div className="sm:col-span-12">
                    <input
                      type="text"
                      value={row.note}
                      onChange={(e) => updateRow(row.id, { note: e.target.value })}
                      placeholder="Volitelná poznámka k nové tabuli (např. oboustranná, nový rámeček, termín výlepu…)"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={handleAddRow}
            className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-sky-400 bg-sky-50/70 px-4 py-2 text-xs font-extrabold text-sky-900 hover:bg-sky-100 transition"
          >
            <Plus className="h-4 w-4" />
            <span>Přidat další novou tabuli do rozšíření</span>
          </button>

          <label className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={switchToActiveWorkflow}
              onChange={(e) => setSwitchToActiveWorkflow(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded text-sky-600"
            />
            <span className="text-slate-800">
              <strong className="font-black text-slate-950">
                Poslat nové tabule rovnou do realizace (Grafika ➔ Výroba ➔ Montáž)
              </strong>
              <span className="block text-[11px] text-slate-600 mt-0.5">
                Stávajících {existingBoardsCount} historických/aktivních tabulí zůstane beze změny ve stavu „Namontováno“ a nové tabule se zařadí k přípravě grafiky a montáži.
              </span>
            </span>
          </label>

          {/* FOOTER */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              Zrušit
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-5 py-2.5 text-xs font-black text-white hover:bg-sky-700 disabled:opacity-50 shadow-sm cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>
                {saving
                  ? 'Ukládám nové tabule…'
                  : `Uložit a rozšířit zakázku (+${rows.length} ${rows.length === 1 ? 'tabule' : 'tabule/í'})`}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
