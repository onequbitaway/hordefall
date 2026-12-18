import { Application, Container, Graphics, Particle, ParticleContainer, Sprite, Texture } from 'pixi.js';
import { B, buildSpriteAtlas, buildTerrainTexture, buildToolIcon, TOOL_RALLY, TOOL_SNIPER, TOOL_SOLDIER, TOOL_TITAN } from './art';
import { Sound } from './audio';
import { BF, S, Sim } from './sim';
import './style.css';

const T = 16; // world pixels per tile
const STEP_MS = 50; // 20 Hz simulation
const DEMOLISH = -1;

type ToolCat = 'colony' | 'defense' | 'military' | 'tools';
interface Tool { id: number; cat: ToolCat; name: string; desc: string; costLabel?: string; reqHq?: number }
function bldTiles(kind: number): number {
  return kind === B.HQ || kind === B.FARM || kind === B.POWER || kind === B.MARKET || kind === B.BARRACKS ? 2 : 1;
}
const TOOLS: Tool[] = [
  { id: B.TENT, cat: 'colony', name: 'Tent', desc: '1\u00d71 \u00b7 +4 Pop (-2 Food), spawns townsfolk. Builds in 3.5s.' },
  { id: B.FARM, cat: 'colony', name: 'Farm', desc: '2\u00d72 \u00b7 +6 Food (-1 Pop), spawns farmers. Builds in 4.5s.' },
  { id: B.SAWMILL, cat: 'colony', name: 'Sawmill', desc: '1\u00d71 \u00b7 Wood from trees (-2 Pop, -1 Pwr), spawns lumberjacks.' },
  { id: B.POWER, cat: 'colony', name: 'Power', desc: '2\u00d72 \u00b7 +10 Pwr (-1 Pop), spawns repair engineers.' },
  { id: B.QUARRY, cat: 'colony', name: 'Quarry', desc: '1\u00d71 \u00b7 Mines Stone/Iron from rocks (-2 Pop, -1 Pwr). Requires HQ Lv2.', reqHq: 2 },
  { id: B.MARKET, cat: 'colony', name: 'Trade', desc: '2\u00d72 \u00b7 Trade Depot: convert Wood \u2194 Stone + income. Requires HQ Lv2.', reqHq: 2 },
  { id: B.WALL, cat: 'defense', name: 'Wall', desc: '1\u00d71 \u00b7 Timber palisade. Drag to paint; upgrade to Stone & Iron.' },
  { id: B.GATE, cat: 'defense', name: 'Gate', desc: '1\u00d71 \u00b7 Blocks zombies, lets Rangers & Snipers pass through!' },
  { id: B.TOWER, cat: 'defense', name: 'Tower', desc: '1\u00d71 \u00b7 Auto-turret, range 5.5. Garrison up to 2 soldiers!' },
  { id: B.MINE, cat: 'defense', name: 'Mine', desc: '1\u00d71 \u00b7 Hidden proximity trap: 115 splash damage, single use.' },
  { id: B.FLAME, cat: 'defense', name: 'Flamer', desc: '1\u00d71 \u00b7 Short-range fire cone for chokes. Requires HQ Lv2.', reqHq: 2 },
  { id: B.MORTAR, cat: 'defense', name: 'Mortar', desc: '1\u00d71 \u00b7 Heavy splash cannon, range 8.5. Requires HQ Lv2.', reqHq: 2 },
  { id: B.TESLA, cat: 'defense', name: 'Tesla', desc: '1\u00d71 \u00b7 Chain lightning jumps 3\u21927 zombies! Requires HQ Lv3.', reqHq: 3 },
  { id: B.BARRACKS, cat: 'military', name: 'Barracks', desc: '2\u00d72 \u00b7 Required to train soldiers! +4 Squad cap & -12% cost per level.' },
  { id: TOOL_SOLDIER, cat: 'military', name: '+Ranger', desc: 'Queue Ranger at Barracks (3.5s, -1 Pop, -1 Food).', costLabel: '15 wood' },
  { id: TOOL_SNIPER, cat: 'military', name: '+Sniper', desc: 'Queue Sniper at Barracks (5.5s, -1 Pop, -1 Food). Requires HQ Lv2.', costLabel: '30 wood', reqHq: 2 },
  { id: TOOL_TITAN, cat: 'military', name: '+Titan', desc: 'Queue Heavy Titan at Barracks (8s, splash plasma). Requires HQ Lv3.', costLabel: '45w 25s', reqHq: 3 },
  { id: TOOL_RALLY, cat: 'tools', name: 'Squad', desc: 'Move ALL units, or tap any unit directly to move or garrison a Watchtower.', costLabel: 'move' },
  { id: DEMOLISH, cat: 'tools', name: 'Demolish', desc: 'Remove a building for a partial wood refund.', costLabel: 'refund' },
];
const BNAMES: Record<number, [string, string, string]> = {
  [B.HQ]: ['Command Center', 'Citadel', 'Iron Fortress'],
  [B.TENT]: ['Tent', 'Cottage', 'Stone Manor'],
  [B.FARM]: ['Farm', 'Granary', 'Greenhouse'],
  [B.SAWMILL]: ['Sawmill', 'Steam Mill', 'Heavy Foundry'],
  [B.POWER]: ['Steam Plant', 'Turbine Plant', 'Tesla Reactor'],
  [B.WALL]: ['Timber Wall', 'Stone Bastion', 'Iron Wall'],
  [B.GATE]: ['Timber Gate', 'Iron Gate', 'Fortress Gate'],
  [B.TOWER]: ['Watchtower', 'Twin Gatling', 'Heavy Autocannon'],
  [B.TESLA]: ['Spark Coil', 'Arc Tower', 'Storm Spire'],
  [B.FLAME]: ['Flamethrower', 'Inferno Bunker', 'Dragon Furnace'],
  [B.MINE]: ['Landmine', 'Landmine', 'Landmine'],
  [B.QUARRY]: ['Quarry', 'Ore Mill', 'Steam Foundry'],
  [B.MARKET]: ['Trade Depot', 'Merchant Guild', 'Grand Exchange'],
  [B.BARRACKS]: ['Barracks', 'Garrison Hall', 'War Academy'],
  [B.MORTAR]: ['Mortar', 'Siege Cannon', 'Heavy Howitzer'],
};
interface LevelDef { id: number; name: string; biome: string; days: number; note: string; }
const LEVELS: LevelDef[] = [
  { id: 0, name: 'Timber Valley', biome: 'Woodland', days: 10, note: 'Balanced valley · 5 waves' },
  { id: 1, name: 'Twin Rivers', biome: 'Wetlands', days: 14, note: 'River bridges · Spitters & Bloaters' },
  { id: 2, name: 'Iron Gorge', biome: 'Canyon', days: 16, note: 'Tight chokes · Boss finale' },
  { id: 3, name: 'Frozen Pass', biome: 'Tundra', days: 18, note: 'Fast runners · Sparse timber' },
  { id: 4, name: 'The Deadlands', biome: 'Scorched', days: 20, note: '3,000-zombie finale · Behemoths' },
];
const TECHS = [
  { id: 0, name: 'Ballistics', desc: '+15% Tower, Mortar & Tesla damage per tier' },
  { id: 1, name: 'Masonry', desc: '+20% Wall & Gate max HP per tier' },
  { id: 2, name: 'Ranger Drills', desc: '+20% Ranger & Sniper damage & fire rate' },
  { id: 3, name: 'Logistics', desc: '+20% Colony wood income per tier' },
];
const PROGRESS_KEY = 'hordefall_stars_v1';
const SAVE_KEY = 'hordefall_save_v1';
const BEST_KEY = 'hordefall_endless_best_v1';
const TIPS_KEY = 'hordefall_tips_seen_v1';
const ACH_KEY = 'hordefall_ach_v1';
const PERKS_KEY = 'hordefall_perks_v1';
const PERKS = [
  { bit: 1, name: 'Fortified Start', desc: '+35% starting Wood & Stone' },
  { bit: 2, name: 'Heroic Surge', desc: '-25% Hero Shockwave & Rally Cry cooldowns' },
  { bit: 4, name: 'Reinforced Masonry', desc: '+20% base Wall & Gate max HP' },
  { bit: 8, name: 'Veteran Academy', desc: 'All soldiers start with +3 XP toward Veteran' },
];
const MUTATORS = [
  { bit: 1, name: 'Fast Hordes', desc: '+30% zombie movement speed' },
  { bit: 2, name: 'Double Loot', desc: '2x rewards from POIs & Supply Airdrops' },
  { bit: 4, name: 'Giant Waves', desc: '+45% zombies per wave' },
  { bit: 8, name: 'Rich Quarries', desc: '2x Stone production from Quarries' },
];
function loadPerks(): number {
  return Number(localStorage.getItem(PERKS_KEY) || 0) | 0;
}
function savePerks(mask: number) {
  try { localStorage.setItem(PERKS_KEY, String(mask)); } catch { /* ignore */ }
}
function perkBudget(): number {
  const stars = loadStars().reduce((a, b) => a + b, 0);
  const achs = Object.values(loadAchs()).filter(Boolean).length;
  return Math.max(1, Math.min(4, 1 + Math.floor((stars + achs) / 2)));
}
const ACHS = [
  { id: 'blood', name: 'First Blood' },
  { id: 'explorer', name: 'Explorer' },
  { id: 'vet', name: 'Veteran' },
  { id: 'titan', name: 'Titan Forge' },
  { id: 'unbreached', name: 'Unbreached' },
  { id: 'brutal', name: 'Brutal Hero' },
];
function loadAchs(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(ACH_KEY) || '{}') || {}; } catch { return {}; }
}
function unlockAch(id: string) {
  const a = loadAchs();
  if (a[id]) return;
  a[id] = true;
  try { localStorage.setItem(ACH_KEY, JSON.stringify(a)); } catch { /* ignore */ }
  const def = ACHS.find((x) => x.id === id);
  if (def) toast(`Achievement unlocked: ${def.name}!`, true);
}
function dailySeed(): number {
  const d = new Date();
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}
const ENDLESS = 5;
interface SaveData {
  level: number; seed: number; time: number; wood: number; stone?: number; nextWave: number; kills: number; breaches: number;
  tech: number[]; blds: number[]; bldBuilds?: number[]; units: number[]; stumps?: number[]; poiMask?: number; trainQ?: number[]; savedAt: number;
}
function loadSave(): SaveData | null {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    return s && typeof s.seed === 'number' && Array.isArray(s.blds) ? (s as SaveData) : null;
  } catch { return null; }
}
function clearSave() {
  try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
}
function loadBest(): number {
  return Number(localStorage.getItem(BEST_KEY) || 0) || 0;
}
function loadStars(): number[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PROGRESS_KEY) || '[]');
    if (Array.isArray(raw) && raw.length === 5) return raw.map((x) => Number(x) || 0);
  } catch { /* ignore */ }
  return [0, 0, 0, 0, 0];
}
function saveStar(level: number, earned: number) {
  const s = loadStars();
  if (earned > s[level]) {
    s[level] = earned;
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(s)); } catch { /* ignore */ }
  }
}
const ERRORS: Record<number, string> = {
  1: 'Not enough wood',
  2: 'Can\u2019t build there',
  3: 'Too far from your colony',
  4: 'Not enough workers \u2014 build tents',
  5: 'Not enough food \u2014 build farms',
  6: 'Not enough power \u2014 build power plants',
  8: 'Under attack \u2014 wait 5s after combat',
  9: 'Not enough stone \u2014 build a Quarry near rocks',
  11: 'Need a Trade Depot first',
  12: 'Upgrade Command Center to Lv2 first',
  13: 'Upgrade Command Center to Lv3 first',
  14: 'Build a Barracks first to train soldiers',
  15: 'Still under construction',
  16: 'Training queue full (max 6)',
};
const DIRS = ['north', 'east', 'south', 'west'];
const ZTINT = [0x8fae68, 0xd9be62, 0xc95e52, 0x6fe86b, 0xb86be8, 0xff3b3b];
const ZSCALE = [0.34, 0.30, 0.52, 0.36, 0.56, 0.86];
const ZANIM = [9, 15, 6, 10, 6, 4.5];

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;

function dirText(mask: number) {
  const d = DIRS.filter((_, i) => mask & (1 << i));
  return d.length === 4 ? 'all sides' : d.join(' & ');
}

function toast(msg: string, warn = false) {
  const box = $('toast');
  const el = document.createElement('div');
  el.className = 'toast' + (warn ? ' warn' : '');
  el.textContent = msg;
  box.appendChild(el);
  while (box.children.length > 3) box.firstChild!.remove();
  setTimeout(() => el.remove(), 2700);
}

async function main() {
  const sim = await Sim.load(`${import.meta.env.BASE_URL}sim.wasm`);
  const sfx = new Sound();
  const app = new Application();
  await app.init({
    resizeTo: window,
    background: '#0d100a',
    antialias: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    autoDensity: true,
  });
  $('game').appendChild(app.canvas);

  const W = sim.w;
  const H = sim.h;
  const atlas = buildSpriteAtlas();

  const world = new Container();
  app.stage.addChild(world);

  const terrainLayer = new Container();
  const decalG = new Graphics();
  const overlayG = new Graphics();
  const buildLayer = new Container();
  const turretLayer = new Container();
  const zLayer = new ParticleContainer({
    dynamicProperties: { position: true, rotation: true, color: true, vertex: true, uvs: true },
    texture: atlas.zombie,
  });
  const civG = new Graphics();
  const poiG = new Graphics();
  const weatherG = new Graphics();
  const soldierLayer = new Container();
  const rallySprite = new Sprite(atlas.rally);
  rallySprite.anchor.set(0.5, 0.72);
  rallySprite.width = T * 1.4;
  rallySprite.height = T * 1.4;
  const smokeG = new Graphics();
  const lightLayer = new Container();
  const dayTint = new Graphics();
  dayTint.rect(0, 0, W * T, H * T).fill(0x0c1424);
  dayTint.alpha = 0;

  // Smooth bilinearly-filtered fog-of-war texture (64x96 -> W*T x H*T)
  const fogCanvas = document.createElement('canvas');
  fogCanvas.width = W;
  fogCanvas.height = H;
  const fogCtx = fogCanvas.getContext('2d')!;
  const fogImg = fogCtx.createImageData(W, H);
  const fogTex = Texture.from(fogCanvas);
  const fogSprite = new Sprite(fogTex);
  fogSprite.width = W * T;
  fogSprite.height = H * T;

  const barsG = new Graphics();
  const fxG = new Graphics();
  const ghostLayer = new Container();
  const ghostG = new Graphics();
  const ghostSprite = new Sprite();
  ghostSprite.alpha = 0.72;
  ghostLayer.addChild(ghostSprite, ghostG);

  world.addChild(
    terrainLayer,
    decalG,
    overlayG,
    buildLayer,
    turretLayer,
    poiG,
    civG,
    zLayer,
    soldierLayer,
    rallySprite,
    smokeG,
    dayTint,
    lightLayer,
    weatherG,
    fogSprite,
    barsG,
    fxG,
    ghostLayer,
  );

  // ---------- state ----------
  let running = false;
  let speed = 1;
  let acc = 0;
  let tool: number | null = null;
  let inspectTile: [number, number] | null = null;
  let selectedSoldier: number | null = null; // null = none, -1 = all squad, -2 = custom box group, <= -10 = all of kind (-10 - kind), >= 0 = specific soldier index
  let selectedGroup = new Set<number>();
  let boxSelectMode = false;
  let panVx = 0;
  let panVy = 0;
  const selBoxEl = $('sel-box');
  let lastUnitTapTime = 0;
  let lastUnitTapKind = -1;
  let autoPauseOnBreach = localStorage.getItem('hordefall_autopause') === '1';
  let builtVersion = -1;
  let lastTerrainVer = -1;
  let overlayVersion = -1;
  let overlayTool: number | null = null;
  let lastWaveIndex = 0;
  let lastBreaches = 0;
  let warnedWave = -1;
  let endShown = false;
  let stressMode = false;
  let currentLevel = 0;
  let difficulty = 1; // 0=Easy, 1=Normal, 2=Brutal
  let stance = 0; // 0=Chase, 1=Hold, 2=Patrol
  let activeMutators = 0;
  let skirmishBiome = 0;
  let ambientTimer = 14;
  interface DmgNum { el: HTMLDivElement; wx: number; wy: number; t: number }
  const dmgNums: DmgNum[] = [];
  function spawnDmgNum(wx: number, wy: number, val: number, big: boolean) {
    if (dmgNums.length >= 16) return;
    const el = document.createElement('div');
    el.className = 'dmg-num';
    el.textContent = `-${Math.round(val)}`;
    el.style.color = big ? '#ffd86b' : '#f8fafc';
    el.style.fontSize = big ? '13px' : '11px';
    document.body.appendChild(el);
    dmgNums.push({ el, wx: wx + (Math.random() - 0.5) * 0.4, wy: wy - 0.4, t: 0 });
  }
  function updateDmgNums(dt: number) {
    for (let i = dmgNums.length - 1; i >= 0; i--) {
      const d = dmgNums[i];
      d.t += dt;
      d.wy -= dt * 1.1;
      if (d.t >= 0.75) {
        d.el.remove();
        dmgNums.splice(i, 1);
      } else {
        d.el.style.left = `${camX + d.wx * T * zoom}px`;
        d.el.style.top = `${camY + d.wy * T * zoom}px`;
        d.el.style.opacity = String(1 - d.t / 0.75);
      }
    }
  }
  const weatherDrops = Array.from({ length: 75 }, () => ({ x: Math.random() * W * T, y: Math.random() * H * T, s: 0.7 + Math.random() * 0.8 }));
  let hoverTile: [number, number] | null = null;
  let shake = 0;
  let animTime = 0;

  const zPool: Particle[] = [];
  const zKindCache: number[] = [];
  const soldierSprites: Sprite[] = [];
  const soldierAngles: number[] = [];

  type TurretState = { sp: Sprite; kind: number; angle: number; targetAngle: number; recoil: number; bx: number; by: number };
  const turrets = new Map<number, TurretState>(); // key: ty * W + tx
  let sawSprites: Sprite[] = [];
  let powerGlows: { sp: Sprite; base: number; phase: number }[] = [];
  let chimneyPos: [number, number][] = [];

  type Fx = { k: number; x1: number; y1: number; x2: number; y2: number; t: number; impacted?: boolean };
  let fx: Fx[] = [];
  type Burst = { x: number; y: number; color: number; r: number; t: number; max: number; ring?: boolean };
  let bursts: Burst[] = [];
  type Smoke = { x: number; y: number; r: number; t: number; max: number };
  let smokes: Smoke[] = [];
  type Decal = { k: number; x: number; y: number; r: number };
  let decals: Decal[] = [];
  let decalsDirty = false;
  const spawnBurst = (tx: number, ty: number, color: number, r = 10, ring = false) => {
    bursts.push({ x: tx * T, y: ty * T, color, r, t: 0, max: ring ? 0.42 : 0.24, ring });
  };

  // ---------- camera ----------
  let zoom = 1;
  let camX = 0;
  let camY = 0;
  const minZoom = () => Math.min(app.screen.width / (W * T), app.screen.height / (H * T)) * 0.9;
  function clampCam() {
    const sw = app.screen.width;
    const sh = app.screen.height;
    const mw = W * T * zoom;
    const mh = H * T * zoom;
    const m = 80;
    camX = mw + 2 * m < sw ? (sw - mw) / 2 : Math.min(m, Math.max(sw - mw - m, camX));
    camY = mh + 2 * m < sh ? (sh - mh) / 2 : Math.min(m + 60, Math.max(sh - mh - m - 80, camY));
    world.x = camX;
    world.y = camY;
    world.scale.set(zoom);
  }
  function zoomAt(sx: number, sy: number, nz: number) {
    nz = Math.max(minZoom(), Math.min(4, nz));
    const wx = (sx - camX) / zoom;
    const wy = (sy - camY) / zoom;
    zoom = nz;
    camX = sx - wx * zoom;
    camY = sy - wy * zoom;
    clampCam();
  }
  function centerOn(tx: number, ty: number) {
    camX = app.screen.width / 2 - tx * T * zoom;
    camY = app.screen.height / 2 - ty * T * zoom;
    clampCam();
  }
  const screenToTile = (sx: number, sy: number): [number, number] => [
    Math.floor((sx - camX) / zoom / T),
    Math.floor((sy - camY) / zoom / T),
  ];

  // ---------- terrain ----------
  function drawTerrain() {
    terrainLayer.removeChildren().forEach((c) => c.destroy({ children: true, texture: true }));
    const tex = buildTerrainTexture(sim.terrain(), W, H, currentLevel);
    const sp = new Sprite(tex);
    sp.width = W * T;
    sp.height = H * T;
    terrainLayer.addChild(sp);
  }

  // ---------- fog of war ----------
  function updateFog() {
    const vis = sim.vis();
    const d = fogImg.data;
    for (let i = 0; i < W * H; i++) {
      const v = vis[i];
      const o = i * 4;
      d[o] = 10;
      d[o + 1] = 13;
      d[o + 2] = 9;
      d[o + 3] = v === 2 ? 0 : v === 1 ? 118 : 234;
    }
    fogCtx.putImageData(fogImg, 0, 0);
    fogTex.source.update();
  }

  // ---------- buildings, turrets, chimneys & warm colony lights ----------
  function drawBuildings() {
    const v = sim.stats()[S.version];
    if (v === builtVersion) return;
    builtVersion = v;

    buildLayer.removeChildren().forEach((c) => c.destroy());
    lightLayer.removeChildren().forEach((c) => c.destroy());
    turretLayer.removeChildren().forEach((c) => c.destroy());
    const prevAngles = new Map<number, number>();
    for (const [k, ts] of turrets) prevAngles.set(k, ts.angle);
    turrets.clear();
    sawSprites = [];
    powerGlows = [];
    chimneyPos = [];

    const b = sim.buildings();
    const wallSet = new Set<number>();
    for (let i = 0; i < b.length; i += 8) {
      if (b[i] === B.WALL || b[i] === B.GATE) wallSet.add(b[i + 2] * W + b[i + 1]);
    }

    const pad = atlas.padTiles * T;
    for (let i = 0; i < b.length; i += 8) {
      const kind = b[i];
      const tx = b[i + 1];
      const ty = b[i + 2];
      const level = Math.min(3, Math.max(1, b[i + 5] | 0));
      const aim = b[i + 6];
      const build = b[i + 7];
      const tiles = bldTiles(kind);

      let tex = atlas.buildings.get(`${kind}_${level}`) ?? atlas.buildings.get(`${kind}_1`);
      if (kind === B.WALL) {
        let mask = 0;
        if (wallSet.has((ty - 1) * W + tx)) mask |= 1;
        if (wallSet.has(ty * W + (tx + 1))) mask |= 2;
        if (wallSet.has((ty + 1) * W + tx)) mask |= 4;
        if (wallSet.has(ty * W + (tx - 1))) mask |= 8;
        tex = atlas.walls[level - 1][mask];
      }
      if (!tex) continue;

      const infected = build < -0.5;
      const sp = new Sprite(tex);
      sp.x = tx * T - pad;
      sp.y = ty * T - pad;
      sp.width = tiles * T + pad * 2;
      sp.height = tiles * T + pad * 2;
      if (infected) {
        sp.tint = 0x76d654;
        sp.alpha = 1;
      } else {
        sp.alpha = build < 1 ? 0.45 + 0.55 * build : 1;
      }
      buildLayer.addChild(sp);

      // Rotating turret for Watchtowers, Mortars, and Flamethrowers (Lv1-3)
      if (kind === B.TOWER || kind === B.MORTAR || kind === B.FLAME) {
        const key = ty * W + tx;
        const tsp = new Sprite(
          kind === B.TOWER ? atlas.turrets[level - 1] : kind === B.MORTAR ? atlas.mortarTurrets[level - 1] : atlas.flameTurrets[level - 1]
        );
        tsp.anchor.set(0.5);
        tsp.width = T * 1.28;
        tsp.height = T * 1.28;
        const bx = (tx + 0.5) * T;
        const by = (ty + 0.5) * T;
        tsp.x = bx;
        tsp.y = by;
        const ang = prevAngles.get(key) ?? aim;
        tsp.rotation = ang;
        turretLayer.addChild(tsp);
        turrets.set(key, { sp: tsp, kind, angle: ang, targetAngle: aim, recoil: 0, bx, by });
      }

      // Spinning sawblade for Sawmills (stops when forest is depleted or infected)
      if (kind === B.SAWMILL && !infected) {
        const sw = new Sprite(atlas.sawblade);
        sw.anchor.set(0.5);
        sw.x = (tx + 42 / 64) * T;
        sw.y = (ty + 34 / 64) * T;
        sw.width = T * 0.48;
        sw.height = T * 0.48;
        turretLayer.addChild(sw);
        if (build >= 1.0 && sim.ex.sawmill_wood_at(tx, ty) > 0.5) {
          sawSprites.push(sw);
        }
      }

      if (kind === B.HQ) chimneyPos.push([(tx + 1.47) * T, (ty + 0.53) * T]);
      else if (kind === B.POWER) chimneyPos.push([(tx + 0.5) * T, (ty + 0.4) * T]);
      else if (kind === B.TENT && level >= 2) chimneyPos.push([(tx + 0.78) * T, (ty + 0.22) * T]);
      else if (kind === B.SAWMILL && level >= 2) chimneyPos.push([(tx + 0.28) * T, (ty + 0.22) * T]);

      const glowRadius = infected
        ? 2.8
        : kind === B.HQ ? 5.2 + level * 0.4 : kind === B.POWER ? 3.2 + level * 0.5 : kind === B.TENT ? 2.1 + level * 0.4 : kind === B.TOWER ? 2.6 : 0;
      if (glowRadius > 0) {
        const gl = new Sprite(atlas.glow);
        gl.anchor.set(0.5);
        gl.x = (tx + tiles * 0.5) * T;
        gl.y = (ty + tiles * 0.5) * T;
        gl.width = glowRadius * T * 2;
        gl.height = glowRadius * T * 2;
        gl.blendMode = 'add';
        if (infected) gl.tint = 0x76e842;
        else if (kind === B.POWER && level >= 3) gl.tint = 0x7ce8ff;
        const baseAlpha = infected ? 0.55 : kind === B.HQ ? 0.58 : kind === B.POWER ? 0.52 : 0.36;
        gl.alpha = baseAlpha;
        lightLayer.addChild(gl);
        if (kind === B.POWER) powerGlows.push({ sp: gl, base: baseAlpha, phase: tx * 1.7 + ty * 2.3 });
      }
    }
    refreshInspect();
  }

  function animateTurretsAndSmoke(dt: number) {
    // Sync continuous target aim from WASM simulation every frame
    const b = sim.buildings();
    for (let i = 0; i < b.length; i += 8) {
      const kind = b[i];
      if (kind === B.TOWER || kind === B.MORTAR || kind === B.FLAME) {
        const ts = turrets.get(b[i + 2] * W + b[i + 1]);
        if (ts) ts.targetAngle = b[i + 6];
      }
    }

    for (const ts of turrets.values()) {
      let diff = ts.targetAngle - ts.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const trackSpeed = ts.kind === B.TOWER ? 18 : 9;
      ts.angle += diff * Math.min(1, dt * trackSpeed);
      ts.recoil = Math.max(0, ts.recoil - dt * (ts.kind === B.MORTAR ? 9 : 16));
      ts.sp.rotation = ts.angle;
      ts.sp.x = ts.bx - Math.cos(ts.angle) * ts.recoil;
      ts.sp.y = ts.by - Math.sin(ts.angle) * ts.recoil;
    }

    // Spin sawmill blades & pulse power plant cores
    for (const sw of sawSprites) sw.rotation += dt * 11;
    for (const pg of powerGlows) {
      pg.sp.alpha = pg.base + Math.sin(animTime * 4.5 + pg.phase) * 0.14;
    }
    rallySprite.skew.x = Math.sin(animTime * 4.2) * 0.09;

    // Spawn subtle rising smoke puffs from HQ / power plants / cottages
    if (running && speed > 0 && chimneyPos.length && Math.random() < dt * 7) {
      const [cx, cy] = chimneyPos[(Math.random() * chimneyPos.length) | 0];
      smokes.push({ x: cx, y: cy, r: 1.8 + Math.random() * 1.4, t: 0, max: 1.6 + Math.random() * 0.8 });
    }
    smokeG.clear();
    const keep: Smoke[] = [];
    for (const s of smokes) {
      s.t += dt;
      if (s.t >= s.max) continue;
      const p = s.t / s.max;
      s.x += dt * 4.5;
      s.y -= dt * 7.5;
      smokeG.circle(s.x, s.y, s.r + p * 4.5).fill({ color: 0xc8c0b0, alpha: (1 - p) * 0.22 });
      keep.push(s);
    }
    smokes = keep;
  }

  function drawBars() {
    barsG.clear();
    const b = sim.buildings();
    for (let i = 0; i < b.length; i += 8) {
      const kind = b[i];
      const sz = bldTiles(kind);
      const bx = b[i + 1] * T;
      const by = b[i + 2] * T;
      const w = sz * T;
      const build = b[i + 7];
      if (build < -0.5) {
        const pulse = 0.5 + 0.5 * Math.sin(animTime * 5.2 + bx * 0.1 + by * 0.1);
        const cx = bx + w * 0.5, cy = by + w * 0.5;
        barsG.circle(cx, cy, w * (0.58 + pulse * 0.12)).fill({ color: 0x62d93b, alpha: 0.14 + pulse * 0.12 });
        barsG.rect(bx + 0.5, by + 0.5, w - 1, w - 1).stroke({ width: 1.6, color: pulse > 0.5 ? 0x86f252 : 0xb34ef0, alpha: 0.92 });
        // Floating toxic spores around the nest
        for (let s = 0; s < 3; s++) {
          const a = animTime * 1.4 + s * 2.1 + bx * 0.05;
          const sr = w * 0.44 + Math.sin(animTime * 3 + s) * 2.5;
          barsG.circle(cx + Math.cos(a) * sr, cy + Math.sin(a) * sr, 1.8).fill({ color: s === 1 ? 0xc068ff : 0x92ff5e, alpha: 0.85 });
        }
        const hp = b[i + 3];
        const max = Math.max(75, b[i + 4] * 0.7);
        const bw = w - 2;
        const f = Math.min(1, Math.max(0, hp / max));
        barsG.roundRect(bx + 0.5, by - 4.5, bw + 1, 3.5, 1).fill(0x160a1c);
        barsG.rect(bx + 1, by - 4, bw * f, 2.5).fill(0xb84ef2);
        continue;
      }
      if (build < 1.0) {
        barsG.rect(bx + 1, by + 1, w - 2, w - 2).stroke({ width: 1.4, color: 0xd9a05b, alpha: 0.9 });
        barsG.moveTo(bx + 2, by + 2).lineTo(bx + w - 2, by + w - 2)
          .moveTo(bx + w - 2, by + 2).lineTo(bx + 2, by + w - 2)
          .stroke({ width: 1, color: 0xc28a46, alpha: 0.7 });
        const bw = w - 2;
        barsG.roundRect(bx + 0.5, by + w - 4.5, bw + 1, 4, 1).fill(0x0d0e0a);
        barsG.rect(bx + 1, by + w - 4, bw * Math.max(0.05, build), 3).fill(0xf5b942);
        continue;
      }
      if (kind === B.SAWMILL && sim.ex.sawmill_wood_at(b[i + 1], b[i + 2]) <= 0.5) {
        const pulse = 0.65 + Math.sin(animTime * 6) * 0.35;
        barsG.circle(bx + w * 0.5, by + 3, 5.2).fill({ color: 0xe69528, alpha: pulse }).stroke({ width: 1.1, color: 0x1a120a });
        barsG.rect(bx + w * 0.5 - 0.9, by + 0.3, 1.8, 3.2).fill(0x1a120a);
        barsG.rect(bx + w * 0.5 - 0.9, by + 4.3, 1.8, 1.4).fill(0x1a120a);
      }
      const hp = b[i + 3];
      const max = b[i + 4];
      if (hp >= max - 0.5 || kind === B.MINE) continue;
      const px = bx + 1;
      const py = by - 4;
      const bw = w - 2;
      const f = Math.max(0, hp / max);
      barsG.roundRect(px - 0.5, py - 0.5, bw + 1, 3.5, 1).fill(0x0d0e0a);
      barsG.rect(px, py, bw * f, 2.5).fill(f > 0.5 ? 0x8fd14a : f > 0.25 ? 0xe5aa44 : 0xe0564a);
    }
    // Highlight inspected building
    if (inspectTile) {
      const ib = findBuildingAt(inspectTile[0], inspectTile[1]);
      if (ib) {
        const sz = bldTiles(ib.kind);
        barsG.rect(ib.x * T - 0.5, ib.y * T - 0.5, sz * T + 1, sz * T + 1).stroke({ width: 1.6, color: 0x5ec6e8 });
      }
    }
    // Garrison pips on Watchtowers & selection ring on selected soldier(s)
    const sol = sim.soldiers();
    const garCounts = new Map<string, number>();
    for (let i = 0; i < sol.n; i++) {
      if (sol.garrison[i] >= 0) {
        const k = `${Math.floor(sol.x[i])},${Math.floor(sol.y[i])}`;
        garCounts.set(k, (garCounts.get(k) ?? 0) + 1);
      }
      const isSel =
        selectedSoldier === -1 ||
        selectedSoldier === i ||
        (selectedSoldier === -2 && selectedGroup.has(i) && sol.garrison[i] < 0) ||
        (selectedSoldier !== null && selectedSoldier <= -10 && sol.kind[i] === -10 - selectedSoldier && sol.garrison[i] < 0);
      if (isSel) {
        const sx = sol.x[i] * T, sy = sol.y[i] * T;
        barsG.circle(sx, sy, T * 0.52).stroke({ width: 1.8, color: 0x5ec6e8, alpha: 0.95 });
        if (sol.garrison[i] < 0) {
          const tx = sol.tx[i] * T, ty = sol.ty[i] * T;
          if (Math.hypot(tx - sx, ty - sy) > T * 0.5) {
            barsG.moveTo(sx, sy).lineTo(tx, ty).stroke({ width: 1, color: 0x5ec6e8, alpha: 0.35 });
            barsG.circle(tx, ty, 3.2).stroke({ width: 1.2, color: 0x5ec6e8, alpha: 0.7 });
          }
        }
      }
    }
    for (const [k, cnt] of garCounts) {
      const [bx, by] = k.split(',').map(Number);
      for (let p = 0; p < cnt; p++) {
        barsG.circle((bx + 0.32 + p * 0.36) * T, (by + 0.14) * T, 2.8).fill(0x5ec6e8).stroke({ width: 1, color: 0x0d1216 });
      }
    }
    // Behemoth Boss HP bars
    const bs = sim.bosses();
    const vis = sim.vis();
    for (let i = 0; i < bs.length; i += 4) {
      const bx = bs[i], by = bs[i + 1];
      const tx = bx | 0, ty = by | 0;
      if (!stressMode && (tx < 0 || ty < 0 || tx >= W || ty >= H || vis[ty * W + tx] !== 2)) continue;
      const f = Math.max(0, bs[i + 2] / bs[i + 3]);
      const w = T * 1.6;
      const px = bx * T - w / 2;
      const py = by * T - T * 0.95;
      barsG.roundRect(px - 1, py - 1, w + 2, 5, 1.5).fill(0x0d0e0a);
      barsG.rect(px, py, w * f, 3).fill(0xff3b3b);
      barsG.rect(px, py, w * f, 1).fill({ color: 0xffb0a0, alpha: 0.7 });
    }
  }

  // ---------- sleek perimeter territory overlay ----------
  function drawOverlay() {
    const v = sim.stats()[S.version];
    if (v === overlayVersion && tool === overlayTool) return;
    overlayVersion = v;
    overlayTool = tool;
    overlayG.clear();
    if (tool === null || tool <= 0) return;

    const bl = sim.buildable();
    const isB = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? bl[y * W + x] === 1 : false);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (bl[y * W + x]) overlayG.rect(x * T, y * T, T, T);
      }
    }
    overlayG.fill({ color: 0xe6b252, alpha: 0.065 });

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!bl[y * W + x]) continue;
        const px = x * T;
        const py = y * T;
        if (isB(x + 1, y)) overlayG.moveTo(px + T, py).lineTo(px + T, py + T);
        if (isB(x, y + 1)) overlayG.moveTo(px, py + T).lineTo(px + T, py + T);
      }
    }
    overlayG.stroke({ width: 0.5, color: 0xf0c975, alpha: 0.14 });

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!bl[y * W + x]) continue;
        const px = x * T;
        const py = y * T;
        if (!isB(x, y - 1)) overlayG.moveTo(px, py).lineTo(px + T, py);
        if (!isB(x, y + 1)) overlayG.moveTo(px, py + T).lineTo(px + T, py + T);
        if (!isB(x - 1, y)) overlayG.moveTo(px, py).lineTo(px, py + T);
        if (!isB(x + 1, y)) overlayG.moveTo(px + T, py).lineTo(px + T, py + T);
      }
    }
    overlayG.stroke({ width: 1.4, color: 0xf2bf5e, alpha: 0.55 });

    if (tool === B.TOWER || tool === B.MORTAR || tool === B.TESLA || tool === B.FLAME) {
      const b = sim.buildings();
      const r = sim.ex.binfo(tool, BF.range) * T;
      for (let i = 0; i < b.length; i += 8) {
        if (b[i] === tool) overlayG.circle((b[i + 1] + 0.5) * T, (b[i + 2] + 0.5) * T, r);
      }
      overlayG.stroke({ width: 1, color: 0xe6b252, alpha: 0.22 });
    }
  }

  const ghostTipEl = $('ghost-tip');
  function drawGhost() {
    ghostG.clear();
    ghostSprite.visible = false;
    ghostTipEl.classList.add('hide');
    if (!hoverTile || tool === null) return;
    const [x, y] = hoverTile;
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    if (tool === DEMOLISH) {
      ghostG.rect(x * T, y * T, T, T).fill({ color: 0xe0564a, alpha: 0.22 }).stroke({ width: 1.5, color: 0xe0564a });
      return;
    }
    if (tool === TOOL_RALLY) {
      ghostG.circle((x + 0.5) * T, (y + 0.5) * T, T * 0.7).stroke({ width: 1.5, color: 0x5ec6e8 });
      return;
    }
    if (tool <= 0) return;
    const sz = bldTiles(tool);
    const bld = sim.buildable();
    let tilesOk = x + sz <= W && y + sz <= H;
    if (tilesOk) {
      for (let dy = 0; dy < sz; dy++) {
        for (let dx = 0; dx < sz; dx++) {
          if (bld[(y + dy) * W + (x + dx)] !== 1) tilesOk = false;
        }
      }
    }
    const reqHq = sim.ex.binfo(tool, BF.reqHq);
    const ok = tilesOk && sim.stats()[S.wood] >= sim.ex.binfo(tool, BF.cost) && sim.stats()[S.hqLevel] >= reqHq;
    const tex = tool === B.WALL ? atlas.walls[0][0] : atlas.buildings.get(`${tool}_1`);
    if (tex) {
      const pad = atlas.padTiles * T;
      ghostSprite.texture = tex;
      ghostSprite.x = x * T - pad;
      ghostSprite.y = y * T - pad;
      ghostSprite.width = sz * T + pad * 2;
      ghostSprite.height = sz * T + pad * 2;
      ghostSprite.tint = ok ? 0xffffff : 0xff8075;
      ghostSprite.visible = true;
    }
    ghostG.rect(x * T, y * T, sz * T, sz * T).stroke({ width: 1.5, color: ok ? 0x9de058 : 0xe0564a });
    const r = sim.ex.binfo(tool, BF.range);
    if (r > 0) {
      ghostG
        .circle((x + 0.5) * T, (y + 0.5) * T, r * T)
        .fill({ color: 0xe6b252, alpha: 0.06 })
        .stroke({ width: 1.1, color: 0xe6b252, alpha: 0.55 });
    }
    if (tool === B.SAWMILL || tool === B.QUARRY) {
      const terr = sim.terrain();
      const want = tool === B.SAWMILL ? 1 : 3;
      let count = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < W && ny < H && terr[ny * W + nx] === want) count++;
        }
      }
      const rate = tool === B.SAWMILL ? Math.min(1.6, count * 0.1) : Math.min(1.8, Math.max(0.35, count * 0.16));
      const warn = count === 0;
      ghostTipEl.textContent =
        tool === B.SAWMILL
          ? warn ? 'No trees nearby (0 wood/s)' : `+${rate.toFixed(1)} wood/s \u00b7 ${count} trees (${count * 80}w)`
          : warn ? 'No rocks nearby (+0.4 stone/s min)' : `+${rate.toFixed(1)} stone/s \u00b7 ${count} rocks`;
      ghostTipEl.classList.toggle('warn', warn);
      ghostTipEl.style.left = `${camX + (x + sz * 0.5) * T * zoom}px`;
      ghostTipEl.style.top = `${camY + y * T * zoom}px`;
      ghostTipEl.classList.remove('hide');
    }
  }

  // ---------- zombies (oriented, shambling, fog-of-war culled) ----------
  function syncZombies(alpha: number) {
    const z = sim.zombies();
    const vis = sim.vis();
    const arr = zLayer.particleChildren;
    if (arr.length !== z.n) {
      if (arr.length > z.n) arr.length = z.n;
      while (arr.length < z.n) {
        const i = arr.length;
        if (!zPool[i]) {
          zPool[i] = new Particle({ texture: atlas.zombie, anchorX: 0.5, anchorY: 0.5 });
          zKindCache[i] = -1;
        }
        arr.push(zPool[i]);
      }
      zLayer.update();
    }
    for (let i = 0; i < z.n; i++) {
      const p = zPool[i];
      const wx = z.px[i] + (z.x[i] - z.px[i]) * alpha;
      const wy = z.py[i] + (z.y[i] - z.py[i]) * alpha;
      const tx = Math.max(0, Math.min(W - 1, wx | 0));
      const ty = Math.max(0, Math.min(H - 1, wy | 0));
      const visible = stressMode || vis[ty * W + tx] === 2;
      if (!visible) {
        p.scaleX = p.scaleY = 0;
        zKindCache[i] = -1;
        continue;
      }
      const dx = z.x[i] - z.px[i];
      const dy = z.y[i] - z.py[i];
      p.x = wx * T;
      p.y = wy * T;
      const moving = dx * dx + dy * dy > 1e-6;
      const k = Math.min(5, z.kind[i]);
      const frame = moving ? (((animTime * (ZANIM[k] ?? 7) * 0.45 + i * 0.7) | 0) & 1) : 0;
      if (moving) {
        const wobble = Math.sin(animTime * (ZANIM[k] ?? 9) + i * 1.7) * 0.12;
        p.rotation = Math.atan2(dy, dx) + Math.PI * 0.5 + wobble;
      }
      const cacheKey = (k << 1) | frame;
      if (zKindCache[i] !== cacheKey) {
        zKindCache[i] = cacheKey;
        p.texture = atlas.zombieFrames[k][frame];
        p.tint = 0xffffff;
        p.scaleX = p.scaleY = ZSCALE[k] * 0.68;
      }
    }
  }

  // ---------- mobile soldiers & rally flag ----------
  function drawCivs() {
    civG.clear();
    const cv = sim.civs();
    for (let i = 0; i < cv.length; i += 6) {
      const x = cv[i] * T;
      const y = cv[i + 1] * T;
      const role = cv[i + 2] | 0;
      const state = cv[i + 3] | 0;
      const dir = cv[i + 5];
      const bob = state === 1 ? Math.sin(animTime * 14 + i) * 1.4 : Math.sin(animTime * 8 + i) * 0.7;
      civG.circle(x + 1, y + 2, 3.2).fill({ color: 0x000000, alpha: 0.35 });
      const body = role === 1 ? 0xc84b31 : role === 2 ? 0x5b9a4a : role === 3 ? 0x3b82c4 : 0xc29b61;
      const hat = role === 1 ? 0x4a2c1a : role === 2 ? 0xe8c96b : role === 3 ? 0xf2c94c : 0xe8d5b7;
      civG.circle(x, y + bob * 0.5, 3.0).fill(body).stroke({ width: 0.8, color: 0x161412 });
      civG.circle(x, y - 2.2 + bob * 0.5, 2.2).fill(hat).stroke({ width: 0.7, color: 0x161412 });
      if (role === 1 && state === 2) {
        civG.rect(x - 4, y - 1, 8, 2.4).fill(0x7c4f2b).stroke({ width: 0.6, color: 0x26160b });
      } else if (state === 1) {
        const swing = Math.sin(animTime * 16 + i);
        const ax = x + Math.cos(dir) * 4.5;
        const ay = y + Math.sin(dir) * 4.5;
        if (role === 1) {
          civG.moveTo(x, y).lineTo(ax + swing * 2, ay - Math.abs(swing) * 2).stroke({ width: 1.5, color: 0xd8dce0 });
          if (swing > 0.6) civG.circle(ax + 2, ay - 2, 1.5).fill(0xc8955c);
        } else if (role === 2) {
          civG.moveTo(x, y).lineTo(ax, ay + swing * 2).stroke({ width: 1.2, color: 0xa87c4a });
          if (swing > 0.5) civG.circle(ax, ay, 1.6).fill(0xf0d264);
        } else if (role === 3) {
          civG.moveTo(x, y).lineTo(ax, ay - Math.abs(swing) * 2.5).stroke({ width: 1.4, color: 0xcfd6de });
          if (swing > 0.55) {
            civG.circle(ax, ay - 1, 2.0).fill(0xffd25a);
            civG.circle(ax + 2.5, ay - 3, 1.2).fill(0xff7b29);
          }
        } else if (role === 4) {
          // Miner swinging pickaxe with stone chips
          civG.moveTo(x, y).lineTo(ax, ay - Math.abs(swing) * 2.5).stroke({ width: 1.5, color: 0x94a3b8 });
          if (swing > 0.55) {
            civG.circle(ax, ay - 1, 1.8).fill(0xdbeafe);
            civG.circle(ax - 2, ay - 3, 1.2).fill(0x94a3b8);
          }
        }
      } else if (state === 2 && role === 4) {
        civG.circle(x + 2, y - 3, 2.6).fill(0x94a3b8).stroke({ width: 0.7, color: 0x38bdf8 });
      }
    }
  }

  function drawPois() {
    poiG.clear();
    const ps = sim.pois();
    const vis = sim.vis();
    const pulse = 0.65 + Math.sin(animTime * 4) * 0.35;
    for (let i = 0; i < ps.length; i += 3) {
      const px = ps[i] * T;
      const py = ps[i + 1] * T;
      const k = ps[i + 2] | 0;
      const tx = Math.max(0, Math.min(W - 1, ps[i] | 0));
      const ty = Math.max(0, Math.min(H - 1, ps[i + 1] | 0));
      if (!stressMode && vis[ty * W + tx] === 0) {
        // Subtle mystery beacon ping in fog so players know where to scout
        poiG.circle(px, py, 5 + pulse * 3).stroke({ width: 1.1, color: 0xffd86b, alpha: 0.28 * pulse });
        continue;
      }
      const col = k === 3 ? 0x38bdf8 : k === 0 ? 0xf5b942 : k === 1 ? 0x93c5fd : 0x6ee7b7;
      poiG.circle(px, py, (k === 3 ? 9 : 7) + pulse * 3).stroke({ width: k === 3 ? 1.8 : 1.4, color: col, alpha: 0.78 });
      poiG.roundRect(px - 5, py - 5, 10, 10, 2).fill(col).stroke({ width: 1.2, color: 0x16140f });
    }
  }

  function drawWeather(dt: number) {
    weatherG.clear();
    if (stressMode) return;
    const biome = currentLevel === ENDLESS ? 4 : Math.min(4, currentLevel);
    for (const p of weatherDrops) {
      if (biome === 1) {
        // Wetlands rain
        p.x -= 45 * dt * p.s;
        p.y += 180 * dt * p.s;
        if (p.y > H * T) { p.y = 0; p.x = Math.random() * W * T; }
        if (p.x < 0) p.x = W * T;
        weatherG.moveTo(p.x, p.y).lineTo(p.x - 3, p.y + 10).stroke({ width: 1, color: 0x93c5fd, alpha: 0.26 });
      } else if (biome === 3) {
        // Tundra snow
        p.x += Math.sin(animTime * 1.5 + p.y * 0.02) * 14 * dt;
        p.y += 38 * dt * p.s;
        if (p.y > H * T) { p.y = 0; p.x = Math.random() * W * T; }
        weatherG.circle(p.x, p.y, 1.4 * p.s).fill({ color: 0xeff6ff, alpha: 0.55 });
      } else if (biome === 4) {
        // Deadlands volcanic embers
        p.x += Math.sin(animTime * 2 + p.y * 0.03) * 16 * dt;
        p.y -= 32 * dt * p.s;
        if (p.y < 0) { p.y = H * T; p.x = Math.random() * W * T; }
        weatherG.circle(p.x, p.y, 1.3 * p.s).fill({ color: 0xff7b29, alpha: 0.52 });
      } else {
        // Woodland / Canyon drifting fireflies/dust
        p.x += Math.cos(animTime + p.s * 10) * 8 * dt;
        p.y -= 6 * dt * p.s;
        if (p.y < 0) { p.y = H * T; p.x = Math.random() * W * T; }
        weatherG.circle(p.x, p.y, 1.1).fill({ color: biome === 0 ? 0xfef08a : 0xd6c7b2, alpha: 0.24 });
      }
    }
  }

  function syncSoldiers(alpha: number) {
    const sol = sim.soldiers();
    while (soldierSprites.length < sol.n) {
      const sp = new Sprite(atlas.soldier);
      sp.anchor.set(0.5);
      sp.width = T * 0.88;
      sp.height = T * 0.88;
      soldierLayer.addChild(sp);
      soldierSprites.push(sp);
      soldierAngles.push(0);
    }
    for (let i = 0; i < soldierSprites.length; i++) {
      const sp = soldierSprites[i];
      if (i >= sol.n) {
        sp.visible = false;
        continue;
      }
      sp.visible = true;
      const dx = sol.x[i] - sol.px[i];
      const dy = sol.y[i] - sol.py[i];
      const moving = dx * dx + dy * dy > 1e-6;
      const frame = moving ? ((animTime * 8 + i) | 0) & 1 : 0;
      const uk = sol.kind[i];
      const gar = sol.garrison[i] >= 0;
      const wantTex = uk === 3 ? atlas.titanFrames[frame] : uk === 2 ? atlas.heroFrames[frame] : uk === 1 ? atlas.sniperFrames[frame] : atlas.soldierFrames[frame];
      if (sp.texture !== wantTex) sp.texture = wantTex;
      const sz = gar ? T * 0.68 : uk === 3 ? T * 1.22 : uk === 2 ? T * 1.15 : T * 0.88;
      sp.width = sz;
      sp.height = sz;
      sp.alpha = gar ? 0.92 : 1;
      sp.x = (sol.px[i] + dx * alpha) * T;
      sp.y = (sol.py[i] + dy * alpha) * T;
      if (dx * dx + dy * dy > 1e-6) {
        soldierAngles[i] = Math.atan2(dy, dx) + Math.PI * 0.5;
      }
      sp.rotation = soldierAngles[i];
      // Veterancy gold chevrons
      const vet = sol.vet[i];
      if (vet >= 1) {
        for (let v = 0; v < vet; v++) {
          const cy = sp.y - 11 - v * 3.5;
          barsG.moveTo(sp.x - 3, cy + 2).lineTo(sp.x, cy).lineTo(sp.x + 3, cy + 2).stroke({ width: 1.3, color: 0xffd86b });
        }
        unlockAch('vet');
      }
      const maxH = uk === 3 ? 260 : uk === 2 ? 220 : uk === 1 ? 65 : 80;
      if (sol.hp[i] < maxH - 0.5) {
        const f = Math.max(0, Math.min(1, sol.hp[i] / maxH));
        barsG.rect(sp.x - 5, sp.y - 9, 10, 2).fill(0x0d0e0a);
        barsG.rect(sp.x - 5, sp.y - 9, 10 * f, 2).fill(0x5ec6e8);
      }
    }
    const st = sim.stats();
    rallySprite.visible = sol.n > 0 && !stressMode;
    rallySprite.x = st[S.rallyX] * T;
    rallySprite.y = st[S.rallyY] * T;
    rallySprite.alpha = 0.72 + Math.sin(animTime * 4) * 0.2;
  }

  // ---------- combat FX & battle decals ----------
  function collectShots() {
    const s = sim.shots();
    for (let i = 0; i < s.length; i += 5) {
      const k = s[i];
      let x1 = s[i + 1];
      let y1 = s[i + 2];
      const x2 = s[i + 3];
      const y2 = s[i + 4];
      const ang = Math.atan2(y2 - y1, x2 - x1);
      if (k === 13) {
        sfx.loot();
        const pk = x2 | 0;
        toast(pk === 3 ? 'Supply Airdrop claimed! +50w +30s & 6s Rally Buff!' : pk === 0 ? 'Supply Crate looted! +45w +20s' : pk === 1 ? 'Iron Cache looted! +45 Stone' : 'Abandoned Watchtower captured! +15w', true);
        unlockAch('explorer');
        continue;
      }
      if (k === 14) {
        sfx.airdrop();
        toast('Supply Airdrop landed! Send a unit to claim it!', true);
        continue;
      }
      if (k === 15) {
        spawnDmgNum(x1, y1, x2, y2 > 0.5);
        continue;
      }
      if (k === 16) {
        for (let p = 0; p < 3; p++) {
          smokes.push({ x: (x1 + (Math.random() - 0.5) * 0.4) * T, y: (y1 + (Math.random() - 0.5) * 0.4) * T, r: 2.8, t: 0, max: 0.6 });
        }
        continue;
      }
      if (k === 17) {
        toast('Sawmill depleted \u2014 no trees left nearby!', true);
        continue;
      }
      if (k === 18) {
        for (let p = 0; p < (y2 > 0.5 ? 8 : 3); p++) {
          smokes.push({ x: (x1 + (Math.random() - 0.5) * 0.8) * T, y: (y1 + (Math.random() - 0.5) * 0.8) * T, r: y2 > 0.5 ? 4.2 : 2.8, t: 0, max: 0.85 });
        }
        if (y2 > 0.5) {
          sfx.breach();
          shake = Math.min(6, shake + 3);
          toast('Building overrun \u2014 Infected Nest formed! Purge it!', true);
        }
        continue;
      }
      if (k === 19) {
        sfx.upgrade();
        for (let p = 0; p < 6; p++) {
          smokes.push({ x: (x1 + (Math.random() - 0.5) * 0.7) * T, y: (y1 + (Math.random() - 0.5) * 0.7) * T, r: 3.8, t: 0, max: 0.7 });
        }
        toast('Infected Nest purged! (+8 wood)');
        continue;
      }
      sfx.shot(k === 12 ? 2 : k);
      if (k === 1 || k === 2 || k === 8) {
        const key = Math.floor(y1) * W + Math.floor(x1);
        const ts = turrets.get(key);
        if (ts) {
          ts.targetAngle = ang;
          ts.angle = ang;
          ts.recoil = k === 2 ? 3.8 : k === 8 ? 1.4 : 2.8;
        }
        const tip = k === 2 ? 0.52 : k === 8 ? 0.45 : 0.48;
        x1 += Math.cos(ang) * tip;
        y1 += Math.sin(ang) * tip;
        if (k === 2) {
          smokes.push({ x: x1 * T, y: y1 * T, r: 3.2, t: 0, max: 0.7 });
        }
      } else if (k === 3 || k === 7) {
        x1 += Math.cos(ang) * 0.28;
        y1 += Math.sin(ang) * 0.28;
      }
      fx.push({ k, x1, y1, x2, y2, t: 0 });
      if (k === 6 || k === 9) {
        shake = Math.min(6, shake + 2.4);
        decals.push({ k: k === 9 ? 2 : 1, x: x2 * T, y: y2 * T, r: 1.15 * T });
        decalsDirty = true;
      } else if (k !== 2 && k !== 4 && k !== 5 && k !== 8 && k !== 10 && k !== 11 && Math.random() < 0.28) {
        decals.push({ k: 1, x: x2 * T, y: y2 * T, r: 2.5 + Math.random() * 2.5 });
        decalsDirty = true;
      }
    }
    if (fx.length > 500) fx = fx.slice(-500);
    if (decals.length > 260) {
      decals = decals.slice(-260);
      decalsDirty = true;
    }
  }

  function drawDecals() {
    if (!decalsDirty) return;
    decalsDirty = false;
    decalG.clear();
    for (const d of decals) {
      if (d.k === 2) {
        decalG.circle(d.x, d.y, d.r).fill({ color: 0x12100c, alpha: 0.44 });
        decalG.circle(d.x, d.y, d.r * 0.55).fill({ color: 0x090806, alpha: 0.48 });
      } else {
        decalG.circle(d.x, d.y, d.r).fill({ color: 0x2c1311, alpha: 0.46 });
      }
    }
  }

  function drawFx(dt: number, realDt: number) {
    fxG.clear();
    const keep: Fx[] = [];
    for (const f of fx) {
      f.t += dt;
      if (f.k === 1 || f.k === 3 || f.k === 7 || f.k === 12) {
        const dur = f.k === 12 ? 0.28 : f.k === 7 ? 0.22 : 0.14;
        if (f.t > dur) continue;
        const a = 1 - f.t / dur;
        const x1 = f.x1 * T;
        const y1 = f.y1 * T;
        const x2 = f.x2 * T;
        const y2 = f.y2 * T;
        if (f.k === 12) {
          fxG.moveTo(x1, y1).lineTo(x2, y2).stroke({ width: 3.2, color: 0x38bdf8, alpha: a });
          fxG.circle(x2, y2, (0.3 + (f.t / dur) * 1.65) * T).fill({ color: 0x38bdf8, alpha: a * 0.25 }).stroke({ width: 1.8, color: 0xbae6fd, alpha: a });
          keep.push(f);
          continue;
        }
        const isSniper = f.k === 7;
        const isSoldier = f.k === 3;
        if (f.t < 0.065) {
          const fa = 1 - f.t / 0.065;
          fxG.circle(x1, y1, (isSniper ? 6.5 : isSoldier ? 3.5 : 5.2) * fa).fill({ color: isSniper ? 0x9cf2ff : isSoldier ? 0x9ce8ff : 0xffdf70, alpha: fa * 0.9 });
          fxG.circle(x1, y1, (isSoldier ? 1.8 : 2.6) * fa).fill({ color: 0xffffff, alpha: fa });
        }
        const head = isSniper ? 1 : Math.min(1, f.t / 0.06 + 0.35);
        const tail = isSniper ? 0 : Math.max(0, head - 0.55);
        const sx = x1 + (x2 - x1) * tail;
        const sy = y1 + (y2 - y1) * tail;
        const ex = x1 + (x2 - x1) * head;
        const ey = y1 + (y2 - y1) * head;
        fxG.moveTo(sx, sy).lineTo(ex, ey).stroke({ width: isSniper ? 3.2 : isSoldier ? 1.8 : 2.5, color: isSniper ? 0x56dcff : isSoldier ? 0x5ec6e8 : 0xffb84a, alpha: a * 0.72 });
        fxG.moveTo(sx, sy).lineTo(ex, ey).stroke({ width: isSniper ? 1.4 : 1.1, color: isSniper ? 0xffffff : isSoldier ? 0xe6f9ff : 0xfff6cf, alpha: a });
        if (head > 0.85) {
          fxG.circle(x2, y2, (isSniper ? 5.0 : 3.2) * a).fill({ color: isSniper ? 0x9cf2ff : 0xffe49a, alpha: a * 0.9 });
          fxG.circle(x2, y2, (isSniper ? 8.0 : 5.0) * (1 - a)).stroke({ width: 1.2, color: isSniper ? 0x56dcff : 0xd9534f, alpha: a * 0.7 });
        }
      } else if (f.k === 4) {
        const dur = 0.22;
        if (f.t > dur) continue;
        const a = 1 - f.t / dur;
        const x1 = f.x1 * T, y1 = f.y1 * T, x2 = f.x2 * T, y2 = f.y2 * T;
        const mx = (x1 + x2) * 0.5 + (Math.sin(f.t * 90 + x1) * 5);
        const my = (y1 + y2) * 0.5 + (Math.cos(f.t * 90 + y2) * 5);
        fxG.moveTo(x1, y1).lineTo(mx, my).lineTo(x2, y2).stroke({ width: 3.4, color: 0x3ec8ff, alpha: a * 0.55 });
        fxG.moveTo(x1, y1).lineTo(mx, my).lineTo(x2, y2).stroke({ width: 1.5, color: 0xe6fbff, alpha: a });
        fxG.circle(x2, y2, 4.5 * a).fill({ color: 0x9cf2ff, alpha: a * 0.85 });
      } else if (f.k === 5) {
        const dur = 0.28;
        if (f.t > dur) continue;
        const p = f.t / dur;
        const gx = (f.x1 + (f.x2 - f.x1) * p) * T;
        const gy = (f.y1 + (f.y2 - f.y1) * p) * T - Math.sin(p * Math.PI) * 0.8 * T;
        fxG.circle(gx, gy, 3.8).fill({ color: 0x76ff4a, alpha: 0.9 });
        fxG.circle(gx, gy, 2.0).fill({ color: 0xdfffc4, alpha: 1 });
        if (p > 0.85) {
          fxG.circle(f.x2 * T, f.y2 * T, (p - 0.85) * 45).stroke({ width: 2, color: 0x76ff4a, alpha: (1 - p) * 6 });
        }
      } else if (f.k === 6) {
        const dur = 0.45;
        if (f.t > dur) continue;
        const p = f.t / dur;
        const a = 1 - p;
        const cx = f.x1 * T, cy = f.y1 * T;
        fxG.circle(cx, cy, (0.5 + p * 2.1) * T).fill({ color: 0x9d4edd, alpha: a * 0.32 });
        fxG.circle(cx, cy, (0.3 + p * 2.3) * T).stroke({ width: 2.8, color: 0x80ff5a, alpha: a * 0.85 });
      } else if (f.k === 8) {
        // Flamethrower searing cone
        const dur = 0.2;
        if (f.t > dur) continue;
        const p = f.t / dur;
        const a = 1 - p;
        const x1 = f.x1 * T, y1 = f.y1 * T, x2 = f.x2 * T, y2 = f.y2 * T;
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const dist = Math.hypot(x2 - x1, y2 - y1) * (0.45 + 0.55 * p);
        const spread = 0.42;
        const lx = x1 + Math.cos(ang - spread) * dist;
        const ly = y1 + Math.sin(ang - spread) * dist;
        const rx = x1 + Math.cos(ang + spread) * dist;
        const ry = y1 + Math.sin(ang + spread) * dist;
        fxG.poly([x1, y1, lx, ly, rx, ry]).fill({ color: 0xff5a1f, alpha: a * 0.45 });
        const mx = x1 + Math.cos(ang) * dist * 0.72;
        const my = y1 + Math.sin(ang) * dist * 0.72;
        fxG.moveTo(x1, y1).lineTo(mx, my).stroke({ width: 6 * a, color: 0xffd25a, alpha: a * 0.75 });
      } else if (f.k === 9) {
        // Landmine explosive blast
        const dur = 0.42;
        if (f.t > dur) continue;
        const p = f.t / dur;
        const a = 1 - p;
        const cx = f.x1 * T, cy = f.y1 * T;
        fxG.circle(cx, cy, (0.4 + p * 2.2) * T).fill({ color: 0xff6e2e, alpha: a * 0.42 });
        fxG.circle(cx, cy, (0.2 + p * 2.4) * T).stroke({ width: 3.2, color: 0xffe484, alpha: a * 0.9 });
      } else if (f.k === 10) {
        // Hero Shockwave golden kinetic ring
        const dur = 0.48;
        if (f.t > dur) continue;
        const p = f.t / dur;
        const a = 1 - p;
        const cx = f.x1 * T, cy = f.y1 * T;
        fxG.circle(cx, cy, (0.5 + p * 4.2) * T).fill({ color: 0xffc84a, alpha: a * 0.22 });
        fxG.circle(cx, cy, (0.3 + p * 4.3) * T).stroke({ width: 4.0, color: 0xfff0a8, alpha: a * 0.95 });
      } else if (f.k === 11) {
        // Hero Rally Cry aura wave
        const dur = 0.55;
        if (f.t > dur) continue;
        const p = f.t / dur;
        const a = 1 - p;
        const cx = f.x1 * T, cy = f.y1 * T;
        fxG.circle(cx, cy, (0.4 + p * 3.8) * T).stroke({ width: 3.2, color: 0x5ec6e8, alpha: a * 0.85 });
        fxG.circle(cx, cy, (0.2 + p * 2.4) * T).stroke({ width: 2.2, color: 0xffe484, alpha: a * 0.9 });
      } else {
        const flight = 0.3;
        const blast = 0.5;
        if (f.t > flight + blast) continue;
        const x1 = f.x1 * T;
        const y1 = f.y1 * T;
        const x2 = f.x2 * T;
        const y2 = f.y2 * T;
        if (f.t < flight) {
          const p = f.t / flight;
          if (f.t < 0.08) {
            const ma = 1 - f.t / 0.08;
            fxG.circle(x1, y1, 7 * ma).fill({ color: 0xffb84a, alpha: ma * 0.85 });
          }
          const gx = x1 + (x2 - x1) * p;
          const gy = y1 + (y2 - y1) * p;
          const arc = Math.sin(p * Math.PI) * 2.2 * T;
          fxG.ellipse(gx, gy, 3, 1.8).fill({ color: 0x000000, alpha: 0.35 });
          const pt = Math.max(0, p - 0.14);
          const tx = x1 + (x2 - x1) * pt;
          const ty = y1 + (y2 - y1) * pt - Math.sin(pt * Math.PI) * 2.2 * T;
          fxG.moveTo(tx, ty).lineTo(gx, gy - arc).stroke({ width: 2.2, color: 0xffc46b, alpha: 0.65 });
          fxG.circle(gx, gy - arc, 3.2).fill({ color: 0x2a2622, alpha: 1 });
          fxG.circle(gx, gy - arc, 2.0).fill({ color: 0xffdf82, alpha: 0.95 });
        } else {
          if (!f.impacted) {
            f.impacted = true;
            shake = Math.min(6, shake + 2.4);
            decals.push({ k: 2, x: x2, y: y2, r: (0.7 + Math.random() * 0.45) * T });
            decalsDirty = true;
          }
          const p = (f.t - flight) / blast;
          const a = 1 - p;
          fxG.circle(x2, y2, (0.55 + p * 1.25) * T).fill({ color: 0x26221c, alpha: a * 0.38 });
          if (p < 0.45) {
            const fp = 1 - p / 0.45;
            fxG.circle(x2, y2, (0.3 + p * 1.9) * T).fill({ color: 0xff8c2b, alpha: fp * 0.7 });
            fxG.circle(x2, y2, (0.2 + p * 0.95) * T).fill({ color: 0xfff0b0, alpha: fp * 0.95 });
          }
          fxG.circle(x2, y2, (0.35 + p * 1.55) * T).stroke({ width: 2 * a, color: 0xffc870, alpha: a * 0.85 });
        }
      }
      keep.push(f);
    }
    fx = keep;

    const bKeep: Burst[] = [];
    for (const b of bursts) {
      b.t += realDt;
      if (b.t >= b.max) continue;
      const p = b.t / b.max;
      const a = 1 - p;
      if (b.ring) {
        fxG.circle(b.x, b.y, b.r * (0.4 + p * 1.1)).stroke({ width: 2.5 * a, color: b.color, alpha: a });
      } else {
        fxG.circle(b.x, b.y, b.r * (0.5 + p * 0.8)).fill({ color: b.color, alpha: a * 0.35 });
      }
      bKeep.push(b);
    }
    bursts = bKeep;
  }

  // ---------- tactical minimap ----------
  const mm = $<HTMLCanvasElement>('minimap');
  const mmCtx = mm.getContext('2d')!;
  const mmScaleX = mm.width / W;
  const mmScaleY = mm.height / H;

  function drawMinimap() {
    const terr = sim.terrain();
    const vis = sim.vis();
    mmCtx.fillStyle = '#0c0f09';
    mmCtx.fillRect(0, 0, mm.width, mm.height);

    // Terrain & fog
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const v = stressMode ? 2 : vis[i];
        if (v === 0) continue;
        const k = terr[i];
        mmCtx.fillStyle =
          k === 2 ? '#1c404d' : k === 3 ? '#5a574f' : k === 1 ? '#22361c' : v === 2 ? '#3f4b2f' : '#262d1d';
        mmCtx.fillRect(x * mmScaleX, y * mmScaleY, mmScaleX + 0.4, mmScaleY + 0.4);
      }
    }

    // Visible zombies (sampled for speed when 20k)
    const z = sim.zombies();
    const step = z.n > 2000 ? Math.ceil(z.n / 1500) : 1;
    mmCtx.fillStyle = '#d9534f';
    for (let i = 0; i < z.n; i += step) {
      const tx = z.x[i] | 0;
      const ty = z.y[i] | 0;
      if (stressMode || (tx >= 0 && ty >= 0 && tx < W && ty < H && vis[ty * W + tx] === 2)) {
        mmCtx.fillRect(z.x[i] * mmScaleX, z.y[i] * mmScaleY, 2, 2);
      }
    }

    // Colony buildings
    const b = sim.buildings();
    for (let i = 0; i < b.length; i += 8) {
      const s = bldTiles(b[i]);
      mmCtx.fillStyle = b[i] === B.HQ ? '#ffd166' : b[i] === B.WALL ? '#b4b0a4' : '#e0a84a';
      mmCtx.fillRect(b[i + 1] * mmScaleX, b[i + 2] * mmScaleY, s * mmScaleX + 0.6, s * mmScaleY + 0.6);
    }

    // Soldiers
    const sol = sim.soldiers();
    mmCtx.fillStyle = '#5ec6e8';
    for (let i = 0; i < sol.n; i++) {
      mmCtx.fillRect(sol.x[i] * mmScaleX - 1, sol.y[i] * mmScaleY - 1, 2.5, 2.5);
    }

    // Incoming wave directional warning pulse
    const st = sim.stats();
    const mask = st[S.waveDirs] | 0;
    if (st[S.waveIn] >= 0 && mask > 0) {
      const pulse = 0.45 + Math.sin(animTime * 6) * 0.45;
      mmCtx.fillStyle = `rgba(235, 86, 74, ${pulse.toFixed(2)})`;
      if (mask & 1) mmCtx.fillRect(mm.width * 0.25, 0, mm.width * 0.5, 4);
      if (mask & 2) mmCtx.fillRect(mm.width - 4, mm.height * 0.25, 4, mm.height * 0.5);
      if (mask & 4) mmCtx.fillRect(mm.width * 0.25, mm.height - 4, mm.width * 0.5, 4);
      if (mask & 8) mmCtx.fillRect(0, mm.height * 0.25, 4, mm.height * 0.5);
    }

    // Camera viewport rectangle
    const vx = (-camX / zoom / T) * mmScaleX;
    const vy = (-camY / zoom / T) * mmScaleY;
    const vw = (app.screen.width / zoom / T) * mmScaleX;
    const vh = (app.screen.height / zoom / T) * mmScaleY;
    mmCtx.strokeStyle = 'rgba(240, 230, 208, 0.78)';
    mmCtx.lineWidth = 1;
    mmCtx.strokeRect(vx, vy, vw, vh);
  }

  mm.addEventListener('pointerdown', (e) => {
    const r = mm.getBoundingClientRect();
    const tx = ((e.clientX - r.left) / r.width) * W;
    const ty = ((e.clientY - r.top) / r.height) * H;
    centerOn(tx, ty);
  });

  // ---------- inspect / upgrade / repair bar ----------
  function findBuildingAt(tx: number, ty: number): { kind: number; x: number; y: number; hp: number; max: number; level: number; build: number } | null {
    const b = sim.buildings();
    for (let i = 0; i < b.length; i += 8) {
      const kind = b[i];
      const bx = b[i + 1];
      const by = b[i + 2];
      const sz = bldTiles(kind);
      if (tx >= bx && tx < bx + sz && ty >= by && ty < by + sz) {
        return { kind, x: bx, y: by, hp: b[i + 3], max: b[i + 4], level: Math.min(3, Math.max(1, b[i + 5] | 0)), build: b[i + 7] };
      }
    }
    return null;
  }

  function refreshInspect() {
    const box = $('inspect');
    if (selectedSoldier !== null) {
      const sol = sim.soldiers();
      if (selectedSoldier >= sol.n) {
        selectedSoldier = null;
      } else {
        const unitKindName = (k: number) => (k === 3 ? 'Heavy Titan' : k === 2 ? 'Hero Commandant' : k === 1 ? 'Sniper' : 'Ranger');
        const label =
          selectedSoldier === -1
            ? `All Squad (${sol.n} units)`
            : selectedSoldier === -2
              ? `Squad (${selectedGroup.size} selected)`
              : selectedSoldier <= -10
                ? `All ${unitKindName(-10 - selectedSoldier)}s`
                : unitKindName(sol.kind[selectedSoldier]);
        box.innerHTML = `
          <span><b>${label}</b> \u00b7 Tap ground to move or Watchtower to garrison</span>
          <span class="acts">
            ${selectedSoldier !== -1 ? `<button class="upg" data-a="all">Select All</button>` : ''}
            <button data-a="done">Done</button>
          </span>`;
        box.classList.add('show');
        box.querySelector<HTMLButtonElement>('[data-a=all]')?.addEventListener('click', () => {
          selectedSoldier = -1;
          refreshInspect();
        });
        box.querySelector<HTMLButtonElement>('[data-a=done]')?.addEventListener('click', () => {
          selectedSoldier = null;
          selectedGroup.clear();
          refreshInspect();
        });
        return;
      }
    }
    if (!inspectTile) {
      box.classList.remove('show');
      return;
    }
    const b = findBuildingAt(inspectTile[0], inspectTile[1]);
    if (!b) {
      inspectTile = null;
      box.classList.remove('show');
      return;
    }
    const names = BNAMES[b.kind] ?? ['Building', 'Building', 'Building'];
    const name = names[b.level - 1] ?? names[0];
    if (b.build < -0.5) {
      box.innerHTML = `
        <span><b style="color:#95f268">Infected ${name}</b> \u00b7 Nest (${Math.ceil(b.hp)} HP) \u00b7 Spawns zombies until purged</span>
        <span class="acts">
          <button class="del" data-a="purge">Attack with Squad</button>
        </span>`;
      box.classList.add('show');
      box.querySelector<HTMLButtonElement>('[data-a=purge]')?.addEventListener('click', () => {
        const sz = bldTiles(b.kind);
        sim.ex.set_rally(b.x + sz * 0.5, b.y + sz * 0.5);
        toast('Squad ordered to purge Infected Nest!');
      });
      return;
    }
    const upgCost = sim.ex.upg_cost(b.kind, b.level);
    const canUpg = b.level < 3 && upgCost > 0;
    const nextName = b.level < 3 ? names[b.level] : '';
    const damaged = b.hp < b.max - 0.5;
    const underAttack = sim.ex.under_attack_at(b.x, b.y) === 1;
    let garCount = 0;
    if (b.kind === B.TOWER) {
      const sol = sim.soldiers();
      for (let i = 0; i < sol.n; i++) {
        if (sol.garrison[i] >= 0 && Math.floor(sol.x[i]) === b.x && Math.floor(sol.y[i]) === b.y) garCount++;
      }
    }
    const isTurret = b.kind === B.TOWER || b.kind === B.MORTAR || b.kind === B.TESLA || b.kind === B.FLAME;
    const tmode = isTurret ? sim.ex.get_target_mode(b.x, b.y) : 0;
    const isMarket = b.kind === B.MARKET;
    const isBarracks = b.kind === B.BARRACKS;
    const sawWood = b.kind === B.SAWMILL ? sim.ex.sawmill_wood_at(b.x, b.y) : -1;
    const constructing = b.build < 1.0;
    const hqLv = Math.round(sim.stats()[S.hqLevel]);
    const needsHq = b.kind !== B.HQ && b.level < 3 && hqLv < b.level + 1;
    const upgLabel = needsHq ? `Need HQ Lv${b.level + 1}` : `${nextName} (${upgCost}w)`;
    box.innerHTML = `
      <span><b>${name}</b> Lv${b.level} \u00b7 ${constructing ? `Constructing ${Math.round(b.build * 100)}%` : `${Math.ceil(b.hp)}/${Math.ceil(b.max)} HP`}${b.kind === B.TOWER ? ` \u00b7 Garrison ${garCount}/2` : ''}${b.kind === B.SAWMILL && !constructing ? (sawWood > 0.5 ? ` \u00b7 Forest ${Math.ceil(sawWood)}w` : ' \u00b7 Depleted (no trees)') : ''}${underAttack ? ' \u00b7 Under attack!' : ''}</span>
      <span class="acts">
        ${!constructing && isBarracks ? `<button class="upg" data-a="tr0">+Ranger (15w)</button><button class="upg" data-a="tr1" ${hqLv < 2 ? 'disabled' : ''}>${hqLv < 2 ? 'Sniper (HQ2)' : '+Sniper (30w)'}</button><button class="upg" data-a="tr3" ${hqLv < 3 ? 'disabled' : ''}>${hqLv < 3 ? 'Titan (HQ3)' : '+Titan (45w 25s)'}</button>` : ''}
        ${!constructing && isTurret ? `<button data-a="tmode">Aim: ${tmode === 1 ? 'Strongest' : 'Nearest'}</button>` : ''}
        ${!constructing && isMarket ? `<button data-a="trade0">30w\u219220s</button><button data-a="trade1">20s\u219235w</button>` : ''}
        ${garCount > 0 ? `<button data-a="ungar">Ungarrison</button>` : ''}
        ${!constructing && canUpg ? `<button class="upg" data-a="upg" ${needsHq ? 'disabled' : ''}>${upgLabel}</button>` : ''}
        ${!constructing && damaged ? `<button data-a="rep" ${underAttack ? 'disabled' : ''}>${underAttack ? 'In combat' : 'Repair'}</button>` : ''}
        ${b.kind !== B.HQ ? `<button class="del" data-a="del" ${underAttack ? 'disabled' : ''}>Demolish</button>` : ''}
      </span>`;
    box.classList.add('show');
    for (const [attr, fn, label] of [
      ['tr0', () => sim.ex.train_soldier(), 'Ranger'],
      ['tr1', () => sim.ex.train_sniper(), 'Sniper'],
      ['tr3', () => sim.ex.train_titan(), 'Heavy Titan'],
    ] as const) {
      box.querySelector<HTMLButtonElement>(`[data-a=${attr}]`)?.addEventListener('click', () => {
        sfx.unlock();
        const r = fn();
        if (r === 0) {
          sfx.upgrade();
          if (attr === 'tr3') unlockAch('titan');
          toast(`${label} queued at Barracks!`);
          updateHud();
        } else toast(ERRORS[r] ?? 'Cannot train');
      });
    }
    box.querySelector<HTMLButtonElement>('[data-a=tmode]')?.addEventListener('click', () => {
      sfx.unlock();
      const nm = sim.ex.toggle_target_mode(b.x, b.y);
      sfx.place();
      toast(`Targeting: ${nm === 1 ? 'Strongest / Bosses first' : 'Nearest threat'}`);
      refreshInspect();
    });
    box.querySelector<HTMLButtonElement>('[data-a=trade0]')?.addEventListener('click', () => {
      sfx.unlock();
      const r = sim.ex.trade_resources(0);
      if (r === 0) { sfx.trade(); toast('Traded 30 Wood \u2192 +20 Stone'); updateHud(); }
      else toast(ERRORS[r] ?? 'Cannot trade');
    });
    box.querySelector<HTMLButtonElement>('[data-a=trade1]')?.addEventListener('click', () => {
      sfx.unlock();
      const r = sim.ex.trade_resources(1);
      if (r === 0) { sfx.trade(); toast('Traded 20 Stone \u2192 +35 Wood'); updateHud(); }
      else toast(ERRORS[r] ?? 'Cannot trade');
    });
    box.querySelector<HTMLButtonElement>('[data-a=ungar]')?.addEventListener('click', () => {
      sfx.unlock();
      const n = sim.ex.ungarrison_at(b.x, b.y);
      if (n > 0) {
        sfx.place();
        toast(`Ungarrisoned ${n} unit${n > 1 ? 's' : ''}`);
        refreshInspect();
      }
    });
    box.querySelector<HTMLButtonElement>('[data-a=upg]')?.addEventListener('click', () => {
      sfx.unlock();
      const r = sim.ex.upgrade_at(b.x, b.y);
      if (r === 0) {
        sfx.upgrade();
        const sz = b.kind === B.HQ ? 1 : 0.5;
        spawnBurst(b.x + sz, b.y + sz, 0xffd166, sz * T * 1.8, true);
        refreshInspect();
        updateHud();
      } else toast(ERRORS[r] ?? 'Can\u2019t upgrade');
    });
    box.querySelector<HTMLButtonElement>('[data-a=rep]')?.addEventListener('click', () => {
      sfx.unlock();
      const r = sim.ex.repair_at(b.x, b.y);
      if (r === 0) {
        sfx.place();
        spawnBurst(b.x + 0.5, b.y + 0.5, 0x7ad45a, T * 0.9, true);
        refreshInspect();
        updateHud();
      } else toast(ERRORS[r] ?? 'Can\u2019t repair');
    });
    box.querySelector<HTMLButtonElement>('[data-a=del]')?.addEventListener('click', () => {
      const r = sim.ex.demolish(b.x, b.y);
      if (r === 0) {
        inspectTile = null;
        refreshInspect();
        updateHud();
      } else toast(ERRORS[r] ?? 'Can\u2019t demolish');
    });
  }

  // ---------- HUD & categorized toolbar ----------
  const toolEls = new Map<number, HTMLButtonElement>();
  const lockEls = new Map<number, HTMLSpanElement>();
  for (const t of TOOLS) {
    const el = document.createElement('button');
    el.className = 'tool';
    el.dataset.cat = t.cat;
    if (t.id > 0 && bldTiles(t.id) === 2) {
      const st = document.createElement('span');
      st.className = 'size-tag';
      st.textContent = '2\u00d72';
      el.appendChild(st);
    }
    const lt = document.createElement('span');
    lt.className = 'lock-tag';
    lt.style.display = 'none';
    el.appendChild(lt);
    lockEls.set(t.id, lt);
    el.appendChild(buildToolIcon(t.id));
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = t.name;
    const c = document.createElement('span');
    c.className = 'c';
    c.textContent = t.costLabel ?? `${sim.ex.binfo(t.id, BF.cost)} wood`;
    el.append(n, c);
    el.onclick = () => {
      sfx.unlock();
      if (t.id === TOOL_SOLDIER || t.id === TOOL_SNIPER || t.id === TOOL_TITAN) {
        const isTi = t.id === TOOL_TITAN;
        const isSn = t.id === TOOL_SNIPER;
        const r = isTi ? sim.ex.train_titan() : isSn ? sim.ex.train_sniper() : sim.ex.train_soldier();
        if (r === 0) {
          sfx.upgrade();
          if (isTi) unlockAch('titan');
          toast(`${isTi ? 'Heavy Titan' : isSn ? 'Sniper' : 'Ranger'} queued at Barracks!`);
          updateHud();
        } else toast(ERRORS[r] ?? 'Cannot train');
        return;
      }
      selectTool(tool === t.id ? null : t.id);
    };
    $('toolbar').appendChild(el);
    toolEls.set(t.id, el);
  }
  function setCategory(cat: ToolCat) {
    document.querySelectorAll<HTMLButtonElement>('#cat-tabs .cat-tab').forEach((b) => {
      b.classList.toggle('on', b.dataset.cat === cat);
    });
    for (const t of TOOLS) {
      const el = toolEls.get(t.id)!;
      el.style.display = t.cat === cat ? '' : 'none';
    }
  }
  document.querySelectorAll<HTMLButtonElement>('#cat-tabs .cat-tab').forEach((b) => {
    b.onclick = () => {
      sfx.unlock();
      setCategory((b.dataset.cat as ToolCat) || 'colony');
    };
  });
  setCategory('colony');
  function selectTool(id: number | null) {
    tool = id;
    if (id !== null) {
      inspectTile = null;
      selectedSoldier = id === TOOL_RALLY ? -1 : null;
      refreshInspect();
    }
    for (const [tid, el] of toolEls) el.classList.toggle('sel', tid === id);
    const hint = $('hint');
    const t = TOOLS.find((x) => x.id === id);
    hint.classList.toggle('show', !!t);
    if (t) hint.innerHTML = `<b>${t.name}</b> \u2014 ${t.desc}`;
  }

  $('btn-speed').onclick = () => {
    speed = speed === 1 ? 2 : speed === 2 ? 0 : 1;
    $('btn-speed').textContent = speed === 0 ? '\u275a\u275a' : `${speed}x`;
    $('btn-speed').classList.toggle('paused', speed === 0);
    if (speed === 0) toast('Tactical Pause \u2014 you can still build, upgrade & rally');
  };
  $('btn-wave').onclick = () => {
    sfx.unlock();
    const bonus = sim.ex.call_wave_early();
    if (bonus > 0) {
      sfx.waveHorn();
      toast(`Wave called early! +${bonus} wood`, true);
      updateHud();
    }
  };
  $('btn-tech').onclick = () => {
    sfx.unlock();
    if (running) showTechModal();
  };
  $('btn-shock').onclick = () => {
    sfx.unlock();
    const r = sim.ex.hero_shockwave();
    if (r === 0) {
      shake = Math.min(7, shake + 3);
      updateHud();
    } else toast(r === 2 ? 'Hero is down \u2014 respawning' : 'Shockwave recharging');
  };
  $('btn-cry').onclick = () => {
    sfx.unlock();
    const r = sim.ex.hero_rally_cry();
    if (r === 0) {
      toast('Rally Cry! +60% fire rate for 8s', true);
      updateHud();
    } else toast(r === 2 ? 'Hero is down \u2014 respawning' : 'Rally Cry recharging');
  };
  const STANCES = ['Chase', 'Hold', 'Patrol'];
  $('btn-stance').onclick = () => {
    sfx.unlock();
    stance = (stance + 1) % 3;
    sim.ex.set_stance(stance);
    $('btn-stance').textContent = STANCES[stance];
    toast(`Squad stance: ${STANCES[stance]}`);
  };
  const autoPauseBtn = $('btn-autopause');
  autoPauseBtn.classList.toggle('on', autoPauseOnBreach);
  autoPauseBtn.onclick = () => {
    sfx.unlock();
    autoPauseOnBreach = !autoPauseOnBreach;
    autoPauseBtn.classList.toggle('on', autoPauseOnBreach);
    try { localStorage.setItem('hordefall_autopause', autoPauseOnBreach ? '1' : '0'); } catch { /* ignore */ }
    toast(autoPauseOnBreach ? 'Auto-pause on breach: ON' : 'Auto-pause on breach: OFF');
  };
  const boxBtn = $('btn-box');
  boxBtn.onclick = () => {
    sfx.unlock();
    boxSelectMode = !boxSelectMode;
    if (boxSelectMode) selectTool(null);
    boxBtn.classList.toggle('on', boxSelectMode);
    toast(boxSelectMode ? 'Box Select: drag over units to select a squad' : 'Box Select: OFF');
  };
  const bgmBtn = $('btn-bgm');
  bgmBtn.classList.toggle('muted', sfx.musicMuted);
  bgmBtn.textContent = sfx.musicMuted ? 'No BGM' : 'BGM';
  bgmBtn.onclick = () => {
    sfx.unlock();
    const on = sfx.toggleMusic();
    bgmBtn.classList.toggle('muted', !on);
    bgmBtn.textContent = on ? 'BGM' : 'No BGM';
  };
  $('btn-mute').onclick = () => {
    sfx.muted = !sfx.muted;
    $('btn-mute').classList.toggle('muted', sfx.muted);
    $('btn-mute').textContent = sfx.muted ? 'Mute' : 'SFX';
    if (sfx.muted) sfx.setMusicState(false, 0, 0);
  };
  $('btn-menu').onclick = () => {
    if (!running) return;
    saveRun();
    running = false;
    showStart();
  };
  $('btn-repair').onclick = () => {
    sfx.unlock();
    const n = sim.ex.repair_all();
    if (n > 0) {
      sfx.place();
      toast(`Repaired ${n} building${n > 1 ? 's' : ''}`);
    } else toast('Not enough wood to repair');
  };

  let hudTimer = 0;
  let saveTimer = 0;
  function updateHud() {
    const s = sim.stats();
    const wZ = s[S.waveZombies];
    const hasBoss = sim.bosses().length > 0;
    const bgmInt: 0 | 1 | 2 = hasBoss || wZ >= 60 ? 2 : wZ > 0 ? 1 : 0;
    sfx.setMusicState(running && speed > 0 && s[S.state] === 0, bgmInt, currentLevel === 5 ? skirmishBiome : currentLevel);
    $('r-wood').textContent = String(Math.floor(s[S.wood]));
    $('r-rate').textContent = `+${s[S.woodRate].toFixed(1)}/s`;
    $('r-stone').textContent = String(Math.floor(s[S.stone]));
    $('r-srate').textContent = `+${s[S.stoneRate].toFixed(1)}/s`;
    const pair = (id: string, u: number, c: number) => {
      const el = $(id);
      el.textContent = `${u}/${c}`;
      el.parentElement!.classList.toggle('bad', u > c);
    };
    pair('r-workers', s[S.workersUsed], s[S.workersCap]);
    pair('r-food', s[S.foodUsed], s[S.foodCap]);
    pair('r-power', s[S.powerUsed], s[S.powerCap]);
    $('r-day').textContent = currentLevel === ENDLESS ? `Day ${s[S.day]} \u00b7 Endless` : `Day ${s[S.day]}/${s[S.finalDay]}`;
    $('r-dayfill').style.width = currentLevel === ENDLESS ? `${(s[S.dayFrac] * 100).toFixed(1)}%` : `${(((s[S.day] - 1 + s[S.dayFrac]) / s[S.finalDay]) * 100).toFixed(1)}%`;
    const wave = $('r-wave');
    if (s[S.waveIn] >= 0) {
      const sec = Math.ceil(s[S.waveIn]);
      const mm = Math.floor(sec / 60);
      const ss = String(sec % 60).padStart(2, '0');
      const final = currentLevel !== ENDLESS && s[S.waveIndex] === s[S.waveCount] - 1;
      wave.textContent = `${final ? 'Final horde' : 'Wave'} in ${mm}:${ss} \u00b7 ${s[S.waveSize]} from ${dirText(s[S.waveDirs])}`;
      wave.classList.toggle('soon', sec <= 10);
    } else {
      wave.textContent = `Survive! ${s[S.waveZombies]} horde left`;
      wave.classList.add('soon');
    }
    const waveBtn = $('btn-wave');
    const canCall = !stressMode && running && s[S.waveIn] > 3;
    waveBtn.classList.toggle('hide', !canCall);
    if (canCall) {
      const bonus = Math.round(Math.min(45, Math.max(8, s[S.waveIn] * 0.6)));
      waveBtn.textContent = `Call +${bonus}w`;
    }
    $('r-zeds').textContent = String(s[S.zombies]);
    const dmg = s[S.damaged] | 0;
    const repBtn = $('btn-repair');
    repBtn.classList.toggle('hide', dmg === 0);
    if (dmg > 0) repBtn.textContent = `Fix ${dmg}`;
    const hqLv = Math.round(s[S.hqLevel]);
    const bArr = sim.buildings();
    let hasBarracks = false;
    for (let i = 0; i < bArr.length; i += 8) {
      if (bArr[i] === B.BARRACKS && bArr[i + 7] >= 1.0) { hasBarracks = true; break; }
    }
    for (const t of TOOLS) {
      const el = toolEls.get(t.id)!;
      const lt = lockEls.get(t.id)!;
      const req = t.reqHq ?? 1;
      const isUnit = t.id === TOOL_SOLDIER || t.id === TOOL_SNIPER || t.id === TOOL_TITAN;
      let lockText = '';
      if (hqLv < req) lockText = `HQ${req}`;
      else if (isUnit && !hasBarracks) lockText = 'Barracks';
      el.classList.toggle('locked', !!lockText);
      lt.style.display = lockText ? '' : 'none';
      if (lockText) lt.textContent = lockText;
      if (t.id > 0) el.classList.toggle('poor', s[S.wood] < sim.ex.binfo(t.id, BF.cost));
      else if (t.id === TOOL_SOLDIER) el.classList.toggle('poor', s[S.wood] < 15);
      else if (t.id === TOOL_SNIPER) el.classList.toggle('poor', s[S.wood] < 30);
      else if (t.id === TOOL_TITAN) el.classList.toggle('poor', s[S.wood] < 45 || s[S.stone] < 25);
    }
    const tp = $('train-pill');
    const tq = Math.round(s[S.trainQ]);
    tp.classList.toggle('hide', tq <= 0);
    if (tq > 0) {
      const tk = Math.round(s[S.trainKind]);
      const uname = tk === 3 ? 'Titan' : tk === 1 ? 'Sniper' : 'Ranger';
      tp.textContent = `Training ${uname} ${Math.round(s[S.trainProg] * 100)}%${tq > 1 ? ` (+${tq - 1})` : ''}`;
    }
    if (s[S.kills] >= 1) unlockAch('blood');
    const heroAlive = sim.soldiers().kind.includes(2);
    $('hero-bar').classList.toggle('hide', !running || stressMode);
    const shock = $('btn-shock');
    const cry = $('btn-cry');
    const cd1 = s[S.heroCd1];
    const cd2 = s[S.heroCd2];
    shock.textContent = !heroAlive ? 'Hero down' : cd1 > 0 ? `Blast ${Math.ceil(cd1)}s` : 'Blast';
    cry.textContent = !heroAlive ? '\u2014' : s[S.rallyBuff] > 0 ? `Rally! ${Math.ceil(s[S.rallyBuff])}s` : cd2 > 0 ? `Cry ${Math.ceil(cd2)}s` : 'Rally Cry';
    shock.classList.toggle('cd', !heroAlive || cd1 > 0);
    cry.classList.toggle('cd', !heroAlive || (cd2 > 0 && s[S.rallyBuff] <= 0));
    cry.classList.toggle('buff', s[S.rallyBuff] > 0);
    if (inspectTile) refreshInspect();
  }

  function checkEvents() {
    const s = sim.stats();
    const wi = s[S.waveIndex];
    if (wi > lastWaveIndex) {
      lastWaveIndex = wi;
      const final = currentLevel !== ENDLESS && wi === s[S.waveCount];
      sfx.waveHorn();
      toast(final ? 'The final horde is here!' : `Wave ${wi} has arrived!`, true);
      const ef = $('edge-flash');
      ef.classList.add('on');
      setTimeout(() => ef.classList.remove('on'), 900);
    }
    if (s[S.breaches] > lastBreaches) {
      lastBreaches = s[S.breaches];
      sfx.breach();
      shake = Math.min(7, shake + 3.5);
      const ef = $('edge-flash');
      ef.classList.add('on');
      setTimeout(() => ef.classList.remove('on'), 450);
      if (autoPauseOnBreach && speed > 0) {
        speed = 0;
        $('btn-speed').textContent = '\u275a\u275a';
        $('btn-speed').classList.add('paused');
        toast('Breach! Auto-paused \u2014 tap \u275a\u275a to resume', true);
      }
    }
    const showWaveArrows = running && !stressMode && ((s[S.waveIn] >= 0 && s[S.waveIn] <= 12) || s[S.waveZombies] > 0);
    const wd = s[S.waveDirs] | 0;
    $('wa-n').classList.toggle('show', showWaveArrows && (wd & 1) !== 0);
    $('wa-e').classList.toggle('show', showWaveArrows && (wd & 2) !== 0);
    $('wa-s').classList.toggle('show', showWaveArrows && (wd & 4) !== 0);
    $('wa-w').classList.toggle('show', showWaveArrows && (wd & 8) !== 0);
    if (s[S.waveIn] >= 0 && s[S.waveIn] <= 10 && warnedWave !== wi) {
      warnedWave = wi;
      toast(`${s[S.waveSize]} zombies coming from the ${dirText(s[S.waveDirs])} in 10s`, true);
    }
    if (s[S.state] !== 0 && !endShown) {
      endShown = true;
      showEnd(s[S.state] === 2);
    }
  }

  // ---------- overlays (Campaign, Armory/Tech, End) ----------
  const overlay = $('overlay');
  function showTechModal() {
    const prevSpeed = speed;
    speed = 0;
    const render = () => {
      const wood = Math.floor(sim.stats()[S.wood]);
      const rows = TECHS.map((t) => {
        const lv = sim.ex.tech_level(t.id);
        const cost = sim.ex.tech_cost(t.id);
        const maxed = lv >= 3;
        return `<div class="tech-row">
          <div><b>${t.name}</b> <span class="lv">Lv${lv}/3</span><div class="tdesc">${t.desc}</div></div>
          <button class="tech-upg" data-id="${t.id}" ${maxed || wood < cost ? 'disabled' : ''}>${maxed ? 'MAX' : `${cost}w`}</button>
        </div>`;
      }).join('');
      overlay.innerHTML = `
        <div class="panel">
          <h2>Colony Armory</h2>
          <p>Permanent colony-wide upgrades for this mission. Available wood: <b>${wood}</b></p>
          <div class="tech-list">${rows}</div>
          <button class="primary" data-a="close">Resume</button>
        </div>`;
      overlay.classList.add('show');
      overlay.querySelectorAll<HTMLButtonElement>('.tech-upg').forEach((btn) => {
        btn.onclick = () => {
          const r = sim.ex.upgrade_tech(Number(btn.dataset.id));
          if (r === 0) {
            sfx.upgrade();
            toast('Colony tech upgraded!');
            updateHud();
            render();
          } else toast(ERRORS[r] ?? 'Not enough wood');
        };
      });
      overlay.querySelector<HTMLButtonElement>('[data-a=close]')!.onclick = () => {
        overlay.classList.remove('show');
        speed = prevSpeed;
        $('btn-speed').textContent = speed === 0 ? '\u275a\u275a' : `${speed}x`;
      };
    };
    render();
  }

  function saveRun() {
    if (!running || stressMode || sim.stats()[S.state] !== 0) return;
    const s = sim.stats();
    const b = sim.buildings();
    const blds: number[] = [];
    const bldBuilds: number[] = [];
    for (let i = 0; i < b.length; i += 8) {
      blds.push(b[i], b[i + 5], b[i + 1], b[i + 2], Math.round(b[i + 3]));
      bldBuilds.push(Number(b[i + 7].toFixed(2)));
    }
    const sol = sim.soldiers();
    const units: number[] = [];
    for (let i = 0; i < sol.n; i++) {
      units.push(Number(sol.x[i].toFixed(2)), Number(sol.y[i].toFixed(2)), sol.kind[i]);
    }
    const terr = sim.terrain();
    const stumps: number[] = [];
    for (let ty = 0; ty < H; ty++) {
      for (let tx = 0; tx < W; tx++) {
        if (terr[ty * W + tx] === 4) stumps.push(tx, ty);
      }
    }
    const tqLen = sim.ex.train_q_len();
    const trainQ = tqLen > 0 ? Array.from(sim.u8(sim.ex.train_q_ptr(), tqLen)) : [];
    const data: SaveData = {
      level: currentLevel,
      seed: sim.ex.get_seed(),
      time: Number(s[S.time].toFixed(1)),
      wood: Math.floor(s[S.wood]),
      stone: Math.floor(s[S.stone]),
      nextWave: s[S.waveIndex] | 0,
      kills: s[S.kills] | 0,
      breaches: s[S.breaches] | 0,
      tech: [0, 1, 2, 3].map((id) => sim.ex.tech_level(id)),
      blds,
      bldBuilds,
      units,
      stumps,
      poiMask: sim.ex.poi_claimed_mask(),
      trainQ,
      savedAt: Date.now(),
    };
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch { /* ignore */ }
  }

  function resumeSave(sv: SaveData) {
    newGame(0, sv.level, sv.seed);
    sim.ex.clear_blds_for_load();
    if (Array.isArray(sv.stumps)) {
      for (let i = 0; i + 1 < sv.stumps.length; i += 2) {
        sim.ex.set_stump(sv.stumps[i], sv.stumps[i + 1]);
      }
    }
    for (let i = 0; i < sv.blds.length; i += 5) {
      sim.ex.place_saved_bld(sv.blds[i], sv.blds[i + 1], sv.blds[i + 2], sv.blds[i + 3], sv.blds[i + 4]);
      const bp = sv.bldBuilds?.[i / 5];
      if (typeof bp === 'number' && bp < 1.0) {
        sim.ex.set_bld_build(sv.blds[i + 2], sv.blds[i + 3], bp);
      }
    }
    for (let i = 0; i < sv.units.length; i += 3) {
      sim.ex.spawn_saved_soldier(sv.units[i], sv.units[i + 1], sv.units[i + 2]);
    }
    sim.ex.restore_state(sv.time, sv.wood, sv.nextWave, sv.kills, sv.breaches, sv.tech[0] || 0, sv.tech[1] || 0, sv.tech[2] || 0, sv.tech[3] || 0);
    if (typeof sv.stone === 'number') sim.ex.set_stone(sv.stone);
    if (typeof sv.poiMask === 'number') {
      for (let i = 0; i < 32; i++) {
        if (sv.poiMask & (1 << i)) sim.ex.mark_poi_claimed(i);
      }
    }
    if (Array.isArray(sv.trainQ)) {
      for (const k of sv.trainQ) sim.ex.push_train_q(k);
    }
    builtVersion = overlayVersion = lastTerrainVer = -1;
    lastWaveIndex = sv.nextWave;
    lastBreaches = sv.breaches;
    updateFog();
    updateHud();
    toast(`Resumed Day ${sim.stats()[S.day]}!`);
  }

  function showStart() {
    const stars = loadStars();
    const sv = loadSave();
    const best = loadBest();
    const svLabel = sv ? `${sv.level === ENDLESS ? 'Endless' : LEVELS[sv.level]?.name ?? 'Colony'} \u00b7 Day ${Math.floor(sv.time / 24) + 1}` : '';
    const cards = LEVELS.map((lv, i) => {
      const unlocked = i === 0 || stars[i - 1] > 0;
      const st = stars[i];
      const starStr = '\u2605'.repeat(st) + '\u2606'.repeat(3 - st);
      return `<button class="lvl-card ${unlocked ? '' : 'locked'}" data-lvl="${lv.id}">
        <span class="lvl-top"><b>${i + 1}. ${lv.name}</b><span class="lvl-biome">${lv.biome} \u00b7 ${lv.days}d</span></span>
        <span class="lvl-sub"><span>${lv.note}</span><span class="lvl-stars">${unlocked ? starStr : 'Locked'}</span></span>
      </button>`;
    }).join('');
    const achs = loadAchs();
    const achHtml = ACHS.map((a) => `<span class="ach-pill ${achs[a.id] ? 'got' : ''}">${achs[a.id] ? '\u2605 ' : ''}${a.name}</span>`).join('');
    overlay.innerHTML = `
      <div class="panel campaign-panel">
        <h1>Hordefall</h1>
        <p>Scout fog-of-war caches, mine Stone for Heavy Titans, level Veterans &amp; survive the horde.</p>
        ${sv ? `<button class="resume-btn" data-a="resume">Resume Saved Run (${svLabel})</button>` : ''}
        <div class="diff-row">
          <button class="diff-btn ${difficulty === 0 ? 'on' : ''}" data-diff="0">Easy</button>
          <button class="diff-btn ${difficulty === 1 ? 'on' : ''}" data-diff="1">Normal</button>
          <button class="diff-btn ${difficulty === 2 ? 'on' : ''}" data-diff="2">Brutal</button>
        </div>
        <div class="lvl-list">${cards}</div>
        <button class="daily-btn" data-a="daily">Daily Challenge (#${dailySeed()})</button>
        <div class="row2">
          <button class="secondary" data-a="perks">Commander Perks</button>
          <button class="secondary" data-a="custom">Custom Skirmish</button>
        </div>
        <button class="endless-btn" data-a="endless">Endless Survival${best > 0 ? ` \u00b7 Best: Day ${best}` : ' \u00b7 Infinite Waves'}</button>
        <div class="row2">
          <button class="secondary" data-a="s5000">Stress 5k</button>
          <button class="secondary" data-a="s10000">Stress 10k</button>
          <button class="secondary" data-a="s20000">Stress 20k</button>
        </div>
        <div class="ach-row">${achHtml}</div>
      </div>`;
    overlay.classList.add('show');
    overlay.querySelectorAll<HTMLButtonElement>('.diff-btn').forEach((b) => {
      b.onclick = () => {
        difficulty = Number(b.dataset.diff);
        showStart();
      };
    });
    overlay.querySelector<HTMLButtonElement>('[data-a=daily]')?.addEventListener('click', () => {
      sfx.unlock();
      clearSave();
      activeMutators = 0;
      newGame(0, 2, dailySeed());
      toast(`Daily Challenge #${dailySeed()} started!`, true);
    });
    overlay.querySelector<HTMLButtonElement>('[data-a=perks]')?.addEventListener('click', showPerksModal);
    overlay.querySelector<HTMLButtonElement>('[data-a=custom]')?.addEventListener('click', showSkirmishModal);
    overlay.querySelector<HTMLButtonElement>('[data-a=resume]')?.addEventListener('click', () => {
      sfx.unlock();
      if (sv) resumeSave(sv);
    });
    overlay.querySelector<HTMLButtonElement>('[data-a=endless]')?.addEventListener('click', () => {
      sfx.unlock();
      clearSave();
      newGame(0, ENDLESS);
    });
    overlay.querySelectorAll<HTMLButtonElement>('.lvl-card').forEach((b) => {
      b.onclick = () => {
        sfx.unlock();
        clearSave();
        newGame(0, Number(b.dataset.lvl));
      };
    });
    overlay.querySelectorAll<HTMLButtonElement>('button[data-a^="s"]').forEach((b) => {
      b.onclick = () => {
        sfx.unlock();
        newGame(Number(b.dataset.a!.slice(1)), 4);
      };
    });
  }
  function showEnd(won: boolean) {
    clearSave();
    const s = sim.stats();
    const isEndless = currentLevel === ENDLESS;
    if (isEndless && s[S.day] > loadBest()) {
      try { localStorage.setItem(BEST_KEY, String(s[S.day] | 0)); } catch { /* ignore */ }
    }
    const lv = LEVELS[currentLevel] ?? LEVELS[0];
    let earned = 0;
    if (won && !stressMode && !isEndless) {
      earned = s[S.breaches] === 0 ? 3 : s[S.breaches] <= 3 ? 2 : 1;
      saveStar(currentLevel, earned);
      if (s[S.breaches] === 0) unlockAch('unbreached');
      if (difficulty === 2) unlockAch('brutal');
    }
    const nextLvl = !isEndless && currentLevel < LEVELS.length - 1 ? currentLevel + 1 : null;
    overlay.innerHTML = `
      <div class="panel">
        <h2>${won ? `${lv.name} Cleared!` : isEndless ? `Endless: Day ${s[S.day]}` : `Fell on day ${s[S.day]}`}</h2>
        <p>${won ? `${'\u2605'.repeat(earned)}${'\u2606'.repeat(3 - earned)} \u00b7 Every wave held.` : isEndless ? `Best record: Day ${loadBest()}.` : 'The horde broke through to the command center.'}</p>
        <div class="stats">
          <div>Zombies killed<b>${s[S.kills]}</b></div>
          <div>Breaches<b>${s[S.breaches]}</b></div>
        </div>
        <div class="aar-grid">
          <div class="aar-card"><small>Turret Damage</small><b>${Math.round(s[S.dmgTowers]).toLocaleString()}</b></div>
          <div class="aar-card"><small>Squad Damage</small><b>${Math.round(s[S.dmgSquad]).toLocaleString()}</b></div>
          <div class="aar-card"><small>Hero &amp; Mines</small><b>${Math.round(s[S.dmgSpecial]).toLocaleString()}</b></div>
          <div class="aar-card"><small>Peak Horde</small><b>${Math.round(s[S.peakZombies]).toLocaleString()}</b></div>
          <div class="aar-card"><small>POIs Looted</small><b>${Math.round(s[S.poisClaimed])}</b></div>
          <div class="aar-card"><small>Airdrops Claimed</small><b>${Math.round(s[S.airdropsClaimed])}</b></div>
        </div>
        ${won && nextLvl !== null ? `<button class="primary" data-a="next">Next: ${LEVELS[nextLvl].name}</button>` : ''}
        <button class="${won && nextLvl !== null ? 'secondary' : 'primary'}" data-a="again">Play again</button>
        <button class="secondary" data-a="menu">Campaign menu</button>
      </div>`;
    overlay.classList.add('show');
    overlay.querySelector<HTMLButtonElement>('[data-a=next]')?.addEventListener('click', () => newGame(0, nextLvl!));
    overlay.querySelector<HTMLButtonElement>('[data-a=again]')!.onclick = () => newGame(stressMode ? 10000 : 0, currentLevel);
    overlay.querySelector<HTMLButtonElement>('[data-a=menu]')!.onclick = showStart;
  }

  function showPerksModal() {
    const budget = perkBudget();
    let mask = loadPerks();
    const countBits = (m: number) => PERKS.filter((p) => (m & p.bit) !== 0).length;
    const render = () => {
      const used = countBits(mask);
      overlay.innerHTML = `
        <div class="panel campaign-panel">
          <h2>Commander Perks</h2>
          <p>Active slots: <b>${used}/${budget}</b> (earn Stars &amp; Badges to unlock up to 4 slots).</p>
          ${PERKS.map((p) => `<button class="perk-btn ${(mask & p.bit) ? 'on' : ''}" data-bit="${p.bit}"><span><b>${p.name}</b><small>${p.desc}</small></span><span>${(mask & p.bit) ? 'ON' : 'OFF'}</span></button>`).join('')}
          <button class="primary" data-a="back">Done</button>
        </div>`;
      overlay.classList.add('show');
      overlay.querySelectorAll<HTMLButtonElement>('[data-bit]').forEach((b) => {
        b.onclick = () => {
          const bit = Number(b.dataset.bit);
          if (mask & bit) mask &= ~bit;
          else if (countBits(mask) < budget) mask |= bit;
          else toast(`Max ${budget} active perks right now`);
          savePerks(mask);
          render();
        };
      });
      overlay.querySelector<HTMLButtonElement>('[data-a=back]')!.onclick = showStart;
    };
    render();
  }

  function showSkirmishModal() {
    const render = () => {
      overlay.innerHTML = `
        <div class="panel campaign-panel">
          <h2>Custom Skirmish</h2>
          <p>Pick any biome and stack Mutators for custom runs.</p>
          <div class="diff-row">${LEVELS.map((l) => `<button class="diff-btn ${skirmishBiome === l.id ? 'on' : ''}" data-bio="${l.id}">${l.biome}</button>`).join('')}</div>
          ${MUTATORS.map((m) => `<button class="perk-btn ${(activeMutators & m.bit) ? 'on' : ''}" data-mut="${m.bit}"><span><b>${m.name}</b><small>${m.desc}</small></span><span>${(activeMutators & m.bit) ? 'ON' : 'OFF'}</span></button>`).join('')}
          <button class="primary" data-a="go">Launch Skirmish</button>
          <button class="secondary" data-a="back">Back</button>
        </div>`;
      overlay.classList.add('show');
      overlay.querySelectorAll<HTMLButtonElement>('[data-bio]').forEach((b) => {
        b.onclick = () => { skirmishBiome = Number(b.dataset.bio); render(); };
      });
      overlay.querySelectorAll<HTMLButtonElement>('[data-mut]').forEach((b) => {
        b.onclick = () => { activeMutators ^= Number(b.dataset.mut); render(); };
      });
      overlay.querySelector<HTMLButtonElement>('[data-a=go]')!.onclick = () => {
        sfx.unlock();
        clearSave();
        newGame(0, skirmishBiome);
      };
      overlay.querySelector<HTMLButtonElement>('[data-a=back]')!.onclick = showStart;
    };
    render();
  }

  function newGame(stress: number, levelId = 0, forcedSeed?: number) {
    currentLevel = levelId;
    const seed = forcedSeed ?? ((Math.random() * 2 ** 31) >>> 0);
    sim.ex.init_level(levelId, seed);
    sim.ex.set_difficulty(difficulty);
    sim.ex.set_stance(stance);
    sim.ex.set_perks(loadPerks());
    sim.ex.set_mutators(activeMutators);
    stressMode = stress > 0;
    if (stressMode) {
      sim.ex.set_sandbox(1);
      for (let y = -12; y <= 12; y++) {
        for (let x = -12; x <= 12; x++) {
          const r = Math.max(Math.abs(x), Math.abs(y));
          const tx = W / 2 - 1 + x;
          const ty = H / 2 - 1 + y;
          if (r === 11) {
            sim.ex.try_place(B.WALL, tx, ty);
            if ((x + y) % 2 === 0) sim.ex.upgrade_at(tx, ty);
          } else if (r === 9 && (x + y) % 2 === 0) {
            sim.ex.try_place(B.TOWER, tx, ty);
            if ((x + y) % 4 === 0) sim.ex.upgrade_at(tx, ty);
          } else if (r === 6 && (x + y) % 3 === 0) {
            sim.ex.try_place(B.MORTAR, tx, ty);
          }
        }
      }
      sim.ex.spawn_stress(stress);
    }
    builtVersion = overlayVersion = lastTerrainVer = -1;
    lastWaveIndex = 0;
    lastBreaches = 0;
    warnedWave = -1;
    endShown = false;
    inspectTile = null;
    selectedSoldier = null;
    fx = [];
    smokes = [];
    decals = [];
    decalG.clear();
    civG.clear();
    acc = 0;
    speed = 1;
    $('btn-speed').textContent = '1x';
    $('btn-speed').classList.remove('paused');
    refreshInspect();
    selectTool(null);
    drawTerrain();
    updateFog();
    zoom = Math.max(minZoom(), Math.min(3, app.screen.width / (18 * T)));
    centerOn(W / 2, H / 2);
    overlay.classList.remove('show');
    running = true;
    if (stressMode) toast(`Stress test: ${stress.toLocaleString()} zombies`);
    else if (!forcedSeed && !localStorage.getItem(TIPS_KEY)) {
      try { localStorage.setItem(TIPS_KEY, '1'); } catch { /* ignore */ }
      toast('Tip: Tap Blast/Cry for Hero abilities & Tech for Armory upgrades!');
    }
    saveRun();
  }

  // ---------- input ----------
  const pointers = new Map<number, { x: number; y: number }>();
  let gesture: { sx: number; sy: number; moved: boolean; lastTile: [number, number] | null; boxing: boolean } | null = null;
  let pinch: { d: number; z: number; mx: number; my: number } | null = null;
  const canvas = app.canvas;

  function findSoldierNear(wx: number, wy: number): number | null {
    const sol = sim.soldiers();
    let best: number | null = null;
    let bd = 0.95 * 0.95;
    for (let i = 0; i < sol.n; i++) {
      if (sol.garrison[i] >= 0) continue;
      const d2 = (sol.x[i] - wx) ** 2 + (sol.y[i] - wy) ** 2;
      if (d2 < bd) {
        bd = d2;
        best = i;
      }
    }
    return best;
  }

  function place(x: number, y: number, quiet = false, wx = x + 0.5, wy = y + 0.5) {
    if (!running) return;
    sfx.unlock();
    if (tool === null) {
      const hitUnit = findSoldierNear(wx, wy);
      if (hitUnit !== null) {
        const now = performance.now();
        const k = sim.soldiers().kind[hitUnit];
        if (now - lastUnitTapTime < 420 && lastUnitTapKind === k && selectedSoldier === hitUnit) {
          selectedSoldier = -10 - k;
          lastUnitTapTime = 0;
          inspectTile = null;
          sfx.place();
          refreshInspect();
          return;
        }
        if (selectedSoldier !== hitUnit) {
          selectedSoldier = hitUnit;
          lastUnitTapTime = now;
          lastUnitTapKind = k;
          inspectTile = null;
          sfx.place();
          refreshInspect();
          return;
        }
      }
      if (selectedSoldier !== null) {
        let r = 2;
        if (selectedSoldier === -2) {
          const sol = sim.soldiers();
          for (const i of selectedGroup) {
            if (i < sol.n && sol.garrison[i] < 0) {
              const cr = sim.ex.command_soldier(i, wx, wy);
              if (cr === 10 || cr === 0) r = cr;
              else if (r === 2) r = cr;
            }
          }
        } else if (selectedSoldier <= -10) {
          const wantK = -10 - selectedSoldier;
          const sol = sim.soldiers();
          for (let i = 0; i < sol.n; i++) {
            if (sol.kind[i] === wantK && sol.garrison[i] < 0) {
              const cr = sim.ex.command_soldier(i, wx, wy);
              if (cr === 10 || cr === 0) r = cr;
              else if (r === 2) r = cr;
            }
          }
        } else {
          r = sim.ex.command_soldier(selectedSoldier, wx, wy);
        }
        if (r === 10) {
          sfx.upgrade();
          spawnBurst(x + 0.5, y + 0.5, 0x5ec6e8, T * 1.1, true);
          toast('Moving to garrison Watchtower (+35% range & +25% fire rate)...', true);
          if (selectedSoldier >= 0) selectedSoldier = null;
          refreshInspect();
        } else if (r === 11) {
          toast('Watchtower full (max 2 units)');
        } else if (r === 0) {
          sfx.place();
          spawnBurst(wx, wy, 0x5ec6e8, T * 0.6, false);
        } else {
          toast('Can\u2019t move there');
        }
        return;
      }
      const b = findBuildingAt(x, y);
      inspectTile = b ? [b.x, b.y] : null;
      refreshInspect();
      return;
    }
    if (tool === TOOL_RALLY) {
      const r = sim.ex.command_soldier(-1, wx, wy);
      if (r === 10) {
        sfx.upgrade();
        spawnBurst(x + 0.5, y + 0.5, 0x5ec6e8, T * 1.1, true);
        toast('Moving to garrison Watchtower (+35% range & +25% fire rate)...', true);
      } else if (r === 11) {
        toast('Watchtower full (max 2 units)');
      } else if (r === 0) {
        sfx.place();
        spawnBurst(wx, wy, 0x5ec6e8, T * 0.7, false);
        toast('Squad moving to rally point');
      } else if (!quiet) toast('Can\u2019t rally there');
      return;
    }
    const r = tool === DEMOLISH ? sim.ex.demolish(x, y) : sim.ex.try_place(tool, x, y);
    if (r === 0) {
      if (!quiet) sfx.place();
      spawnBurst(x + 0.5, y + 0.5, tool === DEMOLISH ? 0xe0564a : 0xdcc8a0, T * 0.75, false);
      updateHud();
    } else if (!quiet) {
      toast(ERRORS[r] ?? 'Can\u2019t do that');
    }
  }
  function paintLine(a: [number, number], b: [number, number]) {
    let [x0, y0] = a;
    const [x1, y1] = b;
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      place(x0, y0, true);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  const painting = () => tool === B.WALL || tool === DEMOLISH;

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!running) return;
    if (tool !== null) {
      selectTool(null);
      return;
    }
    if (selectedSoldier !== null) {
      const wx = (e.clientX - camX) / zoom / T;
      const wy = (e.clientY - camY) / zoom / T;
      const tx = Math.floor(wx);
      const ty = Math.floor(wy);
      place(tx, ty, false, wx, wy);
    }
  });

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    panVx = 0;
    panVy = 0;
    if (pointers.size === 1) {
      const boxing = (boxSelectMode || e.shiftKey) && tool === null;
      gesture = { sx: e.clientX, sy: e.clientY, moved: false, lastTile: null, boxing };
      if (!boxing && painting()) gesture.lastTile = screenToTile(e.clientX, e.clientY);
    } else if (pointers.size === 2) {
      gesture = null;
      selBoxEl.classList.add('hide');
      const [p, q] = [...pointers.values()];
      pinch = { d: Math.hypot(p.x - q.x, p.y - q.y), z: zoom, mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2 };
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') hoverTile = screenToTile(e.clientX, e.clientY);
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);
    if (pinch && pointers.size === 2) {
      const [p, q] = [...pointers.values()];
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      const mx = (p.x + q.x) / 2;
      const my = (p.y + q.y) / 2;
      camX += mx - pinch.mx;
      camY += my - pinch.my;
      pinch.mx = mx;
      pinch.my = my;
      zoomAt(mx, my, (pinch.z * d) / pinch.d);
      return;
    }
    if (!gesture) return;
    if (!gesture.moved && Math.hypot(cur.x - gesture.sx, cur.y - gesture.sy) > 8) {
      gesture.moved = true;
      if (gesture.lastTile) place(...gesture.lastTile, true);
    }
    if (!gesture.moved) return;
    if (gesture.boxing) {
      const x1 = Math.min(gesture.sx, cur.x);
      const y1 = Math.min(gesture.sy, cur.y);
      const w = Math.abs(cur.x - gesture.sx);
      const h = Math.abs(cur.y - gesture.sy);
      selBoxEl.style.left = `${x1}px`;
      selBoxEl.style.top = `${y1}px`;
      selBoxEl.style.width = `${w}px`;
      selBoxEl.style.height = `${h}px`;
      selBoxEl.classList.remove('hide');
      return;
    }
    if (gesture.lastTile) {
      const t = screenToTile(cur.x, cur.y);
      if (t[0] !== gesture.lastTile[0] || t[1] !== gesture.lastTile[1]) {
        paintLine(gesture.lastTile, t);
        gesture.lastTile = t;
      }
    } else {
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      camX += dx;
      camY += dy;
      panVx = dx * 0.65;
      panVy = dy * 0.65;
      clampCam();
    }
  });
  const end = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (gesture && gesture.boxing && gesture.moved && e.type === 'pointerup') {
      selBoxEl.classList.add('hide');
      const wx1 = (Math.min(gesture.sx, e.clientX) - camX) / (T * zoom);
      const wy1 = (Math.min(gesture.sy, e.clientY) - camY) / (T * zoom);
      const wx2 = (Math.max(gesture.sx, e.clientX) - camX) / (T * zoom);
      const wy2 = (Math.max(gesture.sy, e.clientY) - camY) / (T * zoom);
      const sol = sim.soldiers();
      selectedGroup.clear();
      for (let i = 0; i < sol.n; i++) {
        if (sol.garrison[i] >= 0) continue;
        if (sol.x[i] >= wx1 && sol.x[i] <= wx2 && sol.y[i] >= wy1 && sol.y[i] <= wy2) {
          selectedGroup.add(i);
        }
      }
      if (selectedGroup.size > 0) {
        selectedSoldier = -2;
        inspectTile = null;
        sfx.place();
        toast(`Selected ${selectedGroup.size} unit${selectedGroup.size > 1 ? 's' : ''}`);
        refreshInspect();
      } else {
        toast('No units in box');
      }
      if (boxSelectMode) {
        boxSelectMode = false;
        boxBtn.classList.remove('on');
      }
    } else if (gesture && !gesture.moved && e.type === 'pointerup') {
      selBoxEl.classList.add('hide');
      const wx = (e.clientX - camX) / (T * zoom);
      const wy = (e.clientY - camY) / (T * zoom);
      place(Math.floor(wx), Math.floor(wy), false, wx, wy);
    } else {
      selBoxEl.classList.add('hide');
    }
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) gesture = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', () => (hoverTile = null));
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, zoom * Math.exp(-e.deltaY * 0.0015));
    },
    { passive: false },
  );
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      selectTool(null);
      inspectTile = null;
      refreshInspect();
    }
    const n = Number(e.key);
    if (n >= 1 && n <= TOOLS.length) selectTool(TOOLS[n - 1].id);
    if (e.key === ' ') $('btn-speed').click();
  });
  window.addEventListener('resize', () => setTimeout(clampCam, 0));
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  // ---------- loop ----------
  let simMs = 0;
  let fpsAcc = 0;
  let fpsFrames = 0;
  let fps = 0;
  let fogTimer = 0;
  let mmTimer = 0;

  app.ticker.add((tk) => {
    const dtMs = Math.min(tk.deltaMS, 250);
    const dt = dtMs / 1000;
    animTime += dt * (speed || 0.25);
    if (pointers.size === 0 && (Math.abs(panVx) > 0.2 || Math.abs(panVy) > 0.2)) {
      camX += panVx;
      camY += panVy;
      panVx *= 0.86;
      panVy *= 0.86;
      clampCam();
    }

    if (running) {
      acc += dtMs * speed;
      let steps = 0;
      const t0 = performance.now();
      while (acc >= STEP_MS && steps < 8) {
        sim.ex.step();
        collectShots();
        acc -= STEP_MS;
        steps++;
      }
      if (steps) simMs = simMs * 0.9 + ((performance.now() - t0) / steps) * 0.1;
      if (acc > STEP_MS * 8) acc = 0;
      checkEvents();
    }

    // Subtle day/dusk/night atmosphere cycle
    const df = sim.stats()[S.dayFrac];
    const night = Math.max(0, Math.sin((df - 0.35) * Math.PI * 2));
    dayTint.alpha = stressMode ? 0 : night * 0.24;
    dayTint.visible = dayTint.alpha > 0.005;
    fogSprite.visible = !stressMode;

    // Camera shake decay
    if (shake > 0.05) {
      shake *= Math.pow(0.02, dt);
      world.x = camX + (Math.random() - 0.5) * shake * 2;
      world.y = camY + (Math.random() - 0.5) * shake * 2;
    } else {
      shake = 0;
      world.x = camX;
      world.y = camY;
    }

    const alpha = speed === 0 ? 1 : Math.min(acc / STEP_MS, 1);
    const curTerrVer = sim.stats()[S.terrainVer] | 0;
    if (curTerrVer !== lastTerrainVer) {
      lastTerrainVer = curTerrVer;
      drawTerrain();
    }
    drawBuildings();
    drawOverlay();
    drawDecals();
    drawBars();
    syncZombies(alpha);
    syncSoldiers(alpha);
    drawPois();
    drawCivs();
    drawWeather(dt * (speed || 0.25));
    animateTurretsAndSmoke(dt * (speed || 0));
    drawFx(dt * (speed || 0), dt);
    updateDmgNums(dt);
    drawGhost();
    if (running && speed > 0 && sim.stats()[S.zombies] > 0) {
      ambientTimer -= dt;
      if (ambientTimer <= 0) {
        ambientTimer = 14 + Math.random() * 10;
        sfx.ambientGroan();
      }
    }

    fogTimer += dtMs;
    if (fogTimer > 200) {
      fogTimer = 0;
      updateFog();
    }
    mmTimer += dtMs;
    if (mmTimer > 180) {
      mmTimer = 0;
      drawMinimap();
    }
    fpsAcc += dtMs;
    fpsFrames++;
    if (fpsAcc >= 500) {
      fps = (fpsFrames * 1000) / fpsAcc;
      fpsAcc = fpsFrames = 0;
      $('perf').textContent = `${fps.toFixed(0)} fps \u00b7 sim ${simMs.toFixed(2)} ms`;
    }
    hudTimer += dtMs;
    if (hudTimer > 150) {
      hudTimer = 0;
      updateHud();
    }
    saveTimer += dtMs;
    if (saveTimer > 5000) {
      saveTimer = 0;
      saveRun();
    }
  });

  (window as unknown as { __hordefall: unknown }).__hordefall = {
    sim,
    tileToScreen: (tx: number, ty: number) => [camX + (tx + 0.5) * T * zoom, camY + (ty + 0.5) * T * zoom],
  };

  sim.ex.init(1);
  drawTerrain();
  updateFog();
  zoom = Math.max(minZoom(), Math.min(3, app.screen.width / (18 * T)));
  centerOn(W / 2, H / 2);
  updateHud();
  drawMinimap();
  const params = new URLSearchParams(location.search);
  if (params.has('stress')) newGame(Number(params.get('stress')) || 10000);
  else if (params.has('play')) newGame(0);
  else showStart();
}

main().catch((err) => {
  document.body.innerHTML = `<pre style="color:#e0564a;padding:16px;white-space:pre-wrap">Failed to start: ${err?.stack ?? err}</pre>`;
});
