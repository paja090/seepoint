'use client';

import { useState, FormEvent } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  MapPin,
  Share2,
  X,
} from 'lucide-react';

export interface ShareableSurfaceEntry {
  id: string;
  name: string;
  carrierId?: string;
  carrierCode?: string;
  city?: string;
}

export function ShareSurfaceMapModal({
  isOpen,
  onClose,
  surfaces,
}: {
  isOpen: boolean;
  onClose: () => void;
  surfaces: ShareableSurfaceEntry[];
}) {
  const [title, setTitle] = useState('Mapa vybraných reklamních ploch');
  const [note, setNote] = useState('');
  const [showPrices, setShowPrices] = useState(false);
  const [showOccupancy, setShowOccupancy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [sharePath, setSharePath] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const fullShareUrl =
    sharePath && typeof window !== 'undefined'
      ? `${window.location.origin}${sharePath}`
      : sharePath || '';

  async function handleGenerate(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const surfaceIds = surfaces.map((s) => s.id);
      const carrierIds = surfaces
        .map((s) => s.carrierId)
        .filter((cid): cid is string => Boolean(cid));

      const res = await fetch('/api/surface-maps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          note: note.trim() || undefined,
          surfaceIds,
          carrierIds,
          showPrices,
          showOccupancy,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        publicUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.publicUrl) {
        throw new Error(data.error || 'Nepodařilo se vygenerovat odkaz na mapu.');
      }
      setSharePath(data.publicUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Generování mapy selhalo.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleCopy() {
    if (!fullShareUrl) return;
    void navigator.clipboard.writeText(fullShareUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    });
  }

  function handleClose() {
    setSharePath(null);
    setError('');
    setCopied(false);
    onClose();
  }

  return (
    <div
      onClick={handleClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl space-y-5"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sky-100 text-sky-700">
              <MapPin size={20} />
            </div>
            <div>
              <h3 className="text-lg font-extrabold text-slate-950">
                Vygenerovat sdílenou mapu ploch
              </h3>
              <p className="text-xs text-slate-500">
                Vybráno {surfaces.length}{' '}
                {surfaces.length === 1 ? 'plocha' : surfaces.length <= 4 ? 'plochy' : 'ploch'} · veřejný odkaz bez přihlášení
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {!sharePath ? (
          <form onSubmit={handleGenerate} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Název mapy pro klienta
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Např. Vybrané plochy – Ostrava a okolí"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-semibold text-slate-900 focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Poznámka nad mapou (volitelné)
              </label>
              <textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Doplňující informace ke kampani nebo doporučeným směrům…"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs text-slate-800 focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 pt-1">
              <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPrices}
                  onChange={(e) => setShowPrices(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-sky-600"
                />
                <span>Zobrazit ceníkové ceny</span>
              </label>

              <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showOccupancy}
                  onChange={(e) => setShowOccupancy(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-sky-600"
                />
                <span>Zobrazit stav obsazenosti</span>
              </label>
            </div>

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-800">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={handleClose}
                className="rounded-xl px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Zrušit
              </button>
              <button
                type="submit"
                disabled={submitting || surfaces.length === 0}
                className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-xs font-black text-white shadow-sm hover:bg-sky-500 disabled:opacity-60 transition cursor-pointer"
              >
                {submitting ? <Loader2 size={15} className="animate-spin" /> : <Share2 size={15} />}
                <span>Vytvořit odkaz na mapu</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-900">
              <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
              <span>Mapa byla vytvořena! Odkaz funguje bez přihlášení a můžete ho ihned poslat.</span>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                Veřejný odkaz pro odeslání klientovi
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={fullShareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-800"
                />
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 transition cursor-pointer shrink-0"
                >
                  {copied ? <CheckCircle2 size={14} className="text-emerald-400" /> : <Copy size={14} />}
                  <span>{copied ? 'Zkopírováno' : 'Kopírovat'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <a
                href={sharePath}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2.5 text-xs font-black text-white hover:bg-sky-500 transition"
              >
                <span>Otevřít mapu</span>
                <ExternalLink size={14} />
              </a>

              <a
                href={`https://wa.me/?text=${encodeURIComponent(`${title}: ${fullShareUrl}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100 transition"
              >
                <span>WhatsApp</span>
              </a>

              <a
                href={`mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(`Dobrý den,\n\nposílám interaktivní mapu vybraných reklamních ploch:\n${fullShareUrl}\n`)}`}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-800 hover:bg-slate-50 transition"
              >
                <Mail size={14} />
                <span>E-mail</span>
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
