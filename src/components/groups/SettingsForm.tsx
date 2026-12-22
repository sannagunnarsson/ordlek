import { useState, type FormEvent } from 'react';
import { useT } from '../../lib/i18n';
import type { ApiError } from '../../lib/api';
import { LANG_CODES } from '../../../shared/languages';
import { Segmented } from '../ui';
import { fill, langName, levelsOf, useGerr } from './shared';

export interface GroupFormValue {
  name: string; description: string; visibility: 'public' | 'private'; lang: string | null;
  levelMode: 'all' | 'one' | 'range'; levelMin: string | null; levelMax: string | null;
  maxMembers: number; joinPolicy: 'open' | 'request'; wordMode: 'shared' | 'individual';
  allowMixedLanguages: boolean; allowMixedLevels: boolean; legacyLevel?: string | null;
}

export function valueFromGroup(g: { name: string; description?: string; visibility?: string; lang: string | null; level: string | null; levelMin?: string | null; levelMax?: string | null;
  maxMembers?: number; joinPolicy?: string; wordMode: string; allowMixedLanguages: boolean; allowMixedLevels: boolean }): GroupFormValue {
  const min = g.levelMin ?? (g.level && !g.allowMixedLevels ? g.level : null);
  const max = g.levelMax ?? min;
  return {
    name: g.name, description: g.description ?? '', visibility: g.visibility === 'public' ? 'public' : 'private', lang: g.lang,
    levelMode: !min ? 'all' : min === max ? 'one' : 'range', levelMin: min, levelMax: max,
    maxMembers: g.maxMembers ?? 10, joinPolicy: g.joinPolicy === 'request' ? 'request' : 'open', wordMode: g.wordMode === 'shared' ? 'shared' : 'individual',
    allowMixedLanguages: g.allowMixedLanguages, allowMixedLevels: g.allowMixedLevels, legacyLevel: g.level,
  };
}

export function GroupSettingsForm({ initial, submitLabel, onSubmit, onCancel, minMembers = 2 }: {
  initial: GroupFormValue; submitLabel: string; onSubmit: (body: Record<string, unknown>) => Promise<void>; onCancel?: () => void; minMembers?: number;
}) {
  const { t, lang: ui } = useT();
  const gerr = useGerr();
  const [v, setV] = useState(initial);
  const [fail, setFail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pub = v.visibility === 'public';
  // Going public is a deliberate choice: a group that wasn't public already needs an explicit confirmation.
  const [pubOk, setPubOk] = useState(initial.visibility === 'public');
  const needsPubOk = pub && !pubOk;
  const shared = v.wordMode === 'shared';
  const levels = levelsOf(v.lang);
  const needsLang = pub || shared || !v.allowMixedLanguages;
  const hasLevels = Boolean(v.lang) && (needsLang || v.lang !== null);
  const sharedLevelMissing = shared && v.levelMode === 'all';
  const setLang = (lang: string | null) => setV({ ...v, lang, levelMode: 'all', levelMin: null, levelMax: null });
  const setMode = (m: GroupFormValue['levelMode']) => setV({ ...v, levelMode: m, levelMin: m === 'all' ? null : v.levelMin ?? levels[0], levelMax: m === 'all' ? null : m === 'one' ? v.levelMin ?? levels[0] : v.levelMax ?? levels[levels.length - 1] });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFail(null);
    const all = v.levelMode === 'all';
    const min = all ? null : v.levelMin;
    const max = all ? null : v.levelMode === 'one' ? v.levelMin : v.levelMax;
    try {
      await onSubmit({
        name: v.name, description: v.description, visibility: v.visibility, lang: needsLang || v.lang ? v.lang : null,
        levelMin: min, levelMax: max, maxMembers: v.maxMembers, joinPolicy: pub ? v.joinPolicy : 'open', wordMode: v.wordMode,
        allowMixedLanguages: pub || shared ? false : v.allowMixedLanguages, allowMixedLevels: v.allowMixedLevels,
        level: shared || !v.allowMixedLevels ? min ?? v.legacyLevel ?? null : null,
      });
    } catch (e2) {
      setFail((e2 as ApiError).code);
    } finally {
      setBusy(false);
    }
  }
  const nameLen = [...v.name.trim()].length;
  return (
    <form onSubmit={submit} className="surface space-y-6 p-5 sm:p-6">
      <div>
        <label className="label" htmlFor="gname">{t('gcName')}</label>
        <input id="gname" className="field" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={60} required aria-describedby="gname-h" />
        <p id="gname-h" className="mt-1 text-sm text-ink-soft">{t('gcNameHelp')}</p>
      </div>
      <div>
        <label className="label" htmlFor="gdesc">{t('gcDesc')}</label>
        <textarea id="gdesc" className="field min-h-24" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} placeholder={t('gcDescPh')} maxLength={300} />
        <p className="mt-1 text-right text-sm text-ink-soft" aria-hidden="true">{[...v.description].length}/300</p>
      </div>
      <fieldset>
        <legend className="label">{t('gcVisibility')}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(['private', 'public'] as const).map((k) => (
            <label key={k} className={`flex cursor-pointer gap-3 rounded-2xl p-4 ${v.visibility === k ? 'bg-accent/30 ring-2 ring-ink' : 'ring-1 ring-ink/25 hover:ring-ink'}`}>
              <input type="radio" name="vis" className="mt-1 h-5 w-5 accent-ink" checked={v.visibility === k} onChange={() => setV({ ...v, visibility: k, lang: k === 'public' ? v.lang : v.lang })} />
              <span><span className="block font-bold">{k === 'public' ? t('gcPublic') : t('gcPrivate')}</span>
                <span className="text-sm text-ink-soft">{k === 'public' ? t('gcPublicHelp') : t('gcPrivateHelp')}</span></span>
            </label>
          ))}
        </div>
        {pub && initial.visibility !== 'public' && (
          <label className="mt-3 flex gap-3 rounded-2xl bg-paper-deep/70 p-3 text-sm">
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-ink" checked={pubOk} onChange={(e) => setPubOk(e.target.checked)} required />
            <span>{t('gcPublicConfirm')}</span>
          </label>
        )}
      </fieldset>
      {!pub && !shared && (
        <label className="flex items-center gap-3">
          <input type="checkbox" className="h-5 w-5 accent-ink" checked={v.allowMixedLanguages} onChange={(e) => setV({ ...v, allowMixedLanguages: e.target.checked, lang: e.target.checked ? null : v.lang, levelMode: 'all', levelMin: null, levelMax: null })} />
          {t('mixedLanguages')}
        </label>
      )}
      {(needsLang || v.lang) && (
        <div>
          <label className="label" htmlFor="glang">{t('gcLang')}</label>
          <select id="glang" className="field" value={v.lang ?? ''} onChange={(e) => setLang(e.target.value || null)} required={needsLang}>
            <option value="">—</option>
            {LANG_CODES.map((l) => <option key={l} value={l}>{langName(l, ui)}</option>)}
          </select>
          {pub && <p className="mt-1 text-sm text-ink-soft">{t('gcPublicOneLang')}</p>}
        </div>
      )}
      {hasLevels && v.lang && (
        <fieldset>
          <legend className="label">{t('gcLevels')}</legend>
          <Segmented label={t('gcLevels')} value={v.levelMode} onChange={setMode}
            options={[{ value: 'all', label: t('gcLevelAll') }, { value: 'one', label: t('gcLevelOne') }, { value: 'range', label: t('gcLevelRange') }]} />
          {v.levelMode !== 'all' && (
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <div>
                <label className="label" htmlFor="gl-min">{v.levelMode === 'one' ? t('gLevelLabel') : t('gcFrom')}</label>
                <select id="gl-min" className="field" value={v.levelMin ?? ''} onChange={(e) => setV({ ...v, levelMin: e.target.value, levelMax: v.levelMode === 'one' ? e.target.value : v.levelMax })}>
                  {levels.map((l) => <option key={l}>{l}</option>)}
                </select>
              </div>
              {v.levelMode === 'range' && (
                <div>
                  <label className="label" htmlFor="gl-max">{t('gcTo')}</label>
                  <select id="gl-max" className="field" value={v.levelMax ?? ''} onChange={(e) => setV({ ...v, levelMax: e.target.value })}>
                    {levels.map((l) => <option key={l}>{l}</option>)}
                  </select>
                </div>
              )}
            </div>
          )}
        </fieldset>
      )}
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="gmax">{t('gcMax')}</label>
          <input id="gmax" type="number" inputMode="numeric" className="field" min={Math.max(2, minMembers)} max={30} value={v.maxMembers}
            onChange={(e) => setV({ ...v, maxMembers: Math.round(Number(e.target.value)) || 0 })} aria-describedby="gmax-h" />
          <p id="gmax-h" className="mt-1 text-sm text-ink-soft">{t('gcMaxHelp')}</p>
        </div>
        {pub && (
          <div>
            <p className="label">{t('gcJoinPolicy')}</p>
            <Segmented label={t('gcJoinPolicy')} value={v.joinPolicy} onChange={(joinPolicy) => setV({ ...v, joinPolicy })}
              options={[{ value: 'open', label: t('gcJoinOpen') }, { value: 'request', label: t('gcJoinRequest') }]} />
          </div>
        )}
      </div>
      <div>
        <p className="label">{t('gcWords')}</p>
        <Segmented label={t('gcWords')} value={v.wordMode} onChange={(wordMode) => setV({ ...v, wordMode, allowMixedLanguages: wordMode === 'shared' ? false : v.allowMixedLanguages })}
          options={[{ value: 'individual', label: t('wordModeIndividual') }, { value: 'shared', label: t('wordModeShared') }]} />
        {shared && v.levelMode !== 'all' && v.levelMin && <p className="mt-2 text-sm text-ink-soft">{fill(t('gcSharedLevel'), { level: v.levelMin })}</p>}
        {sharedLevelMissing && <p role="status" className="mt-2 text-sm text-bad">{t('gcSharedNeedsLevel')}</p>}
      </div>
      {fail && <p role="alert" className="text-bad">{gerr(fail)}</p>}
      <div className="flex gap-3">
        {onCancel && <button type="button" className="btn-ghost" onClick={onCancel}>{t('back')}</button>}
        <button className="btn-ink min-h-13 flex-1 sm:flex-none" disabled={busy || nameLen < 3 || sharedLevelMissing || needsPubOk || (needsLang && !v.lang)}>{submitLabel}</button>
      </div>
    </form>
  );
}
