'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, CheckCircle2, Clock, Loader2, Mail, Users } from 'lucide-react';
import type {
  EmailNotificationCategoryMeta,
  EmailNotificationKey,
  EmailNotificationSettings,
} from '@/lib/settings/email-notifications';

export function EmailNotificationTogglesCard() {
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [settings, setSettings] = useState<EmailNotificationSettings | null>(null);
  const [categories, setCategories] = useState<EmailNotificationCategoryMeta[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/settings/email-notifications');
      const data = (await res.json()) as {
        settings?: EmailNotificationSettings;
        categories?: EmailNotificationCategoryMeta[];
        error?: string;
      };
      if (!res.ok || !data.settings) {
        throw new Error(data.error || 'Nepodařilo se načíst nastavení e-mailových upozornění.');
      }
      setSettings(data.settings);
      setCategories(data.categories || []);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Načtení selhalo.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function applyPatch(patch: Partial<EmailNotificationSettings>, indicatorKey: string, successLabel: string) {
    if (!settings) return;
    const optimistic = { ...settings, ...patch };
    setSettings(optimistic);
    setSavingKey(indicatorKey);
    setNotice('');
    setError('');
    try {
      const res = await fetch('/api/settings/email-notifications', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        settings?: EmailNotificationSettings;
        error?: string;
      };
      if (!res.ok || !data.settings) {
        throw new Error(data.error || 'Uložení se nezdařilo.');
      }
      setSettings(data.settings);
      setNotice(successLabel);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení selhalo.');
      void load();
    } finally {
      setSavingKey(null);
    }
  }

  function handleToggle(key: EmailNotificationKey, title: string) {
    if (!settings) return;
    const nextValue = !settings[key];
    void applyPatch(
      { [key]: nextValue },
      key,
      `${title}: ${nextValue ? 'zapnuto ✓' : 'vypnuto'}`
    );
  }

  function handleDisableAll() {
    if (!categories.length) return;
    const patch: Partial<EmailNotificationSettings> = {};
    for (const c of categories) patch[c.key] = false;
    void applyPatch(patch, '__all_off', 'Všechna automatická e-mailová upozornění byla vypnuta.');
  }

  if (loading) {
    return (
      <section className="card mt-6 flex items-center gap-3 text-sm text-slate-600">
        <Loader2 size={18} className="animate-spin text-sky-600" />
        <span>Načítám nastavení automatických e-mailů a upozornění…</span>
      </section>
    );
  }

  if (!settings) {
    return error ? (
      <section className="card mt-6 border-rose-200 bg-rose-50/40 text-sm text-rose-800">
        {error}
      </section>
    ) : null;
  }

  const enabledCount = categories.filter((c) => settings[c.key]).length;

  return (
    <section className="card mt-6 space-y-5 border-slate-200 bg-white">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-sky-100 text-sky-700">
            <Bell size={20} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-extrabold text-slate-900">
                Automaticky odesílané e-maily &amp; upozornění
              </h2>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700">
                Aktivní: {enabledCount} z {categories.length}
              </span>
            </div>
            <p className="text-sm text-slate-600 mt-0.5">
              Jedním kliknutím zapnete nebo vypnete jednotlivé automatické e-maily (expirace zakázek a pronájmů, úkoly na další den, manažerské přehledy a systémová upozornění).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={savingKey !== null || enabledCount === 0}
            onClick={handleDisableAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition cursor-pointer"
          >
            <BellOff size={14} />
            <span>Vypnout vše</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-900">
          <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-800">
          {error}
        </div>
      )}

      <div className="divide-y divide-slate-100">
        {categories.map((cat) => {
          const isOn = Boolean(settings[cat.key]);
          const isSavingThis = savingKey === cat.key || savingKey === '__all_off';
          return (
            <div
              key={cat.key}
              className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-1 min-w-0 pr-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-sm text-slate-900">{cat.title}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${
                      isOn
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {isOn ? 'Zapnuto' : 'Vypnuto'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{cat.description}</p>
                <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] text-slate-500 font-medium">
                  <span className="inline-flex items-center gap-1">
                    <Clock size={12} className="text-slate-400" />
                    <span>{cat.scheduleHint}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Users size={12} className="text-slate-400" />
                    <span>{cat.recipientsHint}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-400">
                    <Mail size={11} />
                    <span>{cat.templates.join(', ')}</span>
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                {isSavingThis && <Loader2 size={14} className="animate-spin text-sky-600" />}
                <button
                  type="button"
                  role="switch"
                  aria-checked={isOn}
                  disabled={savingKey !== null}
                  onClick={() => handleToggle(cat.key, cat.title)}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-60 ${
                    isOn ? 'bg-emerald-600' : 'bg-slate-300'
                  }`}
                  title={isOn ? 'Kliknutím vypnete odesílání' : 'Kliknutím zapnete odesílání'}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                      isOn ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-100">
        Ručně odesílané e-maily (např. přímé odeslání cenové nabídky klientovi, odeslání faktury, sdílení fotodokumentace nebo obnova hesla) zůstávají vždy funkční. Podrobné časy rozesílky a výběr pracovníků pro večerní plán upravíte v sekci{' '}
        <a href="/settings/work" className="font-bold text-sky-700 hover:underline">
          Nastavení práce &amp; e-mailový automat
        </a>
        .
      </p>
    </section>
  );
}
