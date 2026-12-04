'use client';

import { Check, MapPin } from 'lucide-react';
import { useOfferBasket, type BasketSurface } from '@/context/OfferBasketContext';

export function CarrierBasketToggleButton({
  surface,
  compact = false,
}: {
  surface: BasketSurface;
  compact?: boolean;
}) {
  const { toggleSurface, isSurfaceSelected } = useOfferBasket();
  const selected = isSurfaceSelected(surface.id);

  return (
    <button
      type="button"
      onClick={() => toggleSurface(surface)}
      title={
        selected
          ? 'Odebrat z výběru pro mapu / nabídku'
          : 'Vybrat plochu pro sdílenou mapu nebo nabídku'
      }
      className={`inline-flex items-center justify-center gap-1 rounded-xl font-bold text-xs transition cursor-pointer ${
        compact ? 'px-2.5 py-1.5' : 'py-2 px-3'
      } ${
        selected
          ? 'bg-emerald-600 text-white shadow-2xs hover:bg-emerald-500'
          : 'border border-slate-200 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800'
      }`}
    >
      {selected ? <Check size={13} /> : <MapPin size={13} className="text-sky-600" />}
      <span>{selected ? 'Vybráno' : 'Vybrat'}</span>
    </button>
  );
}
