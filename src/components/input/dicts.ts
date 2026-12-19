// Lazy loaders for the static input dictionaries in public/ime/. Fetched only when an assisted mode opens,
// then kept in memory for the rest of the session.
import { useEffect, useState } from 'react';
import { parseZhDict, type ZhDict } from '../../../shared/ime/pinyin';
import { parseJaDict, type JaDict } from '../../../shared/ime/kana';

// Bump when the files in public/ime/ are rebuilt: the service worker caches static files cache-first.
const VERSION = '1';
const cache: { zh?: Promise<ZhDict>; ja?: Promise<JaDict> } = {};

async function fetchText(path: string) {
  const res = await fetch(path, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`ime ${res.status}`);
  return res.text();
}

export function loadZh(): Promise<ZhDict> {
  return (cache.zh ??= fetchText(`/ime/zh-pinyin.tsv?v=${VERSION}`).then(parseZhDict).catch((e) => {
    delete cache.zh;
    throw e;
  }));
}
export function loadJa(): Promise<JaDict> {
  return (cache.ja ??= fetchText(`/ime/ja-kanji.tsv?v=${VERSION}`).then(parseJaDict).catch((e) => {
    delete cache.ja;
    throw e;
  }));
}

type State<T> = { status: 'idle' | 'loading' | 'error'; dict: null } | { status: 'ready'; dict: T };

/** Loads the dictionary for `lang` when `active` becomes true. `retry` reloads after an error. */
export function useImeDict<T extends ZhDict | JaDict>(lang: 'zh' | 'ja', active: boolean): [State<T>, () => void] {
  const [state, setState] = useState<State<T>>({ status: 'idle', dict: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setState((s) => (s.status === 'ready' ? s : { status: 'loading', dict: null }));
    (lang === 'zh' ? loadZh() : loadJa()).then(
      (d) => live && setState({ status: 'ready', dict: d as T }),
      () => live && setState({ status: 'error', dict: null }),
    );
    return () => {
      live = false;
    };
  }, [lang, active, attempt]);
  return [state, () => setAttempt((n) => n + 1)];
}
