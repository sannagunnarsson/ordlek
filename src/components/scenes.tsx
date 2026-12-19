// Illustrated header bands, one per target language. Art direction (docs/ILLUSTRATION_BRIEF.md): a risograph print —
// ink linework with a hand-drawn wobble, two flat spot inks per language printed slightly off-register, paper grain.
// Places are everyday streets and shores, not landmarks or costumes: a Beijing hutong, a Kyoto backstreet,
// Paris zinc rooftops, a Stockholm archipelago jetty, an Andalusian patio, an Italian coastal village.
// Replacement artwork (public/illustrations/landscapes/<lang>.webp) takes over via src/illustrations/assets.ts with
// no component change; these SVG scenes stay as the fallback.
//
// Word-level illustrations live in src/illustrations/ (curated registry). Nothing here is assigned to words.
import { useId, type ReactNode } from 'react';
import { assetFor } from '../illustrations/assets';

const INK = 'var(--color-ink)';

/** Repeating arc path: roof tiles, scallops, ripples. */
const arcs = (x0: number, x1: number, y: number, w: number, h: number) => {
  let d = '';
  for (let x = x0; x < x1; x += w) d += `M${x} ${y} q${w / 2} ${-h} ${w} 0 `;
  return d;
};
/** Vertical slats between x0 and x1. */
const slats = (x0: number, x1: number, y0: number, y1: number, step: number) => {
  let d = '';
  for (let x = x0; x <= x1; x += step) d += `M${x} ${y0} V${y1} `;
  return d;
};
/** Short horizontal strokes, staggered — water, brick courses, hatching. */
const dashes = (rows: [number, number, number][], len: number, gap: number) =>
  rows.map(([x0, x1, y], r) => {
    let d = '';
    for (let x = x0 + (r % 2) * (gap / 2); x + len <= x1; x += len + gap) d += `M${x} ${y} h${len} `;
    return d;
  }).join('');

interface Inks { a: string; b: string; c?: string; d?: string; sky: string }
const INKS: Record<string, Inks> = {
  zh: { a: '#cf4a2c', b: '#6d7f8c', c: '#ee9a3a', sky: '#f8ead8' },
  ja: { a: '#2f4f86', b: '#e2a23f', sky: '#f3ecdb' },
  fr: { a: '#4f6d8f', b: '#8e2f45', sky: '#ebe7f6' },
  sv: { a: '#3c6e62', b: '#b8402e', sky: '#eaf0dd' },
  es: { a: '#c4532f', b: '#315e93', c: '#e9aa35', d: '#6f8a4a', sky: '#f8ebd9' },
  it: { a: '#36758a', b: '#718355', c: '#e6b94a', d: '#c9b99a', sky: '#f2efdc' },
};

/** Shared print filters: wobbly ink, grainy spot-colour coverage, paper speckle. */
function PrintDefs({ id }: { id: string }) {
  return (
    <defs>
      <filter id={`${id}-ink`} x="-2%" y="-2%" width="104%" height="104%">
        <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="4" result="n" />
        <feDisplacementMap in="SourceGraphic" in2="n" scale="2.4" xChannelSelector="R" yChannelSelector="G" />
      </filter>
      <filter id={`${id}-riso`} x="-2%" y="-2%" width="104%" height="104%">
        <feTurbulence type="fractalNoise" baseFrequency="1.6" numOctaves="1" seed="9" result="g" />
        <feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -3.2 2.75" result="mask" />
        <feComposite in="SourceGraphic" in2="mask" operator="in" result="speckled" />
        <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="2" result="w" />
        <feDisplacementMap in="speckled" in2="w" scale="2" xChannelSelector="R" yChannelSelector="G" />
      </filter>
      <filter id={`${id}-paper`} x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="2" seed="11" />
        <feColorMatrix type="matrix" values="0 0 0 0 0.35  0 0 0 0 0.3  0 0 0 0 0.25  0 0 0 -1.6 0.58" />
      </filter>
    </defs>
  );
}

/** Spot-colour layer: grainy, overprinted (multiply) and nudged off-register. */
function Spot({ id, dx = 1.4, dy = -0.9, children }: { id: string; dx?: number; dy?: number; children: ReactNode }) {
  return <g filter={`url(#${id}-riso)`} transform={`translate(${dx} ${dy})`} style={{ mixBlendMode: 'multiply' }}>{children}</g>;
}
/** Key-ink layer: hand-wobbled linework. Pass widths per element for line variation. */
function Ink({ id, children }: { id: string; children: ReactNode }) {
  return <g filter={`url(#${id}-ink)`} fill="none" stroke={INK} strokeLinecap="round" strokeLinejoin="round">{children}</g>;
}

// ---------------------------------------------------------------------------------------------------------
/** Mandarin: a Beijing hutong — grey brick wall with tile coping, a small courtyard gate with red leaves and stone
 *  drums, a bicycle against the wall, a persimmon tree leaning over, a cat on the wall. */
function Hutong({ id }: { id: string }) {
  const k = INKS.zh;
  return (
    <>
      <Spot id={id}>
        {/* neighbour roofs behind, wall, gate */}
        <path d="M-80 66 q60 -8 230 -4 v14 h-230z" fill={k.b} opacity=".4" />
        <path d="M-80 76 h560 v58 h-560z" fill={k.b} opacity=".38" />
        <path d="M176 58 h96 v76 h-96z" fill={k.b} opacity=".85" />
        <path d="M418 86 h40 v12 h-40z" fill="#2f4f86" />
        <path d="M197 84 h54 v50 h-54z" fill={k.a} />
        <path d="M150 70 q-2 -12 8 -14 l-1 -6 4 3 4 -3 -1 6 q10 2 8 14z" fill={k.b} />
        {/* bicycle basket, persimmons */}
        <path d="M118 104 h16 l-2 9 h-12z" fill={k.a} opacity=".85" />
        {[[278, 34], [292, 22], [306, 38], [318, 20], [266, 48], [326, 44], [290, 52], [312, 56]].map(([x, y]) => (
          <circle key={`${x}${y}`} cx={x} cy={y} r="4.6" fill={k.c} />
        ))}
        <path d="M-80 134 h560 v16 h-560z" fill={k.b} opacity=".28" />
      </Spot>
      <Ink id={id}>
        {/* far roof ridge + tiles */}
        <path d="M-80 65 q60 -8 230 -4" strokeWidth="1.4" />
        <path d={arcs(-78, 148, 64, 6, 4.5)} strokeWidth=".9" />
        {/* wall coping with cylinder tiles */}
        <path d="M-80 76 h256 M272 76 h208" strokeWidth="2.6" />
        <path d={arcs(-80, 176, 76, 7, 6)} strokeWidth="1.2" />
        <path d={arcs(272, 480, 76, 7, 6)} strokeWidth="1.2" />
        {/* blue enamel lane sign (unlettered) and a lattice window */}
        <path d="M418 86 h40 v12 h-40z M422 92 h32" strokeWidth="1.2" />
        <path d="M-56 90 h30 v22 h-30z M-41 90 v22 M-56 101 h30 M-48 90 v22 M-34 90 v22" strokeWidth="1.1" />
        {/* brick courses in patches */}
        <path d={dashes([[8, 90, 88], [8, 96, 96], [14, 84, 104], [296, 388, 92], [300, 392, 100], [306, 380, 108], [10, 60, 124]], 9, 3)} strokeWidth=".8" opacity=".75" />
        {/* gate roof with upturned eaves */}
        <path d="M166 60 q6 -2 12 -8 h92 q6 6 12 8" strokeWidth="2.8" />
        <path d={arcs(178, 270, 52, 6.5, 5)} strokeWidth="1.1" />
        <path d="M176 60 v74 M272 60 v74" strokeWidth="2.2" />
        {/* lintel, door pins, leaves */}
        <path d="M190 78 h68" strokeWidth="2.2" />
        <circle cx="212" cy="72" r="2.6" strokeWidth="1.4" />
        <circle cx="236" cy="72" r="2.6" strokeWidth="1.4" />
        <path d="M197 84 v50 M251 84 v50 M224 84 v50" strokeWidth="1.8" />
        <circle cx="220" cy="106" r="3" strokeWidth="1.2" />
        <circle cx="228" cy="106" r="3" strokeWidth="1.2" />
        {/* couplet strips (unlettered) */}
        <path d="M185 84 v34 h7 v-34z M256 84 v34 h7 v-34z" strokeWidth="1" />
        {/* stone drums */}
        <path d="M186 134 v-6 h12 v6 M254 134 v-6 h12 v6" strokeWidth="1.4" />
        <circle cx="192" cy="122" r="6" strokeWidth="1.6" />
        <circle cx="260" cy="122" r="6" strokeWidth="1.6" />
        {/* bicycle leaning on the wall */}
        <circle cx="92" cy="122" r="12" strokeWidth="1.8" />
        <circle cx="134" cy="122" r="12" strokeWidth="1.8" />
        <path d="M92 122 l14 -16 h20 l8 16 M106 106 l8 16 h20 M104 100 h8 M126 106 l-2 -8 h6" strokeWidth="1.5" />
        <path d="M118 104 h16 l-2 9 h-12z" strokeWidth="1.2" />
        {/* cat on the wall */}
        <path d="M150 70 q-2 -12 8 -14 l-1 -6 4 3 4 -3 -1 6 q10 2 8 14 M170 72 q4 8 0 16 q-2 4 2 6" strokeWidth="1.4" />
        {/* persimmon tree leaning over the wall */}
        <path d="M292 76 q-2 -24 -8 -36 M288 52 q-18 -6 -26 -2 M286 44 q8 -12 26 -20 M290 60 q20 -6 38 -16 M284 40 q-6 -12 2 -22 M300 32 q10 -2 20 -12" strokeWidth="2" />
        {/* overhead wires with a sparrow, and a bare tree beyond the wall */}
        <path d="M-80 22 q200 30 320 16 q80 -8 240 6 M-80 30 q210 28 330 20 q70 -4 230 8" strokeWidth=".8" />
        <path d="M206 38 q2 -6 7 -5 q3 -3 5 1 l3 2 -4 0 q-3 4 -9 3z" strokeWidth="1" />
        <path d="M60 76 q2 -20 -4 -36 M58 52 q-10 -8 -14 -18 M57 46 q10 -10 12 -22 M60 62 q12 -6 20 -16" strokeWidth="1.4" opacity=".8" />
        {[[278, 34], [292, 22], [306, 38], [318, 20], [266, 48], [326, 44], [290, 52], [312, 56]].map(([x, y]) => (
          <path key={`${x}${y}`} d={`M${x - 2} ${y - 4.6} h4`} strokeWidth="1.2" />
        ))}
        {/* lane */}
        <path d="M-80 134 h560" strokeWidth="2.2" />
        <path d="M20 142 h14 M70 146 h22 M150 141 h10 M300 144 h26 M360 140 h12" strokeWidth="1" opacity=".7" />
      </Ink>
    </>
  );
}

/** Japanese: a Kyoto backstreet — machiya with wooden lattice, an indigo noren, a paper lantern, a curved bamboo
 *  fence and the Higashiyama hills behind. */
function KyotoStreet({ id }: { id: string }) {
  const k = INKS.ja;
  return (
    <>
      <Spot id={id}>
        <path d="M-80 80 q60 -30 120 -18 q50 -34 110 -20 q40 -26 100 -6 q60 -20 120 0 q60 -10 110 2 v30 h-560z" fill={k.a} opacity=".22" />
        <path d="M58 126 q-6 -50 30 -76 q36 -20 54 6 q8 30 0 70z" fill={k.a} opacity=".2" />
        <path d="M150 52 h330 v82 h-330z" fill={k.b} opacity=".35" />
        <path d="M170 96 h40 v22 l-4 -2 v-6 h-4 v8 l-4 -2 v-6 h-6 v8 l-4 -2 v-6 h-4 v8 l-4 -2z" fill={k.a} />
        <ellipse cx="148" cy="104" rx="7" ry="10" fill={k.b} />
        <path d="M144 44 h340 l-4 8 h-332z M146 88 h338 l-4 7 h-332z" fill={k.a} opacity=".75" />
        <path d="M-80 134 h560 v16 h-560z" fill={k.a} opacity=".18" />
      </Spot>
      <Ink id={id}>
        {/* hills, pagoda far away */}
        <path d="M-80 80 q60 -30 120 -18 q50 -34 110 -20 q40 -26 100 -6" strokeWidth="1" opacity=".6" />
        {/* weeping willow by the canal */}
        <path d="M104 134 q4 -30 -2 -56 q6 -14 20 -22 M102 80 q-14 -10 -28 -8" strokeWidth="2" />
        <path d={Array.from({ length: 14 }, (_, i) => { const x = 62 + i * 5.6; const y = 52 + Math.abs(i - 7) * 2.4; return `M${x} ${y} q${i % 2 ? 3 : -2} 24 ${i % 3 - 1} ${40 + (i % 4) * 6} `; }).join('')} strokeWidth=".9" />
        {/* canal edge with stone and a little bridge rail */}
        <path d="M-80 126 h150 M-80 130 h150" strokeWidth="1.2" />
        <path d="M-10 126 v-12 h50 v12 M0 114 v12 M15 114 v12 M30 114 v12" strokeWidth="1.4" />
        {/* roof and eave */}
        <path d="M144 44 h340 M148 52 h336" strokeWidth="2.4" />
        <path d={arcs(148, 484, 52, 6, 5)} strokeWidth="1" />
        <path d="M146 88 h338 M150 95 h334" strokeWidth="2.2" />
        <path d={arcs(150, 484, 95, 6, 4.5)} strokeWidth=".9" />
        {/* upper floor: clay walls with slatted mushiko windows */}
        <path d="M150 52 v82 M272 52 v82 M400 52 v82" strokeWidth="2" />
        <path d="M412 60 h56 v20 h-56z M412 100 h56 v34 M412 100 v34" strokeWidth="1.6" />
        <path d={slats(417, 464, 60, 80, 5.5)} strokeWidth="1" />
        <path d={slats(416, 466, 100, 134, 3.4)} strokeWidth=".9" />
        <path d="M176 60 h72 v20 h-72z M292 60 h86 v20 h-86z" strokeWidth="1.6" />
        <path d={slats(181, 244, 60, 80, 5.5)} strokeWidth="1" />
        <path d={slats(297, 374, 60, 80, 5.5)} strokeWidth="1" />
        {/* noren over the doorway */}
        <path d="M168 96 h44" strokeWidth="2" />
        <path d="M170 96 v22 l-4 -2 M180 96 v22 M190 96 v22 M200 96 v22 M210 96 v22" strokeWidth="1.1" />
        <circle cx="190" cy="106" r="4.4" stroke="#fffaf0" strokeWidth="1.8" />
        {/* lattice (koshi) */}
        <path d="M218 100 h48 v34 M218 100 v34" strokeWidth="1.6" />
        <path d={slats(222, 262, 100, 134, 3.4)} strokeWidth=".9" />
        <path d="M280 100 h112 v34 M280 100 v34" strokeWidth="1.6" />
        <path d={slats(284, 390, 100, 134, 3.4)} strokeWidth=".9" />
        {/* inuyarai: curved bamboo fence */}
        <path d="M276 134 q-10 -2 -10 -16 M392 134 q10 -2 10 -16" strokeWidth="1.6" />
        <path d={Array.from({ length: 12 }, (_, i) => `M${282 + i * 9.5} 134 q-8 -1 -8 -14 `).join('')} strokeWidth="1.1" />
        {/* paper lantern */}
        <path d="M148 90 v4" strokeWidth="1.2" />
        <ellipse cx="148" cy="104" rx="7" ry="10" strokeWidth="1.6" />
        <path d="M141.5 100 h13 M141.5 104 h13 M141.5 108 h13 M144 94 h8 M144 114 h8" strokeWidth=".8" />
        {/* stone lane */}
        <path d="M-80 134 h560" strokeWidth="2.2" />
        <path d="M14 142 q10 -3 24 0 M60 146 q14 -3 30 0 M120 140 q8 -2 18 0 M220 145 q12 -3 26 0 M320 141 q10 -2 22 0" strokeWidth="1" opacity=".75" />
        {/* potted plant by the door */}
        <path d="M156 134 v-8 h10 v8 M161 126 q-6 -8 -2 -14 M161 126 q4 -10 10 -12 M161 126 q0 -8 -6 -18" strokeWidth="1.2" />
      </Ink>
    </>
  );
}

/** French: Paris zinc rooftops — mansard roofs with dormers, a stack of chimney pots, pigeons, a wrought-iron
 *  balcony line, and a café awning on the street below. */
function ParisRoofs({ id }: { id: string }) {
  const k = INKS.fr;
  return (
    <>
      <Spot id={id}>
        <path d="M-80 70 l14 -16 h196 l20 16z" fill={k.a} opacity=".7" />
        <path d="M150 62 l22 -26 h96 l12 14 v12z M280 56 l14 -24 h186 v24z" fill={k.a} />
        <path d="M296 32 v-14 h30 v14z" fill={k.b} opacity=".55" />
        {[300, 307, 314, 321].map((x) => <path key={x} d={`M${x} 18 v-7 h5 v7z`} fill={k.b} />)}
        <path d="M170 106 h310 v12 h-310z" fill={k.b} />
        <path d="M-80 134 h560 v16 h-560z" fill={k.a} opacity=".22" />
      </Spot>
      <Ink id={id}>
        {/* left building */}
        <path d="M-80 70 l14 -16 h196 l20 16 M-80 70 h230 v64" strokeWidth="2" />
        <path d="M-40 54 v-8 q8 -8 16 0 v8 M-30 84 h14 v22 h-14z M-34 106 h22" strokeWidth="1.4" />
        <path d="M44 54 v-8 q8 -8 16 0 v8 M90 54 v-8 q8 -8 16 0 v8" strokeWidth="1.4" />
        <path d="M18 84 h14 v22 h-14z M62 84 h14 v22 h-14z M106 84 h14 v22 h-14z" strokeWidth="1.3" />
        <path d="M14 106 h22 M58 106 h22 M102 106 h22" strokeWidth="1.8" />
        {/* main mansard roofs with zinc seams */}
        <path d="M150 62 l22 -26 h96 l12 14 M280 56 l14 -24 h186" strokeWidth="2.4" />
        <path d={slats(176, 264, 38, 60, 6)} strokeWidth=".7" opacity=".7" />
        <path d={slats(298, 478, 34, 54, 6)} strokeWidth=".7" opacity=".7" />
        <path d="M412 54 v-12 l8 -7 8 7 v12 M446 54 v-12 l8 -7 8 7 v12" strokeWidth="1.4" />
        {/* dormers: one round oeil-de-boeuf, two pitched */}
        <circle cx="220" cy="48" r="7" strokeWidth="1.6" />
        <path d="M216 48 h8 M220 44 v8" strokeWidth=".9" />
        <path d="M184 60 v-12 l8 -7 8 7 v12 M244 60 v-12 l8 -7 8 7 v12 M330 54 v-12 l8 -7 8 7 v12 M366 54 v-12 l8 -7 8 7 v12" strokeWidth="1.4" />
        {/* chimney stack and pots */}
        <path d="M296 32 v-14 h30 v14 M294 18 h34" strokeWidth="1.8" />
        {[300, 307, 314, 321].map((x) => <path key={x} d={`M${x} 18 v-7 h5 v7`} strokeWidth="1.1" />)}
        {/* pigeons on the ridge */}
        <path d="M232 36 q1 -7 7 -7 q4 -3 7 1 l3 1 -3 1 q2 4 -2 4z M240 36 v2 M244 36 v2" strokeWidth="1.1" />
        {/* facade and balcony railing with curls */}
        <path d="M150 62 v72 M480 56 v78" strokeWidth="2" />
        <path d="M150 74 h330 M150 86 h330" strokeWidth="1.6" />
        <path d={Array.from({ length: 41 }, (_, i) => `M${153 + i * 8} 86 q4 -6 0 -10 q-3 2 0 4 `).join('')} strokeWidth=".8" />
        {/* café awning, scalloped, and a table */}
        <path d="M170 106 h310 M170 118 h310" strokeWidth="1.8" />
        <path d={arcs(170, 480, 118, 10, -5)} strokeWidth="1.2" />
        <text x="285" y="115" textAnchor="middle" fontSize="9" fontWeight="800" letterSpacing="3" fill="#fbf6ec" stroke="none" fontFamily="inherit">CAFÉ</text>
        <path d="M214 128 h22 M225 128 v6 M200 134 v-14 q4 -4 8 0 v14 M244 134 v-14 q4 -4 8 0 v14" strokeWidth="1.3" />
        <path d="M218 125 h6 v3 h-6z" strokeWidth="1" />
        {/* street lamp */}
        <path d="M150 134 v-38 M144 96 h12 l-2 -8 h-8z" strokeWidth="1.6" />
        <path d="M-80 134 h560" strokeWidth="2.2" />
        <path d="M30 142 h20 M100 145 h14 M300 142 h24" strokeWidth="1" opacity=".7" />
      </Ink>
    </>
  );
}

/** Swedish: a Stockholm archipelago jetty — smooth granite, a falu-red boathouse, a moored rowing boat, a
 *  windblown pine and low islands on the horizon. */
function Archipelago({ id }: { id: string }) {
  const k = INKS.sv;
  return (
    <>
      <Spot id={id}>
        <path d="M-80 80 h560 v70 h-560z" fill={k.a} opacity=".26" />
        <path d="M-60 80 q14 -8 34 -4 q10 -2 18 4z M14 80 q20 -12 46 -6 q20 -8 44 2 q14 0 24 4z M380 80 q30 -10 60 -2 q20 -2 40 2z" fill={k.a} opacity=".7" />
        <g transform="translate(-60 0)">
          <path d="M262 132 q4 -36 48 -52 q50 -14 90 -6 q60 8 140 26 v32z" fill="#8f8a7a" opacity=".35" />
          <path d="M296 112 v-28 h48 v28z M290 86 l30 -18 30 18z" fill={k.b} />
          <path d="M168 124 q30 6 62 0 l-6 8 h-50z" fill={k.b} opacity=".8" />
          <path d="M392 24 q-14 10 -6 18 q-16 2 -10 12 q-14 6 -2 12 q12 -4 20 -2 q14 4 20 -6 q-4 -10 -14 -8 q8 -12 -4 -20 q-2 -8 -4 -6z M420 44 q-10 6 -4 12 q10 4 22 -2 q-2 -10 -18 -10z" fill={k.a} />
        </g>
        <path d="M-80 120 q40 -10 80 -2 q30 -12 70 2 q20 4 26 30 h-176z" fill="#8f8a7a" opacity=".35" />
      </Spot>
      <Ink id={id}>
        <path d="M-80 80 h560" strokeWidth="1.2" />
        <path d="M-60 80 q14 -8 34 -4 q10 -2 18 4 M14 80 q20 -12 46 -6 q20 -8 44 2 q14 0 24 4 M380 80 q30 -10 60 -2 q20 -2 40 2" strokeWidth="1.2" />
        <path d="M40 72 v-4 M44 70 v-6 M86 74 v-5 M90 73 v-7 M420 74 v-6 M424 72 v-5" strokeWidth="1" />
        <path d="M124 36 q4 -4 8 0 q4 -4 8 0 M154 26 q3 -3 6 0 q3 -3 6 0" strokeWidth="1.2" />
        <g transform="translate(-60 0)">
          {/* granite and a windblown pine */}
          <path d="M262 132 q4 -36 48 -52 q50 -14 90 -6 q60 8 140 26" strokeWidth="2.4" />
          <path d="M300 92 q14 -6 26 -4 M350 82 q10 -2 18 0 M276 116 q6 -8 14 -12 M420 90 q16 2 26 8" strokeWidth="1" />
          <path d="M398 76 q-4 -20 -2 -34 q2 -14 -2 -28 M396 42 q-10 -2 -18 2 M397 30 q8 -2 16 -10 M398 58 q14 -6 26 -8" strokeWidth="2" />
          <path d="M392 24 q-14 10 -6 18 q-16 2 -10 12 q-14 6 -2 12 q12 -4 20 -2 q14 4 20 -6 q-4 -10 -14 -8 q8 -12 -4 -20 M420 44 q-10 6 -4 12 q10 4 22 -2" strokeWidth="1.3" />
          {/* boathouse with white trim */}
          <path d="M296 112 v-28 h48 v28 M290 86 l30 -18 30 18" strokeWidth="2" />
          <path d="M290 89 l30 -18 30 18" stroke="#fffaf0" strokeWidth="1" />
          <path d="M312 112 v-18 h16 v18 M312 94 l16 18 M328 94 l-16 18" strokeWidth="1.2" />
          <path d={slats(300, 340, 86, 110, 4)} strokeWidth=".5" opacity=".5" />
          {/* jetty, posts, moored rowing boat */}
          <path d="M150 112 h146 M150 116 h146" strokeWidth="2" />
          <path d="M156 116 v14 M190 116 v14 M226 116 v14 M262 116 v14" strokeWidth="1.8" />
          <path d="M168 124 q30 6 62 0 l-6 8 h-50z" strokeWidth="1.8" />
          <path d="M178 126 v4 M199 127 v4 M218 126 v4 M228 124 q8 -6 8 -8" strokeWidth="1" />
          <path d="M300 122 q6 2 12 0 M320 126 q6 2 12 0" strokeWidth="1" opacity=".6" />
        </g>
        {/* water */}
        <path d={dashes([[-70, 140, 92], [-60, 150, 104], [40, 200, 138], [200, 470, 142], [90, 240, 146], [-70, 60, 142], [300, 470, 120], [330, 470, 132]], 12, 9)} strokeWidth="1" opacity=".75" />
        {/* foreground rock */}
        <path d="M-80 120 q40 -10 80 -2 q30 -12 70 2 q20 4 26 30" strokeWidth="2.4" />
        <path d="M16 132 q14 -6 28 -4 M50 140 q10 -2 18 2 M-40 128 q10 -4 20 -2" strokeWidth="1" />
      </Ink>
    </>
  );
}

/** Spanish: an Andalusian patio — a whitewashed wall with terracotta roof tiles and a cobalt azulejo dado, a
 *  horseshoe-arched doorway with a small fountain inside, an orange tree in a planter, and a terracotta wall with an
 *  iron window grille and blue flowerpots (as in the patios of Córdoba). */
function Patio({ id }: { id: string }) {
  const k = INKS.es;
  const oranges = [[54, 58], [70, 46], [92, 52], [108, 64], [62, 76], [86, 72], [100, 40], [116, 50]];
  const pots = [290, 404, 440];
  return (
    <>
      <Spot id={id}>
        <path d="M-80 40 h282 v8 h-282z" fill={k.a} opacity=".55" />
        <path d="M262 40 h218 v94 h-218z" fill={k.a} opacity=".5" />
        <path d="M200 134 v-52 q0 -28 30 -28 q30 0 30 28 v52z" fill={k.b} opacity=".55" />
        <path d="M-80 110 h280 v14 h-280z" fill={k.b} opacity=".8" />
        <path d="M44 86 q-22 -4 -20 -26 q2 -22 26 -26 q16 -16 40 -6 q26 0 28 24 q8 22 -14 32 q-20 10 -40 6 q-12 6 -20 -4z" fill={k.d} opacity=".85" />
        {oranges.map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="4.4" fill={k.c} />)}
        <path d="M64 134 v-16 h40 v16z" fill={k.a} />
        {pots.map((x) => <path key={x} d={`M${x} 54 h16 l-2 11 h-12z`} fill={k.b} />)}
        {pots.map((x) => <circle key={x} cx={x + 8} cy="49" r="4.5" fill={k.a} />)}
        <path d="M-80 134 h560 v16 h-560z" fill={k.c} opacity=".35" />
      </Spot>
      <Ink id={id}>
        {/* roof tiles along the whitewashed wall */}
        <path d="M-80 40 h282" strokeWidth="2.6" />
        <path d={arcs(-80, 202, 40, 7, 6)} strokeWidth="1.2" />
        <path d="M-80 48 h282" strokeWidth="1" opacity=".7" />
        {/* azulejo dado: a tile grid with a small diamond in each tile */}
        <path d="M-80 110 h280 M-80 124 h280" strokeWidth="1.6" />
        <path d={slats(-80, 200, 110, 124, 14)} strokeWidth=".8" />
        <path d={Array.from({ length: 20 }, (_, i) => `M${-73 + i * 14} 113 l4 4 -4 4 -4 -4z `).join('')} stroke="#fffaf0" strokeWidth="1" />
        {/* horseshoe arch with a fountain in the shade */}
        <path d="M194 134 v-50 q-4 -38 36 -38 q40 0 36 38 v50" strokeWidth="2.4" />
        <path d="M200 134 v-52 q0 -28 30 -28 q30 0 30 28 v52" strokeWidth="1.2" />
        <path d="M212 134 v-9 h36 v9 M230 125 v-11 M223 114 h14" strokeWidth="1.4" />
        <path d="M230 112 q-7 -8 -12 2 M230 112 q7 -8 12 2" stroke="#fffaf0" strokeWidth="1.2" />
        {/* terracotta wall: cornice, iron window grille with a curled top, hanging blue pots with geraniums */}
        <path d="M258 40 h222 M262 44 h218 M262 40 v94" strokeWidth="2.2" />
        <path d="M300 70 h56 v42 h-56z" strokeWidth="1.8" />
        <path d={slats(307, 350, 70, 112, 7)} strokeWidth="1" />
        <path d="M300 70 q28 -16 56 0 M318 64 q10 -8 20 0" strokeWidth="1.3" />
        <path d="M296 112 h64" strokeWidth="2" />
        {pots.map((x) => <path key={x} d={`M${x} 54 h16 l-2 11 h-12z M${x + 8} 54 v-10`} strokeWidth="1.3" />)}
        {pots.map((x) => <path key={x} d={`M${x + 2} 54 q-4 4 -6 10 M${x + 14} 54 q4 4 6 10`} strokeWidth="1" />)}
        {/* orange tree in its planter */}
        <path d="M84 118 q-2 -16 2 -30 M84 98 q-12 -6 -16 -14 M85 94 q10 -6 14 -14" strokeWidth="2" />
        <path d="M44 86 q-22 -4 -20 -26 q2 -22 26 -26 q16 -16 40 -6 q26 0 28 24 q8 22 -14 32 q-20 10 -40 6 q-12 6 -20 -4z" strokeWidth="1.5" />
        {oranges.map(([x, y]) => <path key={`${x}${y}`} d={`M${x - 1.5} ${y - 4.4} q2 -2 4 -1`} strokeWidth="1" />)}
        <path d="M60 118 h48 M64 118 v16 M104 118 v16" strokeWidth="2" />
        {/* swallows and cobbles */}
        <path d="M150 22 q5 -5 10 0 q5 -5 10 0 M178 12 q3 -3 6 0 q3 -3 6 0" strokeWidth="1.2" />
        <path d="M-80 134 h560" strokeWidth="2.2" />
        <path d="M-20 142 q6 -3 12 0 M30 145 q8 -3 16 0 M130 141 q6 -3 12 0 M200 145 q8 -3 16 0 M290 142 q6 -3 12 0 M370 145 q8 -3 16 0" strokeWidth="1" opacity=".75" />
      </Ink>
    </>
  );
}

/** Italian: a coastal village — pastel houses with sea-blue shutters climbing a hill beside a bell tower, a lemon
 *  tree in a pot on the quay, a wooden fishing boat on the water and an olive-grey headland across the bay. */
function Coast({ id }: { id: string }) {
  const k = INKS.it;
  const houses: [number, number, number, string, number][] = [
    [188, 40, 38, k.c!, 0.7], [228, 34, 58, k.d!, 0.9], [262, 44, 46, k.a, 0.25], [330, 46, 64, k.c!, 0.45], [376, 50, 42, k.d!, 0.9], [426, 54, 56, k.c!, 0.7],
  ];
  const lemons = [[154, 82], [166, 74], [176, 86], [146, 92], [170, 96]];
  return (
    <>
      <Spot id={id}>
        <path d="M-80 92 h560 v58 h-560z" fill={k.a} opacity=".32" />
        <path d="M-80 92 q40 -24 92 -16 q30 -8 56 16z" fill={k.b} opacity=".5" />
        <path d="M150 134 q40 -64 124 -80 q80 -12 206 -4 v84z" fill={k.d} opacity=".35" />
        {houses.map(([x, w, h, c, o]) => <path key={x} d={`M${x} 134 v-${h} h${w} v${h}z`} fill={c} opacity={o} />)}
        <path d="M308 134 v-84 h20 v84z" fill={k.d} />
        <path d="M306 50 l12 -14 12 14z" fill={k.a} opacity=".7" />
        {houses.map(([x, w, h]) => <path key={x} d={`M${x + w / 2 - 9} ${134 - h + 10} h6 v9 h-6z M${x + w / 2 + 3} ${134 - h + 10} h6 v9 h-6z`} fill={k.a} />)}
        <path d="M40 122 q34 9 68 0 l-7 9 h-54z" fill="#fffaf0" />
        <path d="M44 124 q30 7 60 0" stroke={k.a} strokeWidth="2.4" fill="none" />
        <path d="M148 98 q-12 -6 -8 -18 q4 -14 18 -14 q14 -6 24 6 q8 12 -2 22 q-14 8 -32 4z" fill={k.b} opacity=".85" />
        {lemons.map(([x, y]) => <ellipse key={`${x}${y}`} cx={x} cy={y} rx="4.6" ry="3.4" fill={k.c} />)}
        <path d="M150 134 v-14 h26 v14z" fill="#c4532f" opacity=".75" />
      </Spot>
      <Ink id={id}>
        {/* horizon, headland and its olive trees */}
        <path d="M-80 92 h230" strokeWidth="1.2" />
        <path d="M-80 92 q40 -24 92 -16 q30 -8 56 16" strokeWidth="1.3" />
        <path d="M-40 80 q4 -8 10 -6 q4 -6 10 0 q6 2 2 8 M10 78 q4 -6 9 -4 q5 -5 9 1" strokeWidth="1" />
        {/* water and the fishing boat */}
        <path d={dashes([[-70, 140, 102], [-60, 150, 112], [-76, 30, 140], [110, 150, 140], [-70, 140, 146]], 12, 9)} strokeWidth="1" opacity=".75" />
        <path d="M40 122 q34 9 68 0 l-7 9 h-54z" strokeWidth="1.8" />
        <path d="M74 126 v-22 M74 106 l14 12 h-14" strokeWidth="1.3" />
        {/* village on the hill: houses, shutters, a bell tower */}
        <path d="M150 134 q40 -64 124 -80 q80 -12 206 -4" strokeWidth="1.2" opacity=".7" />
        {houses.map(([x, w, h]) => <path key={x} d={`M${x} 134 v-${h} h${w} v${h} M${x - 2} ${134 - h} h${w + 4}`} strokeWidth="1.8" />)}
        {houses.map(([x, w, h]) => <path key={x} d={`M${x + w / 2 - 9} ${134 - h + 10} h6 v9 h-6z M${x + w / 2 + 3} ${134 - h + 10} h6 v9 h-6z`} strokeWidth="1" />)}
        {houses.filter(([, , h]) => h > 45).map(([x, w]) => <path key={x} d={`M${x + w / 2 - 6} 134 v-14 q6 -6 12 0 v14`} strokeWidth="1.2" />)}
        <path d="M308 134 v-84 h20 v84 M306 50 l12 -14 12 14 M313 64 v8 q5 -6 10 0 v-8 q-5 -6 -10 0" strokeWidth="1.8" />
        {/* a balcony with laundry between two houses */}
        <path d="M228 96 h34 M231 96 v6 M240 96 v6 M249 96 v6 M258 96 v6 M228 102 h34" strokeWidth="1" />
        <path d="M376 104 q24 8 50 0 M384 106 v6 h6 v-5 M400 108 v7 h7 v-7" strokeWidth="1" />
        {/* lemon tree in a pot on the quay */}
        <path d="M163 120 v-22 M163 106 q-8 -2 -12 -8 M163 102 q8 -2 12 -8" strokeWidth="1.8" />
        <path d="M148 98 q-12 -6 -8 -18 q4 -14 18 -14 q14 -6 24 6 q8 12 -2 22 q-14 8 -32 4z" strokeWidth="1.4" />
        <path d="M150 134 v-14 h26 v14 M148 120 h30" strokeWidth="1.6" />
        {/* gulls and the quay */}
        <path d="M120 30 q5 -5 10 0 q5 -5 10 0 M150 18 q3 -3 6 0 q3 -3 6 0" strokeWidth="1.2" />
        <path d="M140 134 h340" strokeWidth="2.2" />
        <path d="M200 142 h18 M280 145 h12 M360 141 h20 M430 146 h14" strokeWidth="1" opacity=".7" />
      </Ink>
    </>
  );
}

const SCENES: Record<string, (p: { id: string }) => ReactNode> = { sv: Archipelago, fr: ParisRoofs, ja: KyotoStreet, zh: Hutong, es: Patio, it: Coast };

/** Wide illustrated band for page headers. Decorative: hidden from assistive tech. */
export function LangScene({ lang, className = '', children }: { lang: string; className?: string; children?: ReactNode }) {
  const id = `sc${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const key = SCENES[lang] ? lang : 'sv';
  const Scene = SCENES[key];
  const art = assetFor('landscapes', lang);
  return (
    <div data-lang={lang} className={`relative overflow-hidden rounded-[32px] ring-2 ring-ink ${className}`} style={{ background: INKS[key].sky }}>
      {art ? (
        // Finished artwork (public/illustrations/landscapes/). Bottom-anchored like the SVG, cropped at the sides.
        <img src={art.src} srcSet={art.src2x ? `${art.src} 1x, ${art.src2x} 2x` : undefined} width={art.width} height={art.height}
          alt="" aria-hidden="true" decoding="async" className="absolute inset-0 h-full w-full object-cover object-bottom" />
      ) : <svg viewBox="-80 0 560 150" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 h-full w-full" aria-hidden="true" data-scene={key}>
        <PrintDefs id={id} />
        <Scene id={id} />
        <rect x="-80" width="560" height="150" filter={`url(#${id}-paper)`} style={{ mixBlendMode: 'multiply' }} />
      </svg>}
      {children && <div className="relative">{children}</div>}
    </div>
  );
}
