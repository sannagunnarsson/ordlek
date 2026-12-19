// Hand-built line illustrations: an ink outline, one accent fill, a little wobble. No image APIs.
import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { useT } from '../lib/i18n';
import { illustrationFor } from '../illustrations/registry';
import { assetFor, type AssetCategory, type AssetNames } from '../illustrations/assets';

const ink = 'var(--color-ink)';
const stroke = { stroke: ink, strokeWidth: 3.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };

export type Mood = 'idle' | 'happy' | 'sad' | 'thinking' | 'wave' | 'waiting' | 'celebrate' | 'win' | 'streak';

const MOOD_MOTION: Partial<Record<Mood, string>> = { happy: 'mascot-hop', celebrate: 'mascot-hop', win: 'mascot-hop', wave: 'mascot-wave', waiting: 'mascot-sway', streak: 'mascot-hop' };

/**
 * "Ordis": a speech-bubble creature that reacts to what just happened.
 * Moods: idle · happy (correct) · sad (missed) · thinking · wave (hello) · waiting (for another player) ·
 * celebrate (day done) · win (won the duel/week) · streak (new streak record). Motion respects reduced-motion (styles.css).
 */
export function Mascot({ mood = 'idle', size = 120, className = '', style, animate = true }: { mood?: Mood; size?: number; className?: string; style?: CSSProperties; animate?: boolean }) {
  const drawn = assetFor('mascot', mood); // replacement artwork, when registered in src/illustrations/assets.ts
  if (drawn)
    return <img src={drawn.src} srcSet={drawn.src2x ? `${drawn.src} 1x, ${drawn.src2x} 2x` : undefined} width={size} height={size} alt="" aria-hidden="true"
      className={`${animate ? MOOD_MOTION[mood] ?? '' : ''} object-contain ${className}`} style={style} decoding="async" />;
  const joy = mood === 'happy' || mood === 'wave' || mood === 'celebrate' || mood === 'win';
  const mouth: Record<Mood, string> = {
    idle: 'M52 70 q9 6 18 0',
    happy: 'M45 66 q16 18 32 0 z',
    wave: 'M47 67 q14 14 28 0 z',
    celebrate: 'M44 64 q17 22 34 0 z',
    win: 'M45 66 q16 18 32 0 z',
    sad: 'M51 76 q10 -8 20 0',
    thinking: 'M55 73 q6 -3 12 1',
    waiting: 'M55 72 h12',
    streak: 'M48 68 q13 10 26 0',
  };
  const armL = { celebrate: 'M26 60 q-12 -10 -12 -26', win: 'M26 60 q-12 -10 -12 -26', happy: 'M25 62 q-12 -6 -14 -18', sad: 'M26 70 q-8 8 -8 18', thinking: 'M26 68 q-10 4 -12 12' }[mood as string] ?? 'M24 66 q-10 2 -14 10';
  const armR = { celebrate: 'M96 60 q12 -10 12 -26', win: 'M96 60 q12 -10 12 -26', happy: 'M97 62 q12 -6 14 -18', wave: 'M97 52 q12 -10 9 -24', sad: 'M96 70 q8 8 8 18', thinking: 'M90 74 q-10 6 -20 0' }[mood as string] ?? 'M98 66 q10 2 14 10';
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} className={`${animate ? MOOD_MOTION[mood] ?? '' : ''} ${className}`} style={{ overflow: 'visible', ...style }} aria-hidden="true">
      {mood === 'celebrate' && (
        <g className="mascot-confetti">
          {[[14, 18, 'var(--accent)', 20], [100, 12, 'var(--second)', -30], [6, 46, 'var(--second)', 50], [112, 40, 'var(--accent)', 10], [60, 2, 'var(--deep)', -15]].map(([x, y, c, r], i) => (
            <rect key={i} x={x as number} y={y as number} width="8" height="4" rx="1" fill={c as string} stroke={ink} strokeWidth="1.5" transform={`rotate(${r} ${x} ${y})`} />
          ))}
        </g>
      )}
      {mood === 'streak' && (
        <path d="M61 2 q10 12 6 20 q6 -2 7 -8 q8 12 -2 22 q-10 6 -20 0 q-8 -8 -2 -18 q2 6 6 6 q-4 -12 5 -22z" fill="#f29a4a" stroke={ink} strokeWidth="2.6" strokeLinejoin="round" />
      )}
      {mood === 'win' && <path d="M40 22 l6 -14 9 10 6 -12 6 12 9 -10 6 14z" fill="#f6d44f" stroke={ink} strokeWidth="2.8" strokeLinejoin="round" />}
      {/* body: bubble with a tail */}
      <path d="M22 56c0-24 17-38 39-38s39 14 39 38-17 36-39 36c-6 0-12-1-17-3l-16 9 4-16c-6-7-10-15-10-26z"{...{ ...stroke, fill: 'var(--accent)' }} />
      {/* brows carry most of the emotion */}
      {mood === 'sad' && <><path d="M42 42 q6 -5 11 -2" {...stroke} strokeWidth={2.6} /><path d="M80 42 q-6 -5 -11 -2" {...stroke} strokeWidth={2.6} /></>}
      {mood === 'thinking' && <><path d="M42 40 q6 -3 12 0" {...stroke} strokeWidth={2.6} /><path d="M68 44 h12" {...stroke} strokeWidth={2.6} /></>}
      {mood === 'streak' && <><path d="M41 42 l12 4" {...stroke} strokeWidth={2.6} /><path d="M81 42 l-12 4" {...stroke} strokeWidth={2.6} /></>}
      {/* eyes */}
      {joy ? (
        <>
          <path d="M43 52 q6 -8 12 0" {...stroke} />
          <path d="M67 52 q6 -8 12 0" {...stroke} />
        </>
      ) : mood === 'waiting' ? (
        <>
          <path d="M43 53 h11" {...stroke} />
          <path d="M68 53 h11" {...stroke} />
        </>
      ) : (
        <>
          <ellipse cx="49" cy={mood === 'thinking' ? 50 : mood === 'sad' ? 54 : 52} rx="3.8" ry={mood === 'sad' ? 4.2 : 5.2} fill={ink} />
          <ellipse cx="73" cy={mood === 'thinking' ? 50 : mood === 'sad' ? 54 : 52} rx="3.8" ry={mood === 'sad' ? 4.2 : 5.2} fill={ink} />
          <circle cx="50.5" cy={mood === 'thinking' ? 48 : 50} r="1.2" fill="#fff" />
          <circle cx="74.5" cy={mood === 'thinking' ? 48 : 50} r="1.2" fill="#fff" />
        </>
      )}
      <path d={mouth[mood]} {...stroke} fill={joy ? ink : 'none'} />
      {joy && <path d="M53 72 q8 5 16 0" stroke="#e8735a" strokeWidth="3" strokeLinecap="round" fill="none" />}
      {mood === 'sad' && <path d="M86 46 q4 7 0 10 q-4 -3 0 -10z" fill="#a9cdef" stroke={ink} strokeWidth="2" />}
      {mood === 'thinking' && <g fill={ink}><circle cx="96" cy="20" r="2.5" /><circle cx="104" cy="14" r="3" /><circle cx="113" cy="7" r="3.5" /></g>}
      {mood === 'waiting' && (
        <g>
          <circle cx="102" cy="22" r="11" fill="#fff" stroke={ink} strokeWidth="2.6" />
          <path d="M102 15 v7 l5 3" {...stroke} strokeWidth={2.4} />
          <text x="10" y="26" fontSize="14" fontWeight="800" fill={ink} fontFamily="inherit">z</text>
          <text x="2" y="12" fontSize="10" fontWeight="800" fill={ink} fontFamily="inherit">z</text>
        </g>
      )}
      {(mood === 'happy' || mood === 'win') && <g {...stroke} strokeWidth={2.4}><path d="M104 22 l4 -6 M110 30 l7 -2 M98 16 l0 -7" /></g>}
      {/* arms */}
      <path d={armL} {...stroke} />
      <path d={armR} {...stroke} />
      {/* blush */}
      <circle cx="40" cy="62" r="4.5" fill="var(--second)" opacity=".7" />
      <circle cx="82" cy="62" r="4.5" fill="var(--second)" opacity=".7" />
    </svg>
  );
}

const AVATAR_FILL: Record<string, string> = {
  lime: '#c6e35a', lavender: '#b6a9f5', sky: '#a9cdef', coral: '#f4a089', butter: '#f6e48f', mint: '#8fdcc6',
};

/** Simple illustrated avatars: a round face with a character prop. */
export function Avatar({ avatar = 'sun', color = 'lime', size = 40, title, className = '' }: { avatar?: string; color?: string; size?: number; title?: string; className?: string }) {
  const fill = AVATAR_FILL[color] ?? AVATAR_FILL.lime;
  const prop: Record<string, ReactElement> = {
    sun: <g>{[0, 60, 120, 180, 240, 300].map((a) => <path key={a} d="M50 6 v8" transform={`rotate(${a} 50 50)`} {...stroke} strokeWidth={4} />)}</g>,
    moon: <path d="M70 14 a14 14 0 1 0 14 18 a11 11 0 1 1 -14 -18z" fill={ink} />,
    cloud: <path d="M28 26 q0 -10 10 -10 q4 -8 14 -4 q10 -4 12 8 q8 0 8 8 z"{...{ ...stroke, fill: '#fff' }} />,
    leaf: <path d="M50 18 q-2 -14 12 -16 q0 14 -12 16z" fill="#2e5b3b" stroke={ink} strokeWidth="3" />,
    fish: <path d="M30 20 q12 -10 24 0 l8 -6 v12 l-8 -6 q-12 10 -24 0z" fill="#fff" stroke={ink} strokeWidth="3" />,
    bird: <path d="M38 18 q12 -14 24 0 l6 -2 -4 6 q-14 8 -26 -4z" fill="#fff" stroke={ink} strokeWidth="3" />,
    cat: <path d="M28 34 l4 -22 12 12 M72 34 l-4 -22 -12 12" {...stroke} strokeWidth={4} />,
    mushroom: <path d="M30 26 q20 -26 40 0 z" fill="#e8543f" stroke={ink} strokeWidth="3" />,
    star: <path d="M50 4 l5 10 11 2 -8 8 2 11 -10 -5 -10 5 2 -11 -8 -8 11 -2z" fill="#f6e48f" stroke={ink} strokeWidth="3" />,
    snail: <path d="M66 18 a10 10 0 1 1 -10 -10 a6 6 0 1 1 -6 6" {...stroke} />,
  };
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} {...(title === "" ? { "aria-hidden": true } : { role: "img", "aria-label": title ?? avatar })} className={`shrink-0 ${className}`}>
      <circle cx="50" cy="56" r="36" fill={fill} stroke={ink} strokeWidth="4" />
      {prop[avatar] ?? prop.sun}
      <circle cx="38" cy="54" r="4" fill={ink} />
      <circle cx="62" cy="54" r="4" fill={ink} />
      <path d="M40 68 q10 8 20 0" {...stroke} strokeWidth={4} />
    </svg>
  );
}

/**
 * Registered artwork for a key (src/illustrations/assets.ts), or the fallback when none exists yet. Use it for empty
 * states, exercise headers and achievements, so finished art can replace the placeholder without a component change.
 *   <Illustration category="empty" name="no-groups" fallback={<Mascot mood="waiting" />} />
 */
export function Illustration<C extends AssetCategory>({ category, name, fallback = null, className = '', width }: {
  category: C; name: AssetNames[C]; fallback?: ReactNode; className?: string; /** CSS width in px; height follows the aspect ratio. */ width?: number;
}) {
  const { lang } = useT();
  const a = assetFor(category, name);
  if (!a) return <>{fallback}</>;
  const decorative = a.decorative || !a.alt;
  return (
    <img src={a.src} srcSet={a.src2x ? `${a.src} 1x, ${a.src2x} 2x` : undefined} width={a.width} height={a.height}
      alt={decorative ? '' : a.alt![lang]} aria-hidden={decorative || undefined} loading="lazy" decoding="async"
      className={`h-auto max-w-full ${className}`} style={width ? { width } : undefined} />
  );
}

/** Per-language line motif for headers. Landscapes and everyday objects, no stereotypes. */
export function LangMotif({ lang, className = '' }: { lang: string; className?: string }) {
  const common = { viewBox: '0 0 220 120', className, 'aria-hidden': true } as const;
  if (lang === 'es')
    return (
      <svg {...common}>
        {/* azulejo tile, orange branch, arched doorway */}
        <path d="M14 30 h44 v44 h-44z" {...{ ...stroke, fill: 'var(--second)' }} />
        <path d="M36 36 l14 16 -14 16 -14 -16z" {...stroke} fill="#fffaf0" strokeWidth={2.6} />
        <circle cx="36" cy="52" r="4" fill="var(--accent)" stroke={ink} strokeWidth="2.4" />
        <path d="M150 110 v-46 q0 -30 28 -30 q28 0 28 30 v46" {...stroke} />
        <path d="M160 110 v-42 q0 -20 18 -20 q18 0 18 20 v42z" fill="var(--paper-deep)" stroke={ink} strokeWidth="2.6" />
        <path d="M70 40 q30 -18 66 -10" {...stroke} />
        <path d="M96 30 q-8 -14 4 -18 q6 10 -4 18z M118 28 q4 -14 16 -10 q-4 10 -16 10z" {...stroke} fill="var(--paper-deep)" strokeWidth={2.4} />
        {[[92, 52], [116, 50]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="10" fill="var(--accent)" stroke={ink} strokeWidth="3.2" />)}
        <path d="M92 42 v-6 M116 40 v-8" {...stroke} strokeWidth={2.4} />
        <path d="M6 112 h208" {...stroke} />
      </svg>
    );
  if (lang === 'it')
    return (
      <svg {...common}>
        {/* lemons on a branch, sea, small boat */}
        <path d="M10 26 q50 -20 110 -6" {...stroke} />
        <path d="M44 18 q-10 -12 2 -16 q8 8 -2 16z M84 14 q6 -12 18 -8 q-4 10 -18 8z" {...stroke} fill="var(--second)" strokeWidth={2.4} />
        {[[40, 40], [70, 34], [100, 38]].map(([x, y]) => <ellipse key={x} cx={x} cy={y} rx="12" ry="9" fill="var(--accent)" stroke={ink} strokeWidth="3.2" />)}
        <path d="M6 84 q18 -10 36 0 q18 -10 36 0 q18 -10 36 0 q18 -10 36 0 q18 -10 36 0 q18 -10 36 0" {...stroke} stroke="var(--second)" strokeWidth={4} />
        <path d="M6 84 q18 -10 36 0 q18 -10 36 0 q18 -10 36 0 q18 -10 36 0 q18 -10 36 0 q18 -10 36 0" {...stroke} strokeDasharray="3 18" />
        <path d="M130 72 q30 10 60 0 l-8 12 h-44z" {...stroke} fill="#fff" />
        <path d="M160 72 v-34 l20 26 h-20" {...stroke} />
        <path d="M6 108 h208" {...stroke} />
      </svg>
    );
  if (lang === 'fr')
    return (
      <svg {...common}>
        {/* café table + cup + striped awning */}
        <path d="M10 24 h200 l-10 18 h-180z"{...{ ...stroke, fill: 'var(--second)' }} />
        {[30, 70, 110, 150, 190].map((x) => <path key={x} d={`M${x - 10} 24 l-6 18 h20 l-6 -18z`} fill="var(--accent)" stroke="none" />)}
        <path d="M10 24 h200 l-10 18 h-180z" {...stroke} />
        <path d="M60 110 v-36 M30 74 h60" {...stroke} />
        <path d="M44 62 h26 v6 q0 6 -6 6 h-14 q-6 0 -6 -6z M70 64 q8 0 6 6 h-6" {...stroke} fill="#fff" />
        <path d="M52 56 q-3 -5 0 -9 M60 56 q-3 -5 0 -9" {...stroke} strokeWidth={2.4} />
        <path d="M130 110 v-40 h50 v40 M140 70 v-14 h30 v14 M150 86 h10" {...stroke} />
      </svg>
    );
  if (lang === 'ja')
    return (
      <svg {...common}>
        {/* mountain, wave, sun */}
        <circle cx="168" cy="34" r="16" fill="var(--accent)" stroke={ink} strokeWidth="3.2" />
        <path d="M20 100 l60 -70 60 70z"{...{ ...stroke, fill: '#fff' }} />
        <path d="M62 52 l18 -22 18 22 q-9 -6 -18 2 q-9 -8 -18 -2z" fill="var(--second)" stroke={ink} strokeWidth="3" />
        <path d="M6 108 q18 -18 36 0 q18 -18 36 0 q18 -18 36 0 q18 -18 36 0 q18 -18 36 0 q18 -18 36 0" {...stroke} />
      </svg>
    );
  if (lang === 'zh')
    return (
      <svg {...common}>
        {/* layered hills, tea bowl, bamboo */}
        <path d="M0 96 q40 -50 80 -10 q30 -40 70 -6 q30 -30 70 6"{...{ ...stroke, fill: 'var(--paper-deep)' }} />
        <path d="M0 110 q50 -34 110 -6 q60 -30 110 6" {...stroke} />
        <path d="M150 74 h44 q-2 26 -22 26 q-20 0 -22 -26z" fill="var(--accent)" stroke={ink} strokeWidth="3.2" />
        <path d="M30 104 v-80 M30 44 h0 M30 70 h0 M30 40 q14 -6 20 -18 M30 64 q-14 -4 -20 -16" {...stroke} stroke="var(--second)" strokeWidth={4} />
        <path d="M30 104 v-80" stroke={ink} strokeWidth="3.2" strokeDasharray="2 22" />
      </svg>
    );
  return (
    <svg {...common}>
      {/* sv: forest, lake, sun */}
      <circle cx="170" cy="32" r="16" fill="#f6e48f" stroke={ink} strokeWidth="3.2" />
      {[[30, 100, 30], [60, 100, 44], [92, 100, 34]].map(([x, y, h]) => (
        <path key={x} d={`M${x} ${y} l14 -${h} 14 ${h}z M${x + 14} ${y} v10`}{...{ ...stroke, fill: 'var(--accent)' }} />
      ))}
      <path d="M128 104 q40 -14 84 0"{...{ ...stroke, fill: 'var(--second)' }} />
      <path d="M6 110 h208" {...stroke} />
    </svg>
  );
}

/**
 * Curated word art (src/illustrations/registry.ts). Words without a curated entry get no picture at all — the ticket
 * stays typographic. The figure caption says what the picture teaches; alt text describes what is drawn.
 */
export function WordArt({ vocabId, compact = false, className = '' }: { vocabId: string; compact?: boolean; className?: string }) {
  const { lang } = useT();
  const art = illustrationFor(vocabId);
  if (!art) return null;
  return (
    <figure className={`overflow-hidden rounded-2xl bg-[#fbf6ea] ring-1 ring-line ${className}`}>
      <img src={art.src} alt={art.alt[lang]} width={art.width} height={art.height} loading="lazy" decoding="async"
        className={`mx-auto block h-auto w-full ${compact ? 'max-w-[220px]' : 'max-w-[320px]'}`} />
      {!compact && <figcaption className="border-t border-line px-3 py-2 text-sm text-ink-soft">{art.teaches[lang]}</figcaption>}
    </figure>
  );
}
