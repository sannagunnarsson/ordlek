// Illustrations: Microsoft Fluent Emoji "Flat" style (MIT). Only clearly concrete NOUNS get an illustration, matched on the
// PRIMARY English gloss: exact emoji-name match (restricted to object-like groups) or a curated synonym below.
import { RAW, ROOT, readJson, writeJson } from './lib.mjs';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const REPO = 'microsoft/fluentui-emoji';
const OUT_DIR = join(ROOT, 'public', 'illustrations');
const CACHE = join(RAW, 'fluent');
const ALLOWED = new Set(['Food & Drink', 'Animals & Nature', 'Travel & Places', 'Objects']);
// exact-name matches that are risky as concrete words
const NO_EXACT = new Set(['new', 'free', 'top', 'end', 'back', 'soon', 'on', 'cool', 'link', 'bomb', 'ring', 'drum', 'cloud', 'ticket', 'battery', 'chains', 'hole', 'wind face', 'fire', 'pill', 'crown', 'mouse', 'rat', 'ox', 'bat', 'whale', 'wood', 'seat', 'construction', 'cooking', 'label', 'placard', 'wedding']);
// entries whose primary gloss is a homograph of a different sense than the emoji shows
const BLOCK = new Set(['fr:rive:noun', 'fr:grève:noun', 'fr:salut:noun', 'fr:garde:noun', 'fr:pote:noun', 'fr:moto:noun', 'fr:lunette:noun', 'fr:plan:noun', 'fr:rock:noun', 'fr:américain:noun', 'fr:star:noun', 'sv:skal:noun', 'sv:härskare:noun', 'sv:nu:noun', 'zh:字:noun', 'zh:车上:noun', 'ja:土俵:noun']);
// gloss -> emoji name (lowercase). Verified at runtime; unknown targets are reported and ignored.
const SYN = {
  dog: 'dog', cat: 'cat', horse: 'horse', cow: 'cow', pig: 'pig', sheep: 'ewe', goat: 'goat', chicken: 'chicken', rooster: 'rooster', duck: 'duck', bird: 'bird', fish: 'fish', rabbit: 'rabbit', mouse: 'mouse', rat: 'rat', bear: 'bear', lion: 'lion', tiger: 'tiger', wolf: 'wolf', fox: 'fox', monkey: 'monkey', elephant: 'elephant', frog: 'frog', snake: 'snake', turtle: 'turtle', spider: 'spider', butterfly: 'butterfly', bee: 'honeybee', ant: 'ant', whale: 'whale', dolphin: 'dolphin', shark: 'shark', octopus: 'octopus', crab: 'crab', owl: 'owl', penguin: 'penguin', deer: 'deer', camel: 'camel', giraffe: 'giraffe', squirrel: 'chipmunk', hedgehog: 'hedgehog', swan: 'swan', eagle: 'eagle', parrot: 'parrot', insect: 'bug', bug: 'bug', worm: 'worm', snail: 'snail',
  tree: 'deciduous tree', flower: 'blossom', rose: 'rose', plant: 'herb', leaf: 'leaf fluttering in wind', grass: 'sheaf of rice', mushroom: 'mushroom', sun: 'sun', moon: 'crescent moon', star: 'star', cloud: 'cloud', rain: 'cloud with rain', snow: 'snowflake', snowflake: 'snowflake', lightning: 'high voltage', thunder: 'cloud with lightning', rainbow: 'rainbow', wind: 'wind face', fire: 'fire', water: 'droplet', wave: 'water wave', mountain: 'mountain', volcano: 'volcano', island: 'desert island', desert: 'desert', earth: 'globe showing europe-africa', world: 'globe showing europe-africa', beach: 'beach with umbrella',
  apple: 'red apple', banana: 'banana', orange: 'tangerine', lemon: 'lemon', pear: 'pear', peach: 'peach', cherry: 'cherries', strawberry: 'strawberry', grape: 'grapes', grapes: 'grapes', watermelon: 'watermelon', melon: 'melon', pineapple: 'pineapple', coconut: 'coconut', avocado: 'avocado', tomato: 'tomato', potato: 'potato', carrot: 'carrot', onion: 'onion', garlic: 'garlic', corn: 'ear of corn', pepper: 'hot pepper', cucumber: 'cucumber', lettuce: 'leafy green', salad: 'green salad', broccoli: 'broccoli', nut: 'peanuts', peanut: 'peanuts', bread: 'bread', toast: 'bread', cheese: 'cheese wedge', egg: 'egg', meat: 'cut of meat', steak: 'cut of meat', bacon: 'bacon', sausage: 'hot dog', hamburger: 'hamburger', burger: 'hamburger', pizza: 'pizza', sandwich: 'sandwich', soup: 'pot of food', rice: 'cooked rice', noodle: 'steaming bowl', noodles: 'steaming bowl', sushi: 'sushi', spaghetti: 'spaghetti', pasta: 'spaghetti', taco: 'taco', cake: 'shortcake', cookie: 'cookie', biscuit: 'cookie', chocolate: 'chocolate bar', candy: 'candy', sweet: 'candy', 'ice cream': 'ice cream', honey: 'honey pot', milk: 'glass of milk', coffee: 'hot beverage', tea: 'teacup without handle', beer: 'beer mug', wine: 'wine glass', juice: 'beverage box', bottle: 'baby bottle', cup: 'cup with straw', glass: 'wine glass', salt: 'salt', food: 'fork and knife with plate', meal: 'fork and knife with plate', lunch: 'bento box', dinner: 'fork and knife with plate',
  house: 'house', home: 'house', building: 'office building', hotel: 'hotel', hospital: 'hospital', school: 'school', church: 'church', castle: 'castle', bank: 'bank', shop: 'convenience store', factory: 'factory', station: 'station', bridge: 'bridge at night', city: 'cityscape', tent: 'tent', door: 'door', window: 'window', room: 'bed', bed: 'bed', chair: 'chair', table: 'placard', sofa: 'couch and lamp', toilet: 'toilet', bath: 'bathtub', bathtub: 'bathtub', shower: 'shower', lamp: 'light bulb', key: 'key', lock: 'locked', mirror: 'mirror', broom: 'broom', bucket: 'bucket', 
  car: 'automobile', automobile: 'automobile', taxi: 'taxi', bus: 'bus', truck: 'delivery truck', train: 'train', airplane: 'airplane', aircraft: 'airplane', helicopter: 'helicopter', ship: 'ship', boat: 'sailboat', bicycle: 'bicycle', bike: 'bicycle', motorcycle: 'motorcycle', tram: 'tram', subway: 'metro', rocket: 'rocket', road: 'motorway', street: 'motorway', 'traffic light': 'vertical traffic light', fuel: 'fuel pump', anchor: 'anchor', map: 'world map', passport: 'passport control', luggage: 'luggage', suitcase: 'luggage',
  book: 'closed book', notebook: 'notebook', newspaper: 'newspaper', magazine: 'newspaper', letter: 'envelope', envelope: 'envelope', mail: 'envelope', pen: 'pen', pencil: 'pencil', scissors: 'scissors', paper: 'page facing up', page: 'page facing up', ruler: 'straight ruler', calendar: 'calendar', clock: 'mantelpiece clock', watch: 'watch', 'alarm clock': 'alarm clock', phone: 'mobile phone', telephone: 'telephone', 'mobile phone': 'mobile phone', computer: 'laptop', laptop: 'laptop', television: 'television', tv: 'television', radio: 'radio', camera: 'camera', photograph: 'framed picture', picture: 'framed picture', painting: 'framed picture', microphone: 'microphone', headphones: 'headphone', guitar: 'guitar', piano: 'musical keyboard', violin: 'violin', drum: 'drum', trumpet: 'trumpet', music: 'musical note', battery: 'battery', 'light bulb': 'light bulb', candle: 'candle', flashlight: 'flashlight', umbrella: 'umbrella', glasses: 'glasses', sunglasses: 'sunglasses', hat: 'top hat', cap: 'billed cap', shirt: 't-shirt', 't-shirt': 't-shirt', dress: 'dress', trousers: 'jeans', pants: 'jeans', jeans: 'jeans', coat: 'coat', jacket: 'coat', scarf: 'scarf', gloves: 'gloves', sock: 'socks', socks: 'socks', shoe: 'running shoe', shoes: 'running shoe', boot: 'hiking boot', bag: 'handbag', handbag: 'handbag', backpack: 'backpack', ring: 'ring', crown: 'crown', money: 'money bag', coin: 'coin', gift: 'wrapped gift', present: 'wrapped gift', balloon: 'balloon', flag: 'chequered flag', bell: 'bell', hammer: 'hammer', axe: 'axe', saw: 'carpentry saw', wrench: 'wrench', knife: 'kitchen knife', fork: 'fork and knife', spoon: 'spoon', plate: 'fork and knife with plate', bowl: 'bowl with spoon', medicine: 'pill', pill: 'pill', syringe: 'syringe', thermometer: 'thermometer', soap: 'soap', toothbrush: 'toothbrush', ball: 'soccer ball', football: 'soccer ball', basketball: 'basketball', tennis: 'tennis', trophy: 'trophy', medal: 'sports medal', dice: 'game die', gun: 'water pistol', sword: 'crossed swords', shield: 'shield', bomb: 'bomb', telescope: 'telescope', microscope: 'microscope', magnet: 'magnet', globe: 'globe showing europe-africa',
  eye: 'eye', mouth: 'mouth', tongue: 'tongue', tooth: 'tooth', teeth: 'tooth', brain: 'brain', bone: 'bone', skull: 'skull', heart: 'red heart',
};
const SYN_SKIP = new Set(['heart', 'table', 'room', 'rain', 'lock', 'pen']); // skip ambiguous/misleading curated links
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function pmap(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
const rawUrl = (path) => `https://raw.githubusercontent.com/${REPO}/main/${path.split('/').map(encodeURIComponent).join('/')}`;

async function loadIndex() {
  mkdirSync(CACHE, { recursive: true });
  const f = join(CACHE, 'index.json');
  if (existsSync(f)) return readJson(f);
  const tree = JSON.parse(execFileSync('curl', ['-sSL', '-f', `https://api.github.com/repos/${REPO}/git/trees/main?recursive=1`], { maxBuffer: 1 << 28 }).toString()).tree;
  const flat = tree.filter((x) => x.path.startsWith('assets/') && x.path.endsWith('_flat.svg') && x.path.split('/').length === 4);
  const idx = await pmap(flat, 24, async (x) => {
    const dir = x.path.split('/').slice(0, 2).join('/');
    const res = await fetch(rawUrl(dir + '/metadata.json'));
    if (!res.ok) return null;
    const m = await res.json();
    return { name: x.path.split('/')[1].toLowerCase(), group: m.group, glyph: m.glyph, path: x.path };
  });
  const r = idx.filter(Boolean);
  writeJson(f, r);
  return r;
}

export async function buildIllustrations(all) {
  const idx = await loadIndex();
  const byName = new Map(idx.map((x) => [x.name, x]));
  const used = new Map();
  const missing = new Set();
  let n = 0, total = 0;
  const norm = (g) => g.toLowerCase().replace(/^(a|an|the) /, '').trim();
  for (const lang of Object.keys(all)) for (const e of all[lang]) {
    total++;
    if (e.pos !== 'noun' || BLOCK.has(e.id)) continue;
    const g = norm(e.translations.en[0] || '');
    let hit = null;
    if (SYN[g] && !SYN_SKIP.has(g)) { hit = byName.get(SYN[g]); if (!hit) missing.add(`${g}->${SYN[g]}`); }
    else if (!NO_EXACT.has(g)) { const x = byName.get(g); if (x && ALLOWED.has(x.group)) hit = x; }
    if (!hit) continue;
    e.illustration = slug(hit.name);
    used.set(hit.name, hit); n++;
  }
  mkdirSync(OUT_DIR, { recursive: true });
  await pmap([...used.values()], 16, async (x) => {
    const dest = join(OUT_DIR, slug(x.name) + '.svg');
    if (existsSync(dest)) return;
    const res = await fetch(rawUrl(x.path));
    if (!res.ok) throw new Error('svg fetch failed ' + x.path);
    writeFileSync(dest, await res.text());
  });
  writeFileSync(join(OUT_DIR, 'LICENSE.txt'), 'Illustrations: Microsoft Fluent Emoji (Flat style), https://github.com/microsoft/fluentui-emoji\nCopyright (c) Microsoft Corporation. Licensed under the MIT License.\nhttps://github.com/microsoft/fluentui-emoji/blob/main/LICENSE\n');
  if (missing.size) console.log('illustration synonyms with unknown target (ignored):', [...missing].join(', '));
  console.log(`illustrations: ${n}/${total} entries, ${used.size} distinct files`);
}
