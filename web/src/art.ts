import { Rectangle, Texture } from 'pixi.js';

export const B = { HQ: 1, TENT: 2, FARM: 3, SAWMILL: 4, POWER: 5, WALL: 6, TOWER: 7, MORTAR: 8, GATE: 9, TESLA: 10, FLAME: 11, MINE: 12, QUARRY: 13, MARKET: 14, BARRACKS: 15 } as const;
export const TOOL_RALLY = -2;
export const TOOL_SOLDIER = -3;
export const TOOL_SNIPER = -4;
export const TOOL_TITAN = -5;

const S = 32; // terrain pixels per tile
const BS = 64; // building pixels per tile
const PAD = 16; // extra pixels around building sprites for shadow/overhang

function hash2(x: number, y: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(x: number, y: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi + seed * 31, yi + seed * 17);
  const b = hash2(xi + 1 + seed * 31, yi + seed * 17);
  const c = hash2(xi + seed * 31, yi + 1 + seed * 17);
  const d = hash2(xi + 1 + seed * 31, yi + 1 + seed * 17);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x: number, y: number, seed = 0): number {
  return (
    vnoise(x * 0.14, y * 0.14, seed) * 0.55 +
    vnoise(x * 0.34, y * 0.34, seed + 7) * 0.3 +
    vnoise(x * 0.85, y * 0.85, seed + 19) * 0.15
  );
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mkCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Add subtle tactile weathered texture grain to non-transparent pixels of a sprite canvas. */
function weatherSprite(canvas: HTMLCanvasElement, seed: number, strength = 14) {
  const ctx = canvas.getContext('2d')!;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const i = (y * canvas.width + x) * 4;
      if (d[i + 3] < 160) continue;
      const g = (hash2(x + seed * 13, y + seed * 29) - 0.5) * strength;
      d[i] = Math.max(0, Math.min(255, d[i] + g));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + g));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + g * 0.85));
    }
  }
  ctx.putImageData(img, 0, 0);
}

const BIOME_GROUND: [[number, number], [number, number], [number, number]][] = [
  [[38, 66], [46, 71], [30, 44]], // 0: Timber Valley (olive)
  [[32, 54], [48, 72], [44, 62]], // 1: Twin Rivers (wetland)
  [[54, 78], [50, 70], [44, 60]], // 2: Iron Gorge (highland ash)
  [[135, 178], [150, 192], [165, 206]], // 3: Frozen Pass (snow tundra)
  [[54, 76], [36, 48], [32, 40]], // 4: The Deadlands (scorched crimson-ash)
];

/** Generate the full organic terrain canvas and upload as a Pixi Texture. */
export function buildTerrainTexture(terr: Uint8Array, W: number, H: number, biome = 0): Texture {
  const cw = W * S;
  const ch = H * S;
  const [canvas, ctx] = mkCanvas(cw, ch);

  const img = ctx.createImageData(cw, ch);
  const data = img.data;
  const cx = W * 0.5;
  const cy = H * 0.5;
  const pal = BIOME_GROUND[Math.min(4, Math.max(0, biome | 0))];

  for (let py = 0; py < ch; py += 2) {
    const ty = py / S;
    for (let px = 0; px < cw; px += 2) {
      const tx = px / S;
      const n1 = fbm(tx, ty, 3 + biome * 5);
      const n2 = fbm(tx * 1.7 + 11, ty * 1.7 - 7, 11 + biome * 3);
      const grain = (hash2(px, py) - 0.5) * 12;

      let r = lerp(pal[0][0], pal[0][1], n1) + lerp(-6, 12, n2) + grain;
      let g = lerp(pal[1][0], pal[1][1], n1) + lerp(-4, 6, n2) + grain;
      let b = lerp(pal[2][0], pal[2][1], n1) + lerp(-4, 6, n2) + grain * 0.7;

      // Packed-earth courtyard around HQ
      const hd = Math.hypot(tx - cx, ty - cy);
      if (hd < 4.8) {
        const f = Math.max(0, 1 - hd / 4.8);
        const f2 = f * f * 0.65;
        const cr = biome === 3 ? 115 : 84;
        const cg = biome === 3 ? 124 : 73;
        const cb = biome === 3 ? 132 : 53;
        r = lerp(r, cr + grain, f2);
        g = lerp(g, cg + grain, f2);
        b = lerp(b, cb + grain * 0.6, f2);
      }

      const edge = Math.min(tx, ty, W - tx, H - ty);
      if (edge < 4) {
        const ef = 0.7 + (edge / 4) * 0.3;
        r *= ef;
        g *= ef;
        b *= ef;
      }

      const R = Math.max(0, Math.min(255, r | 0));
      const G = Math.max(0, Math.min(255, g | 0));
      const Bv = Math.max(0, Math.min(255, b | 0));

      for (let dy = 0; dy < 2 && py + dy < ch; dy++) {
        for (let dx = 0; dx < 2 && px + dx < cw; dx++) {
          const i = ((py + dy) * cw + (px + dx)) * 4;
          data[i] = R;
          data[i + 1] = G;
          data[i + 2] = Bv;
          data[i + 3] = 255;
        }
      }
    }
  }
  ctx.putImageData(img, 0, 0);

  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? terr[y * W + x] : 0);

  // Grass tufts & pebbles
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (terr[y * W + x] !== 0) continue;
      const h = hash2(x * 3 + 1, y * 5 + 2);
      const px = x * S;
      const py = y * S;
      if (h < 0.32) {
        const gx = px + 6 + hash2(x, y + 99) * 20;
        const gy = py + 8 + hash2(x + 99, y) * 18;
        ctx.strokeStyle = h < 0.16 ? 'rgba(104,118,68,0.45)' : 'rgba(30,38,22,0.48)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(gx - 2.5, gy - 4.5);
        ctx.moveTo(gx, gy);
        ctx.lineTo(gx + 1.5, gy - 5);
        ctx.moveTo(gx, gy);
        ctx.lineTo(gx + 3.5, gy - 3.5);
        ctx.stroke();
      } else if (h > 0.89) {
        const rx = px + 6 + hash2(x + 17, y) * 20;
        const ry = py + 6 + hash2(x, y + 17) * 20;
        ctx.fillStyle = 'rgba(115,108,92,0.42)';
        ctx.beginPath();
        ctx.ellipse(rx, ry, 2.6, 1.8, h * 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Organic shorelines & deep water
  const waterPass = (pad: number, radius: number, color: string) => {
    ctx.fillStyle = color;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (terr[y * W + x] !== 2) continue;
        const n = at(x, y - 1) === 2;
        const s = at(x, y + 1) === 2;
        const w = at(x - 1, y) === 2;
        const e = at(x + 1, y) === 2;
        const rx = x * S - (w ? 0 : pad);
        const ry = y * S - (n ? 0 : pad);
        const rw = S + (w ? 0 : pad) + (e ? 0 : pad);
        const rh = S + (n ? 0 : pad) + (s ? 0 : pad);
        const rTL = !n && !w ? radius : 0;
        const rTR = !n && !e ? radius : 0;
        const rBR = !s && !e ? radius : 0;
        const rBL = !s && !w ? radius : 0;
        ctx.beginPath();
        ctx.roundRect(rx, ry, rw, rh, [rTL, rTR, rBR, rBL]);
        ctx.fill();
      }
    }
  };
  waterPass(4, 14, 'rgba(72,64,46,0.88)');
  waterPass(1, 11, '#2b5562');
  waterPass(-3, 9, '#1b3d4a');
  waterPass(-7, 6, '#132c37');

  ctx.strokeStyle = 'rgba(138,196,208,0.18)';
  ctx.lineWidth = 1.2;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (terr[y * W + x] !== 2) continue;
      if (hash2(x + 41, y + 13) > 0.52) {
        const wx = x * S + 5 + hash2(x, y + 7) * 14;
        const wy = y * S + 8 + hash2(x + 7, y) * 16;
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(wx + 8 + hash2(x * 2, y) * 6, wy);
        ctx.stroke();
      }
    }
  }

  // Faceted rock outcrops
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (terr[y * W + x] !== 3) continue;
      const px = x * S + S * 0.5;
      const py = y * S + S * 0.5;
      const h = hash2(x + 3, y + 9);
      const count = 2 + (h > 0.5 ? 1 : 0);
      for (let k = 0; k < count; k++) {
        const ox = (hash2(x * 7 + k, y) - 0.5) * 12;
        const oy = (hash2(x, y * 7 + k) - 0.5) * 12;
        const rad = 8 + hash2(x + k * 5, y + k * 3) * 6;
        drawBoulder(ctx, px + ox, py + oy, rad, x * 13 + y * 7 + k);
      }
    }
  }

  // Cleared forest stumps (T_STUMP = 4, passable & buildable)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (terr[y * W + x] !== 4) continue;
      const baseX = x * S;
      const baseY = y * S;
      // Subtle cleared earth patch + sawdust flecks
      ctx.fillStyle = 'rgba(74,56,36,0.28)';
      ctx.beginPath();
      ctx.ellipse(baseX + S * 0.5, baseY + S * 0.52, 12, 10, 0, 0, Math.PI * 2);
      ctx.fill();
      const stumps = 2 + (hash2(x + 9, y + 3) > 0.5 ? 1 : 0);
      for (let k = 0; k < stumps; k++) {
        const sx = baseX + 7 + hash2(x * 13 + k, y * 5) * 18;
        const sy = baseY + 7 + hash2(x * 5, y * 13 + k) * 18;
        const r = 3.2 + hash2(x + k * 7, y + k * 3) * 1.6;
        // Shadow
        ctx.fillStyle = 'rgba(10,12,8,0.38)';
        ctx.beginPath();
        ctx.ellipse(sx + 1.8, sy + 2.2, r * 1.15, r * 0.85, 0, 0, Math.PI * 2);
        ctx.fill();
        // Dark bark base
        ctx.fillStyle = '#4e3722';
        ctx.beginPath();
        ctx.ellipse(sx, sy + 1.2, r, r * 0.85, 0, 0, Math.PI * 2);
        ctx.fill();
        // Freshly cut wood top + inner ring
        ctx.fillStyle = '#c9a36b';
        ctx.beginPath();
        ctx.ellipse(sx, sy, r * 0.9, r * 0.72, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#8b6539';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.ellipse(sx, sy, r * 0.48, r * 0.38, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  // Forest shadows then layered pine trees
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (terr[y * W + x] !== 1) continue;
      ctx.fillStyle = 'rgba(12,18,9,0.44)';
      ctx.beginPath();
      ctx.ellipse(x * S + S * 0.5 + 4, y * S + S * 0.5 + 5, 16, 13, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (terr[y * W + x] !== 1) continue;
      const baseX = x * S;
      const baseY = y * S;
      const trees = 3 + (hash2(x + 2, y + 5) > 0.55 ? 1 : 0);
      for (let k = 0; k < trees; k++) {
        const tx = baseX + 5 + hash2(x * 11 + k, y * 3) * 22;
        const ty = baseY + 5 + hash2(x * 3, y * 11 + k) * 22;
        const r = 7.5 + hash2(x + k * 9, y + k * 4) * 4.5;
        drawPine(ctx, tx, ty, r, x * 17 + y * 29 + k);
      }
    }
  }

  return Texture.from(canvas);
}

function drawBoulder(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, seed: number) {
  const pts: [number, number][] = [];
  const sides = 7;
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + hash2(seed, i) * 0.35;
    const rr = r * (0.76 + hash2(i, seed + 5) * 0.32);
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  ctx.fillStyle = 'rgba(8,10,6,0.45)';
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x + 3.5, y + 4) : ctx.lineTo(x + 3.5, y + 4)));
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#56534b';
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#2d2b26';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = '#7e796d';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.15, cy - r * 0.1);
  ctx.lineTo(pts[4][0], pts[4][1]);
  ctx.lineTo(pts[5][0], pts[5][1]);
  ctx.lineTo(pts[6][0], pts[6][1]);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#3d3b35';
  ctx.beginPath();
  ctx.moveTo(cx + r * 0.05, cy + r * 0.05);
  ctx.lineTo(pts[1][0], pts[1][1]);
  ctx.lineTo(pts[2][0], pts[2][1]);
  ctx.lineTo(pts[3][0], pts[3][1]);
  ctx.closePath();
  ctx.fill();
}

function drawPine(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, seed: number) {
  const star = (ox: number, oy: number, rad: number, color: string, spikes: number) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i / (spikes * 2)) * Math.PI * 2 + seed * 0.7;
      const rr = i % 2 === 0 ? rad : rad * 0.56;
      const x = cx + ox + Math.cos(a) * rr;
      const y = cy + oy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  };
  star(2, 2.5, r, 'rgba(10,14,8,0.45)', 7);
  star(0, 0, r, '#1d3019', 7);
  star(-0.8, -1, r * 0.76, '#294322', 7);
  star(-1.5, -1.8, r * 0.45, '#3e5e31', 6);
}

/** Paint a textured 3/4 top-down steampunk building (supports Lv1 and Lv2 variants). */
export function paintBuilding(
  ctx: CanvasRenderingContext2D,
  kind: number,
  wallMask = 0,
  level = 1,
  includeTurret = false,
) {
  const isHQ = kind === B.HQ;
  const w = isHQ ? BS * 2 : BS;
  const h = w;

  const shadow = (x: number, y: number, sw: number, sh: number, r = 5) => {
    ctx.fillStyle = 'rgba(6,8,4,0.48)';
    ctx.beginPath();
    ctx.roundRect(x + 5, y + 6, sw, sh, r);
    ctx.fill();
  };
  // Reusable 2.5D three-quarter extruded building block: angled ground shadow + visible southern wall facade + pitched roof overhang
  const box25D = (
    x: number,
    y: number,
    bw: number,
    bh: number,
    wallH: number,
    roofLight: string,
    roofDark: string,
    wallCol: string,
    trimCol = '#1c1814',
  ) => {
    // Long directional 3D cast shadow (sun from NW -> shadow SE)
    ctx.fillStyle = 'rgba(7,9,5,0.44)';
    ctx.beginPath();
    ctx.moveTo(x + bw, y);
    ctx.lineTo(x + bw + wallH * 0.65, y + wallH * 0.72);
    ctx.lineTo(x + bw + wallH * 0.65, y + bh + wallH * 0.72);
    ctx.lineTo(x + wallH * 0.55, y + bh + wallH * 0.72);
    ctx.lineTo(x, y + bh);
    ctx.closePath();
    ctx.fill();

    // Extruded southern front wall facade
    const roofH = Math.max(8, bh - wallH);
    ctx.fillStyle = wallCol;
    ctx.fillRect(x + 1, y + roofH, bw - 2, wallH);
    // Subtle masonry/timber vertical seams + under-eave cast shadow
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.fillRect(x + 1, y + roofH, bw - 2, Math.max(2.5, wallH * 0.24));
    ctx.strokeStyle = trimCol;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(x + 1, y + roofH, bw - 2, wallH);

    // Pitched 3D roof with overhang
    const ridgeY = y + roofH * 0.45;
    ctx.fillStyle = roofLight;
    ctx.fillRect(x, y, bw, ridgeY - y);
    ctx.fillStyle = roofDark;
    ctx.fillRect(x, ridgeY, bw, y + roofH - ridgeY + 1);
    // Sunlit ridge beam highlight
    ctx.strokeStyle = 'rgba(255,244,210,0.48)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x + 1, ridgeY);
    ctx.lineTo(x + bw - 1, ridgeY);
    ctx.stroke();
    ctx.strokeStyle = trimCol;
    ctx.lineWidth = 1.7;
    ctx.strokeRect(x, y, bw, roofH + 1);
  };

  switch (kind) {
    case B.HQ: {
      shadow(4, 4, w - 8, h - 8, 8);
      ctx.fillStyle = '#4e483d';
      ctx.strokeStyle = '#24201a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(4, 4, w - 8, h - 8, 7);
      ctx.fill();
      ctx.stroke();

      // Courtyard flagstones
      ctx.strokeStyle = 'rgba(255,240,210,0.08)';
      ctx.lineWidth = 1;
      for (let i = 16; i < w - 12; i += 16) {
        ctx.beginPath();
        ctx.moveTo(i, 8);
        ctx.lineTo(i, h - 8);
        ctx.moveTo(8, i);
        ctx.lineTo(w - 8, i);
        ctx.stroke();
      }

      // 2.5D Extruded Corner Bastion Towers
      for (const [bx, by] of [[8, 8], [w - 26, 8], [8, h - 26], [w - 26, h - 26]]) {
        box25D(
          bx,
          by,
          18,
          18,
          7,
          level >= 3 ? '#4c5460' : level === 2 ? '#78746c' : '#857b6c',
          level >= 3 ? '#343a44' : level === 2 ? '#5a5750' : '#665d50',
          level >= 3 ? '#252a32' : '#4a4339',
          level >= 3 ? '#f0be52' : '#221d17',
        );
      }

      // 2.5D Extruded Main Citadel Keep
      box25D(
        18,
        18,
        w - 36,
        h - 32,
        28,
        level >= 3 ? '#3c4452' : level === 2 ? '#4d6680' : '#a85238',
        level >= 3 ? '#262b34' : level === 2 ? '#34475a' : '#7a3825',
        level >= 3 ? '#30343d' : level === 2 ? '#686258' : '#7d705e',
        level >= 3 ? '#f4c856' : '#221b15',
      );

      // Pitched gable crown + roof shingle ribs
      ctx.fillStyle = level >= 3 ? '#363d48' : level === 2 ? '#445b72' : '#964731';
      ctx.beginPath();
      ctx.moveTo(18, 62);
      ctx.lineTo(w / 2, 16);
      ctx.lineTo(w / 2, 74);
      ctx.lineTo(18, 74);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = level >= 3 ? '#232830' : level === 2 ? '#2f4052' : '#6c3222';
      ctx.beginPath();
      ctx.moveTo(w - 18, 62);
      ctx.lineTo(w / 2, 16);
      ctx.lineTo(w / 2, 74);
      ctx.lineTo(w - 18, 74);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(20,10,6,0.25)';
      ctx.lineWidth = 1;
      for (let ry = 28; ry < 72; ry += 9) {
        ctx.beginPath();
        ctx.moveTo(22, ry);
        ctx.lineTo(w - 22, ry);
        ctx.stroke();
      }

      ctx.strokeStyle = level >= 3 ? '#f4c856' : '#d4a14c';
      ctx.lineWidth = level >= 3 ? 3.2 : 2.5;
      ctx.beginPath();
      ctx.moveTo(18, 62);
      ctx.lineTo(w / 2, 16);
      ctx.lineTo(w - 18, 62);
      ctx.stroke();

      // Warm glowing arched doorway & windows
      ctx.fillStyle = '#f8c45c';
      ctx.fillRect(w / 2 - 7, 82, 14, 22);
      ctx.fillStyle = '#ffe9a6';
      ctx.fillRect(w / 2 - 4, 85, 8, 16);
      ctx.strokeStyle = '#2b2218';
      ctx.lineWidth = 2;
      ctx.strokeRect(w / 2 - 7, 82, 14, 22);

      for (const wx of [34, w - 44]) {
        ctx.fillStyle = '#f6bc4e';
        ctx.fillRect(wx, 82, 10, 12);
        ctx.strokeStyle = '#2b2218';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(wx, 82, 10, 12);
      }

      // Smokestack
      ctx.fillStyle = '#383430';
      ctx.beginPath();
      ctx.arc(w - 34, 34, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#9e7a48';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#181614';
      ctx.beginPath();
      ctx.arc(w - 34, 34, 4.5, 0, Math.PI * 2);
      ctx.fill();

      // Flagpole + banner
      ctx.strokeStyle = '#e0b868';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(w / 2, 18);
      ctx.lineTo(w / 2, -6);
      ctx.stroke();
      ctx.fillStyle = '#e8a83e';
      ctx.beginPath();
      ctx.moveTo(w / 2 + 1, -6);
      ctx.lineTo(w / 2 + 22, 0);
      ctx.lineTo(w / 2 + 1, 7);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case B.TENT: {
      if (level >= 3) {
        // Lv3: 2.5D Extruded Stone Manor House
        box25D(4, 5, w - 8, h - 10, 18, '#8a3d30', '#5c261d', '#7c7870', '#f2c15a');
        // Twin stone chimneys
        ctx.fillStyle = '#4c4a46';
        ctx.fillRect(10, 7, 8, 9);
        ctx.fillRect(w - 18, 7, 8, 9);
        ctx.strokeStyle = '#1f1d1a';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(10, 7, 8, 9);
        ctx.strokeRect(w - 18, 7, 8, 9);
        // Three warm glowing manor windows
        for (const wx of [10, w / 2 - 4, w - 18]) {
          ctx.fillStyle = '#ffe082';
          ctx.fillRect(wx, 42, 8, 10);
          ctx.strokeStyle = '#2a2016';
          ctx.lineWidth = 1.4;
          ctx.strokeRect(wx, 42, 8, 10);
        }
      } else if (level >= 2) {
        // Lv2: 2.5D Extruded Timber & Slate Cottage
        box25D(6, 6, w - 12, h - 11, 16, '#566d84', '#384a5c', '#746652', '#241e16');
        // Stone chimney
        ctx.fillStyle = '#5c5852';
        ctx.fillRect(w - 19, 8, 9, 9);
        ctx.strokeStyle = '#24201c';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(w - 19, 8, 9, 9);
        // Glowing cottage windows + front timber door
        for (const wx of [11, w - 20]) {
          ctx.fillStyle = '#ffd573';
          ctx.fillRect(wx, 43, 9, 9);
          ctx.strokeStyle = '#2a2016';
          ctx.lineWidth = 1.4;
          ctx.strokeRect(wx, 43, 9, 9);
        }
        ctx.fillStyle = '#4e351f';
        ctx.fillRect(w / 2 - 4, 44, 8, 11);
      } else {
        // Lv1: 2.5D Extruded Canvas Tent with directional shadow & ridge
        ctx.fillStyle = 'rgba(7,9,5,0.44)';
        ctx.beginPath();
        ctx.moveTo(w - 8, 16);
        ctx.lineTo(w - 1, 26);
        ctx.lineTo(w - 1, 56);
        ctx.lineTo(16, 56);
        ctx.lineTo(8, 49);
        ctx.closePath();
        ctx.fill();

        // Shaded southern tent wall base
        ctx.fillStyle = '#8b744b';
        ctx.fillRect(9, 41, w - 18, 11);
        ctx.strokeStyle = '#2a2015';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(9, 41, w - 18, 11);

        // Pitched A-frame canvas roof
        ctx.fillStyle = '#e5cf9c';
        ctx.beginPath();
        ctx.moveTo(8, 43);
        ctx.lineTo(w / 2, 10);
        ctx.lineTo(w / 2, 43);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#b99d6a';
        ctx.beginPath();
        ctx.moveTo(w - 8, 43);
        ctx.lineTo(w / 2, 10);
        ctx.lineTo(w / 2, 43);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = '#4a3a22';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(8, 43);
        ctx.lineTo(w / 2, 10);
        ctx.lineTo(w - 8, 43);
        ctx.closePath();
        ctx.stroke();

        // Warm lit doorway flap
        ctx.fillStyle = '#f5be54';
        ctx.beginPath();
        ctx.moveTo(w / 2 - 6, 52);
        ctx.lineTo(w / 2, 34);
        ctx.lineTo(w / 2 + 6, 52);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#fff0b8';
        ctx.beginPath();
        ctx.arc(w / 2, 46, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case B.FARM: {
      shadow(3, 4, w - 6, h - 7, 5);
      if (level >= 3) {
        // Lv3: 2.5D Steampunk Glass Greenhouse with extruded stone foundation & arched glass roof
        ctx.fillStyle = '#2b3d30';
        ctx.strokeStyle = '#19221c';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(3, 4, w - 6, h - 7, 5);
        ctx.fill();
        ctx.stroke();
        // Extruded front stone & glass facade
        box25D(6, 6, w - 12, h - 12, 14, '#5fa886', '#3d7c64', '#4d524c', '#1b241f');
        // Lush crops glowing through glass
        for (let i = 0; i < 4; i++) {
          ctx.fillStyle = i % 2 === 0 ? '#8ef066' : '#b7f272';
          ctx.fillRect(10 + i * 11, 10, 7, 26);
        }
        ctx.fillStyle = 'rgba(185,242,255,0.28)';
        ctx.fillRect(6, 6, w - 12, 34);
        // Brass conservatory ribs + glowing glass front windows
        ctx.strokeStyle = '#e5be62';
        ctx.lineWidth = 1.7;
        for (const gx of [18, 32, 46]) {
          ctx.beginPath();
          ctx.moveTo(gx, 6);
          ctx.lineTo(gx, 40);
          ctx.stroke();
        }
        for (const wx of [12, 26, 40]) {
          ctx.fillStyle = '#b4f8c8';
          ctx.fillRect(wx, 44, 10, 8);
          ctx.strokeStyle = '#1f2b22';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(wx, 44, 10, 8);
        }
      } else {
        // Fenced tilled farmland base
        ctx.fillStyle = '#473822';
        ctx.strokeStyle = '#291f12';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(3, 4, w - 6, h - 7, 4);
        ctx.fill();
        ctx.stroke();

        // Terraced 3D golden wheat rows on south & east yard
        for (let i = 0; i < 4; i++) {
          const rx = 7 + i * 12.5;
          ctx.fillStyle = '#332614';
          ctx.fillRect(rx - 1, 32, 9.5, 25);
          ctx.fillStyle = i % 2 === 0 ? '#b2c744' : '#d4bc4c';
          ctx.fillRect(rx, 32, 7.5, 22);
          ctx.fillStyle = '#ede080';
          ctx.fillRect(rx + 1, 33, 2.5, 20);
        }
        // Wooden post-and-rail fence along bottom
        ctx.strokeStyle = '#8b633c';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(5, 57);
        ctx.lineTo(w - 5, 57);
        ctx.stroke();

        // Extruded 2.5D Red Barn (north-west) with double barn doors & loft window
        box25D(6, 5, 31, 25, 10, '#b54c32', '#82311e', '#6e3422', '#26140e');
        ctx.fillStyle = '#3a1c12';
        ctx.fillRect(16, 22, 10, 8);
        ctx.strokeStyle = '#e2b87a';
        ctx.lineWidth = 1.1;
        ctx.strokeRect(16, 22, 10, 8);
        ctx.beginPath();
        ctx.moveTo(16, 22);
        ctx.lineTo(26, 30);
        ctx.moveTo(26, 22);
        ctx.lineTo(16, 30);
        ctx.stroke();

        // Tall 3D cylindrical Grain Silo (north-east) with conical metallic cap & cast shadow
        ctx.fillStyle = 'rgba(0,0,0,0.42)';
        ctx.beginPath();
        ctx.ellipse(52, 27, 8, 5, 0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = level >= 2 ? '#a8adb5' : '#8d8476';
        ctx.fillRect(41, 13, 14, 15);
        ctx.strokeStyle = '#24201c';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(41, 13, 14, 15);
        ctx.fillStyle = level >= 2 ? '#d6dce4' : '#c0b29b';
        ctx.beginPath();
        ctx.arc(48, 13, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      break;
    }

    case B.SAWMILL: {
      // 2.5D Extruded Timber Sawmill with pitched shed + stacked logs + recessed saw table
      box25D(
        5,
        6,
        w - 10,
        h - 12,
        14,
        level >= 3 ? '#525864' : level === 2 ? '#7d5f42' : '#94643c',
        level >= 3 ? '#363b45' : level === 2 ? '#59422d' : '#6c4729',
        level >= 3 ? '#3c4048' : '#523822',
        level >= 3 ? '#e2ad4e' : '#24180d',
      );
      // Warm front mill doorway & window
      ctx.fillStyle = '#f5be54';
      ctx.fillRect(10, 44, 8, 8);
      ctx.strokeStyle = '#24180d';
      ctx.lineWidth = 1.3;
      ctx.strokeRect(10, 44, 8, 8);
      // Stacked 3D timber logs on left roof deck
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = '#8e6036';
        ctx.strokeStyle = '#2e1c0e';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(8, 10 + i * 9, 18, 7.5, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#e0be8a';
        ctx.beginPath();
        ctx.arc(24.5, 13.7 + i * 9, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
      if (includeTurret) {
        paintSawblade(ctx, 42, 34, 14);
      } else {
        ctx.fillStyle = '#1b1714';
        ctx.beginPath();
        ctx.arc(42, 34, 12.5, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case B.POWER: {
      // 2.5D Extruded Steampunk Turbine Hall + Twin Smokestacks + Glowing Energy Core
      box25D(
        5,
        6,
        w - 10,
        h - 11,
        15,
        level >= 3 ? '#334458' : '#525b68',
        level >= 3 ? '#202d3c' : '#383f4a',
        level >= 3 ? '#26303d' : '#4a3d36',
        level >= 3 ? '#7ae4ff' : '#181b20',
      );
      // Glowing arched furnace windows along extruded southern facade
      for (const wx of [12, 27, 42]) {
        ctx.fillStyle = level >= 3 ? '#76ecff' : '#ffcf54';
        ctx.fillRect(wx, 46, 9, 9);
        ctx.strokeStyle = '#181b20';
        ctx.lineWidth = 1.3;
        ctx.strokeRect(wx, 46, 9, 9);
      }
      // Twin cylindrical smokestacks on upper-left roof with cast shadows
      for (const sx of [13, 25]) {
        ctx.fillStyle = 'rgba(0,0,0,0.4)';
        ctx.beginPath();
        ctx.arc(sx + 3, 17, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#2d3138';
        ctx.strokeStyle = level >= 3 ? '#7ae4ff' : '#c98e46';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(sx, 14, 5.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#121417';
        ctx.beginPath();
        ctx.arc(sx, 14, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      // Glowing turbine reactor core on right roof deck
      const cx = 42, cy = 24;
      const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 15);
      if (level >= 3) {
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.5, '#6ce6ff');
        grad.addColorStop(1, 'rgba(80,210,255,0)');
      } else {
        grad.addColorStop(0, '#fff7c2');
        grad.addColorStop(0.5, '#ffcf48');
        grad.addColorStop(1, 'rgba(244,180,40,0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = level >= 3 ? '#8be8ff' : '#e0a248';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(cx, cy, 9.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = level >= 3 ? '#e4fbff' : '#fff5b8';
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case B.WALL: {
      const n = (wallMask & 1) !== 0;
      const e = (wallMask & 2) !== 0;
      const s = (wallMask & 4) !== 0;
      const wSide = (wallMask & 8) !== 0;

      const x0 = wSide ? 0 : 8;
      const y0 = n ? 0 : 8;
      const x1 = e ? w : w - 8;
      const y1 = s ? h : h - 8;

      ctx.fillStyle = 'rgba(7,9,5,0.48)';
      ctx.fillRect(x0 + 5, y0 + 7, x1 - x0, y1 - y0 + 3);

      if (level >= 3) {
        // Lv3: Reinforced Iron & Gold Fortress Wall
        ctx.fillStyle = '#3c424b';
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        ctx.fillStyle = '#606875';
        ctx.fillRect(x0, y0, x1 - x0, Math.min(10, y1 - y0));
        ctx.fillRect(x0, y0, Math.min(10, x1 - x0), y1 - y0);
        ctx.fillStyle = '#22262c';
        ctx.fillRect(x0, y1 - 8, x1 - x0, 8);
        ctx.fillRect(x1 - 8, y0, 8, y1 - y0);
        ctx.strokeStyle = '#e8b64c';
        ctx.lineWidth = 2;
        ctx.strokeRect(x0 + 1, y0 + 1, x1 - x0 - 2, y1 - y0 - 2);
        ctx.fillStyle = '#1e2228';
        ctx.fillRect(w / 2 - 9, h / 2 - 9, 18, 18);
        ctx.strokeStyle = '#f6cc68';
        ctx.lineWidth = 1.8;
        ctx.strokeRect(w / 2 - 9, h / 2 - 9, 18, 18);
        ctx.fillStyle = '#f6cc68';
        ctx.fillRect(w / 2 - 3, h / 2 - 3, 6, 6);
      } else if (level >= 2) {
        // Lv2: Fortified Stone & Iron Bastion Wall
        ctx.fillStyle = '#7e7d75';
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        ctx.fillStyle = '#a8a69b';
        ctx.fillRect(x0, y0, x1 - x0, Math.min(10, y1 - y0));
        ctx.fillRect(x0, y0, Math.min(10, x1 - x0), y1 - y0);
        ctx.fillStyle = '#53524c';
        ctx.fillRect(x0, y1 - 8, x1 - x0, 8);
        ctx.fillRect(x1 - 8, y0, 8, y1 - y0);
        ctx.strokeStyle = '#31302c';
        ctx.lineWidth = 1.8;
        ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1);
        // Iron steel plate & brass rivets
        ctx.fillStyle = '#3e4247';
        ctx.fillRect(w / 2 - 8, h / 2 - 8, 16, 16);
        ctx.strokeStyle = '#d4a14c';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(w / 2 - 8, h / 2 - 8, 16, 16);
        ctx.fillStyle = '#b6bcc4';
        ctx.fillRect(w / 2 - 3, h / 2 - 3, 6, 6);
      } else {
        // Lv1: Timber Palisade Wall
        ctx.fillStyle = '#785636';
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        ctx.fillStyle = '#997149';
        ctx.fillRect(x0, y0, x1 - x0, Math.min(9, y1 - y0));
        ctx.fillRect(x0, y0, Math.min(9, x1 - x0), y1 - y0);
        ctx.fillStyle = '#523820';
        ctx.fillRect(x0, y1 - 7, x1 - x0, 7);
        ctx.fillRect(x1 - 7, y0, 7, y1 - y0);
        // Vertical log ends
        ctx.strokeStyle = '#342212';
        ctx.lineWidth = 1.6;
        ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1);
        for (let lx = x0 + 8; lx < x1 - 4; lx += 12) {
          ctx.fillStyle = '#b58d5e';
          ctx.beginPath();
          ctx.arc(lx, h / 2, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      break;
    }

    case B.TOWER: {
      // 2.5D Extruded Fortified Watchtower Pedestal with tall southern stone/iron wall + arrow slits
      box25D(
        6,
        5,
        w - 12,
        h - 9,
        15,
        level >= 3 ? '#3a4250' : level === 2 ? '#5d646e' : '#856c4c',
        level >= 3 ? '#262b33' : level === 2 ? '#43484f' : '#635038',
        level >= 3 ? '#20242c' : level === 2 ? '#3b4047' : '#534739',
        level >= 3 ? '#f0bc4e' : '#1b1814',
      );
      // Arrow slits / gun ports on southern tower wall
      ctx.fillStyle = '#141210';
      ctx.fillRect(16, 46, 5, 8);
      ctx.fillRect(w - 21, 46, 5, 8);
      // Elevated turret deck ring
      ctx.fillStyle = level >= 3 ? '#2e3440' : level === 2 ? '#4a5058' : '#6e583e';
      ctx.strokeStyle = level >= 2 ? '#d49a42' : '#3a2d1e';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(w / 2, 26, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (includeTurret) {
        paintTurret(ctx, w / 2, 26, level, -0.55);
      }
      break;
    }

    case B.MORTAR: {
      // 2.5D Extruded Artillery Bastion Platform
      box25D(
        5,
        5,
        w - 10,
        h - 9,
        14,
        level >= 3 ? '#3b404c' : level === 2 ? '#545a64' : '#605a52',
        level >= 3 ? '#282c34' : level === 2 ? '#3e424a' : '#4a453e',
        level >= 3 ? '#1e2128' : level === 2 ? '#32363d' : '#3a352f',
        level >= 3 ? '#f0be50' : '#1b1815',
      );
      // Recessed artillery pit on top deck
      ctx.fillStyle = '#1d1a17';
      ctx.beginPath();
      ctx.arc(w / 2, 26, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = level >= 3 ? '#f2c056' : level === 2 ? '#d49a48' : '#a86938';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // Stacked brass shells on front bastion ledge
      ctx.fillStyle = '#e0ac4a';
      for (const [sx, sy] of [[13, 47], [19, 49], [15, 52]]) {
        ctx.beginPath();
        ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      if (includeTurret) {
        paintMortarTurret(ctx, w / 2, 26, level, -0.55);
      }
      break;
    }

    case B.GATE: {
      // 2.5D Extruded Fortified Gatehouse with twin pillars & portcullis
      box25D(
        3,
        4,
        w - 6,
        h - 8,
        14,
        level >= 3 ? '#3c4452' : level === 2 ? '#72746e' : '#85603c',
        level >= 3 ? '#282e38' : level === 2 ? '#555752' : '#66482b',
        level >= 3 ? '#20252d' : level === 2 ? '#454742' : '#4f3720',
        level >= 3 ? '#f0be50' : '#1c1915',
      );
      // Recessed arched gate passage
      ctx.fillStyle = '#1b2026';
      ctx.fillRect(16, 10, w - 32, h - 18);
      // Steel portcullis bars
      ctx.strokeStyle = level >= 3 ? '#f2c864' : '#a8b2bd';
      ctx.lineWidth = 2.4;
      for (const gx of [22, 32, 42]) {
        ctx.beginPath();
        ctx.moveTo(gx, 11);
        ctx.lineTo(gx, h - 10);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(16, 30);
      ctx.lineTo(w - 16, 30);
      ctx.stroke();
      // Glowing cyan passable beacons on gate pillars
      ctx.fillStyle = '#5ec6e8';
      ctx.fillRect(7, 43, 6, 9);
      ctx.fillRect(w - 13, 43, 6, 9);
      break;
    }

    case B.TESLA: {
      // 2.5D Extruded Tesla Spire Pedestal + copper coils + glowing orb
      box25D(
        6,
        6,
        w - 12,
        h - 10,
        15,
        level >= 3 ? '#2d3648' : level === 2 ? '#3e4a5c' : '#4a525e',
        level >= 3 ? '#1e2430' : level === 2 ? '#2c3542' : '#363d46',
        level >= 3 ? '#181d26' : '#262c34',
        level >= 3 ? '#7ae4ff' : '#181c22',
      );
      // Glowing capacitor vents on front wall
      ctx.fillStyle = '#58d4ff';
      ctx.fillRect(15, 46, 10, 5);
      ctx.fillRect(w - 25, 46, 10, 5);
      // Copper coil rings on elevated top deck
      ctx.strokeStyle = level >= 3 ? '#f2c456' : '#cc8a3e';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(w / 2, 25, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#6ce0ff';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(w / 2, 25, 10.5, 0, Math.PI * 2);
      ctx.stroke();
      // Glowing electric orb
      const tg = ctx.createRadialGradient(w / 2, 25, 2, w / 2, 25, 13);
      tg.addColorStop(0, '#ffffff');
      tg.addColorStop(0.45, level >= 3 ? '#9cf2ff' : '#58d4ff');
      tg.addColorStop(1, 'rgba(60,180,255,0)');
      ctx.fillStyle = tg;
      ctx.beginPath();
      ctx.arc(w / 2, 25, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e8fcff';
      ctx.beginPath();
      ctx.arc(w / 2, 25, level >= 2 ? 6 : 5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case B.FLAME: {
      // 2.5D Extruded Inferno Bunker + pressurized fuel tanks
      box25D(
        6,
        5,
        w - 12,
        h - 9,
        15,
        level >= 3 ? '#3e2d29' : level === 2 ? '#593f35' : '#664d3e',
        level >= 3 ? '#291e1b' : level === 2 ? '#402d26' : '#4a372c',
        level >= 3 ? '#201614' : '#382820',
        level >= 3 ? '#ff8c38' : '#1b1411',
      );
      // Glowing furnace grate on southern front wall
      ctx.fillStyle = '#ff7b29';
      ctx.fillRect(w / 2 - 9, 46, 18, 6);
      ctx.strokeStyle = '#1a120e';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(w / 2 - 9, 46, 18, 6);
      // Pressurized red-orange fuel canisters on upper deck flanks
      ctx.fillStyle = level >= 3 ? '#ff542e' : '#c83e2b';
      ctx.fillRect(9, 12, 8, 15);
      ctx.fillRect(w - 17, 12, 8, 15);
      ctx.strokeStyle = '#1b1411';
      ctx.lineWidth = 1.3;
      ctx.strokeRect(9, 12, 8, 15);
      ctx.strokeRect(w - 17, 12, 8, 15);
      // Elevated turret ring
      ctx.fillStyle = '#25211e';
      ctx.beginPath();
      ctx.arc(w / 2, 26, 12, 0, Math.PI * 2);
      ctx.fill();
      if (includeTurret) {
        paintFlameTurret(ctx, w / 2, 26, level, -0.55);
      }
      break;
    }

    case B.MARKET: {
      // 2.5D Extruded Trade Depot: merchant hall + jutting striped awnings + front cargo courtyard
      shadow(3, 4, w - 6, h - 7, 5);
      ctx.fillStyle = '#4c4438';
      ctx.strokeStyle = '#1e1914';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(3, 4, w - 6, h - 7, 4);
      ctx.fill();
      ctx.stroke();
      // Main merchant hall on north half
      box25D(6, 5, w - 12, 31, 12, level >= 3 ? '#4c5f76' : '#9c4c34', level >= 3 ? '#324255' : '#733522', '#705b42', '#1e1914');
      // Striped red & cream canvas market awning jutting over the front wall
      for (let i = 0; i < 6; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#cf4b32' : '#f5e8b8';
        ctx.fillRect(8 + i * 8, 22, 8, 9);
      }
      ctx.strokeStyle = '#241812';
      ctx.lineWidth = 1.3;
      ctx.strokeRect(8, 22, 48, 9);
      // Warm shop windows beneath awning
      for (const wx of [13, 41]) {
        ctx.fillStyle = '#ffd974';
        ctx.fillRect(wx, 31, 9, 5);
      }
      // 3D stacked wooden crates & stone blocks in front courtyard
      box25D(8, 41, 14, 14, 5, '#d6a054', '#b47e36', '#865b24', '#261a0e');
      box25D(26, 43, 13, 12, 5, '#b6c2cf', '#8c99a8', '#687380', '#1d2229');
      // Gold coin emblem
      ctx.fillStyle = '#ffd86b';
      ctx.strokeStyle = '#261a0e';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(49, 49, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case B.BARRACKS: {
      // 2.5D Fortified Military Barracks: cobbled training yard + extruded stone keep + gatehouse + banners
      shadow(3, 4, w - 6, h - 7, 5);
      ctx.fillStyle = '#434039';
      ctx.strokeStyle = '#181a1f';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(3, 4, w - 6, h - 7, 5);
      ctx.fill();
      ctx.stroke();
      // Southern training yard cobblestones & sandbag parapet
      ctx.fillStyle = '#575248';
      ctx.fillRect(6, 38, w - 12, 19);
      ctx.fillStyle = '#9c8662';
      ctx.fillRect(9, 52, 16, 4);
      ctx.fillRect(39, 52, 16, 4);
      // Tall 2.5D Stone Keep on north half
      box25D(
        6,
        5,
        w - 12,
        35,
        15,
        level >= 3 ? '#46586e' : level === 2 ? '#596778' : '#73685c',
        level >= 3 ? '#2c3949' : level === 2 ? '#3f4a59' : '#544b42',
        level >= 3 ? '#323c48' : '#58534c',
        '#14181f',
      );
      // Battlement merlons along roof edge
      ctx.fillStyle = level >= 2 ? '#7b8a9c' : '#8a7e70';
      for (let mx = 8; mx <= 48; mx += 10) {
        ctx.fillRect(mx, 22, 6, 4);
      }
      // Arched dark portcullis gatehouse + warm barracks windows
      ctx.fillStyle = '#191c22';
      ctx.fillRect(26, 29, 12, 11);
      ctx.strokeStyle = level >= 2 ? '#38bdf8' : '#ffd86b';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(26, 29, 12, 11);
      for (const wx of [12, 43]) {
        ctx.fillStyle = '#ffe082';
        ctx.fillRect(wx, 30, 8, 7);
        ctx.strokeStyle = '#191c22';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(wx, 30, 8, 7);
      }
      // Blue/gold garrison chevron on roof + waving banner
      ctx.strokeStyle = level >= 2 ? '#38bdf8' : '#ffd86b';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(23, 18);
      ctx.lineTo(32, 11);
      ctx.lineTo(41, 18);
      ctx.stroke();
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(48, 8, 6, 11);
      break;
    }

    case B.QUARRY: {
      // 2.5D Stone/Iron Quarry: stepped dark rock pit + extruded crusher shed + 3D crane derrick + ore pile
      shadow(4, 5, w - 8, h - 9, 4);
      ctx.fillStyle = '#3e3b36';
      ctx.strokeStyle = '#1d1e22';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(4, 6, w - 8, h - 10, 4);
      ctx.fill();
      ctx.stroke();
      // Recessed stepped quarry pit (right side)
      ctx.fillStyle = '#25262a';
      ctx.fillRect(28, 28, 26, 24);
      ctx.fillStyle = '#33363d';
      ctx.fillRect(30, 30, 22, 18);
      // 2.5D Extruded Ore Crusher Shed (top-left)
      box25D(6, 7, 28, 25, 10, level >= 3 ? '#657384' : '#857b6d', level >= 3 ? '#475260' : '#635b50', '#504b44', '#1d1e22');
      // Faceted 3D iron/stone ore boulders
      ctx.fillStyle = '#9aa8b8';
      ctx.beginPath();
      ctx.arc(17, 45, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#dce5f0';
      ctx.fillRect(13, 40, 6, 4);
      // Tall 3D Crane Derrick with cast shadow
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(32, 30);
      ctx.lineTo(48, 18);
      ctx.stroke();
      ctx.strokeStyle = level >= 2 ? '#e8b24c' : '#c98e46';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(26, 28);
      ctx.lineTo(44, 12);
      ctx.lineTo(54, 24);
      ctx.moveTo(44, 12);
      ctx.lineTo(44, 38);
      ctx.stroke();
      break;
    }

    case B.MINE: {
      // Armed Proximity Landmine (steel disc + hazard yellow marks + glowing red LED)
      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      ctx.beginPath();
      ctx.arc(w / 2 + 2, h / 2 + 2, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#333940';
      ctx.strokeStyle = '#15181c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Hazard ticks
      ctx.strokeStyle = '#f0be40';
      ctx.lineWidth = 2.4;
      for (let a = 0; a < 4; a++) {
        const ang = a * (Math.PI / 2) + Math.PI / 4;
        ctx.beginPath();
        ctx.moveTo(w / 2 + Math.cos(ang) * 7, h / 2 + Math.sin(ang) * 7);
        ctx.lineTo(w / 2 + Math.cos(ang) * 11, h / 2 + Math.sin(ang) * 11);
        ctx.stroke();
      }
      // Glowing red armed core
      ctx.fillStyle = '#ff3838';
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffd6d6';
      ctx.beginPath();
      ctx.arc(w / 2 - 1, h / 2 - 1, 1.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }
}

function paintSawblade(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = '#d4d8de';
  ctx.strokeStyle = '#3f454d';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  const teeth = 12;
  for (let i = 0; i < teeth * 2; i++) {
    const a = (i * Math.PI) / teeth;
    const rad = i % 2 === 0 ? r : r * 0.78;
    if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
    else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#9aa0a8';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.52, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#d89f44';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.26, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function paintTurret(ctx: CanvasRenderingContext2D, cx: number, cy: number, level: number, angle = 0) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  // Drop shadow
  ctx.fillStyle = 'rgba(0,0,0,0.42)';
  ctx.beginPath();
  ctx.arc(2, 3, level >= 3 ? 17 : level === 2 ? 15.5 : 13.5, 0, Math.PI * 2);
  ctx.fill();

  // Rear counterweight / ammo drum
  ctx.fillStyle = level >= 3 ? '#252930' : '#3a342e';
  ctx.strokeStyle = '#141210';
  ctx.lineWidth = 1.6;
  ctx.fillRect(-17, -10, 12, 20);
  ctx.strokeRect(-17, -10, 12, 20);

  // Barrel(s) extending clearly past the base so rotation is unmistakable!
  ctx.strokeStyle = '#181410';
  ctx.lineWidth = 1.5;
  if (level >= 3) {
    // Lv3: Triple Heavy Autocannon barrels
    ctx.fillStyle = '#f2be52';
    for (const by of [-9.5, -2.75, 4]) {
      ctx.fillRect(6, by, 24, 5.5);
      ctx.strokeRect(6, by, 24, 5.5);
    }
    ctx.fillStyle = '#3b414a';
    ctx.fillRect(18, -11, 5, 22);
    ctx.strokeRect(18, -11, 5, 22);
  } else if (level >= 2) {
    // Lv2: Twin Heavy Gatling barrels
    ctx.fillStyle = '#e4ae4a';
    ctx.fillRect(5, -7.5, 24, 5.8);
    ctx.strokeRect(5, -7.5, 24, 5.8);
    ctx.fillRect(5, 1.7, 24, 5.8);
    ctx.strokeRect(5, 1.7, 24, 5.8);
    ctx.fillStyle = '#4a5058';
    ctx.fillRect(19, -8.5, 4, 17);
  } else {
    // Lv1: Long brass watchtower cannon
    ctx.fillStyle = '#dca94e';
    ctx.fillRect(4, -4, 23, 8);
    ctx.strokeRect(4, -4, 23, 8);
    ctx.fillStyle = '#4a3d2c';
    ctx.fillRect(22, -4.8, 5, 9.6);
    ctx.strokeRect(22, -4.8, 5, 9.6);
  }

  // Cupola + armored gunshield
  ctx.fillStyle = level >= 3 ? '#2c323c' : level === 2 ? '#363c44' : '#4a433a';
  ctx.strokeStyle = level >= 3 ? '#ffd266' : level === 2 ? '#f0b84c' : '#c89646';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(0, 0, level >= 3 ? 15 : level === 2 ? 14 : 12.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Top hatch highlight
  ctx.fillStyle = level >= 3 ? '#ffdf80' : '#ffe290';
  ctx.beginPath();
  ctx.arc(-1, 0, level >= 2 ? 5.5 : 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function paintMortarTurret(ctx: CanvasRenderingContext2D, cx: number, cy: number, level: number, angle = 0) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(-15, -11, 32, 24);
  ctx.fillStyle = level >= 3 ? '#2e343e' : '#443e36';
  ctx.strokeStyle = '#161412';
  ctx.lineWidth = 1.8;
  ctx.fillRect(-16, -12, 24, 24);
  ctx.strokeRect(-16, -12, 24, 24);
  const len = level >= 3 ? 31 : level === 2 ? 28 : 24;
  const bh = level >= 3 ? 15 : level === 2 ? 13 : 11;
  ctx.fillStyle = level >= 3 ? '#3b414c' : level === 2 ? '#52565e' : '#5e564e';
  ctx.fillRect(-4, -bh / 2, len, bh);
  ctx.strokeRect(-4, -bh / 2, len, bh);
  ctx.fillStyle = level >= 3 ? '#f4c454' : '#d29344';
  ctx.fillRect(4, -bh / 2 - 1, 4, bh + 2);
  ctx.fillRect(len - 7, -bh / 2 - 1.5, 5, bh + 3);
  ctx.fillStyle = '#0e0d0b';
  ctx.fillRect(len - 4, -bh / 2 + 2.5, 3, bh - 5);
  ctx.fillStyle = level >= 3 ? '#e8b648' : '#b87d3c';
  ctx.beginPath();
  ctx.arc(-4, 0, bh * 0.55, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function paintFlameTurret(ctx: CanvasRenderingContext2D, cx: number, cy: number, level: number, angle: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.fillStyle = level >= 3 ? '#2c2520' : '#423832';
  ctx.strokeStyle = '#151210';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // Heavy nozzle barrel
  ctx.fillStyle = level >= 3 ? '#d98c32' : '#8a623c';
  ctx.fillRect(4, -5, 19, 10);
  ctx.strokeRect(4, -5, 19, 10);
  // Pilot flame tip
  ctx.fillStyle = '#ff6a1a';
  ctx.beginPath();
  ctx.arc(24, 0, 4.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff08a';
  ctx.beginPath();
  ctx.arc(24, 0, 2.0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function buildFlameTurretTexture(level: number): Texture {
  const [c, ctx] = mkCanvas(BS + PAD * 2, BS + PAD * 2);
  paintFlameTurret(ctx, (BS + PAD * 2) / 2, (BS + PAD * 2) / 2, level, 0);
  return Texture.from(c);
}

export interface SpriteAtlas {
  buildings: Map<string, Texture>; // key: `${kind}_${level}`
  walls: [Texture[], Texture[], Texture[]]; // [lv1, lv2, lv3] masks 0..15
  turrets: [Texture, Texture, Texture]; // Tower [lv1, lv2, lv3]
  mortarTurrets: [Texture, Texture, Texture]; // Mortar [lv1, lv2, lv3]
  flameTurrets: [Texture, Texture, Texture]; // Flamethrower [lv1, lv2, lv3]
  sawblade: Texture;
  zombie: Texture;
  zombieFrames: [Texture, Texture][]; // 6 archetypes x 2 walk frames sharing one TextureSource
  soldier: Texture;
  soldierFrames: [Texture, Texture];
  sniper: Texture;
  sniperFrames: [Texture, Texture];
  hero: Texture;
  heroFrames: [Texture, Texture];
  titan: Texture;
  titanFrames: [Texture, Texture];
  rally: Texture;
  glow: Texture;
  padTiles: number;
}

export function buildSpriteAtlas(): SpriteAtlas {
  const buildings = new Map<string, Texture>();
  for (const kind of [B.HQ, B.TENT, B.FARM, B.SAWMILL, B.POWER, B.TOWER, B.MORTAR, B.GATE, B.TESLA, B.FLAME, B.MINE, B.QUARRY, B.MARKET, B.BARRACKS]) {
    for (const level of [1, 2, 3]) {
      const is2x2 = kind === B.HQ || kind === B.FARM || kind === B.POWER || kind === B.MARKET || kind === B.BARRACKS;
      const size = is2x2 ? BS * 2 : BS;
      const [c, ctx] = mkCanvas(size + PAD * 2, size + PAD * 2);
      ctx.translate(PAD, PAD);
      if (is2x2 && kind !== B.HQ) ctx.scale(2, 2);
      paintBuilding(ctx, kind, 0, level, false);
      weatherSprite(c, kind * 10 + level, 12);
      buildings.set(`${kind}_${level}`, Texture.from(c));
    }
  }

  const mkWalls = (level: number) => {
    const arr: Texture[] = [];
    for (let mask = 0; mask < 16; mask++) {
      const [c, ctx] = mkCanvas(BS + PAD * 2, BS + PAD * 2);
      ctx.translate(PAD, PAD);
      paintBuilding(ctx, B.WALL, mask, level);
      weatherSprite(c, 100 + level * 20 + mask, 14);
      arr.push(Texture.from(c));
    }
    return arr;
  };
  const walls: [Texture[], Texture[], Texture[]] = [mkWalls(1), mkWalls(2), mkWalls(3)];

  const mkTurret = (level: number) => {
    const [c, ctx] = mkCanvas(72, 72);
    paintTurret(ctx, 36, 36, level, 0);
    return Texture.from(c);
  };
  const turrets: [Texture, Texture, Texture] = [mkTurret(1), mkTurret(2), mkTurret(3)];

  const mkMortar = (level: number) => {
    const [c, ctx] = mkCanvas(72, 72);
    paintMortarTurret(ctx, 36, 36, level, 0);
    return Texture.from(c);
  };
  const mortarTurrets: [Texture, Texture, Texture] = [mkMortar(1), mkMortar(2), mkMortar(3)];

  const [swc, swctx] = mkCanvas(40, 40);
  paintSawblade(swctx, 20, 20, 16);
  const sawblade = Texture.from(swc);

  // 6 distinct animated zombie archetypes packed into ONE 288x96 sprite sheet (48x48 cells, 2 stride frames each)
  const CELL = 48;
  const [zSheet, zctx] = mkCanvas(CELL * 6, CELL * 2);
  const drawZombieCell = (kind: number, step: number) => {
    const ox = kind * CELL;
    const oy = step * CELL;
    const sw = step === 0 ? -2.2 : 2.2;
    zctx.save();
    zctx.translate(ox + CELL / 2, oy + CELL / 2);

    // Directional drop shadow
    const shR = kind === 5 ? 16 : kind === 2 || kind === 4 ? 13 : 9.5;
    zctx.fillStyle = 'rgba(0,0,0,0.46)';
    zctx.beginPath();
    zctx.ellipse(2.2, 3.2, shR, shR * 0.78, 0, 0, Math.PI * 2);
    zctx.fill();

    // Alternating feet
    zctx.fillStyle = '#241f1c';
    zctx.beginPath();
    zctx.ellipse(-4, 5 + sw * 0.7, 2.8, 4.2, 0, 0, Math.PI * 2);
    zctx.ellipse(4, 5 - sw * 0.7, 2.8, 4.2, 0, 0, Math.PI * 2);
    zctx.fill();

    zctx.strokeStyle = '#141711';
    zctx.lineWidth = 1.6;

    if (kind === 0) {
      // Shambler: tattered coat, outstretched alternating arms, pale head, red eyes
      zctx.fillStyle = '#7e8f6b';
      zctx.beginPath();
      zctx.ellipse(-7, -5 + sw * 0.9, 3, 6.2, -0.35, 0, Math.PI * 2);
      zctx.ellipse(7, -5 - sw * 0.9, 3, 6.2, 0.35, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#5c5346';
      zctx.beginPath();
      zctx.ellipse(0, 1.5, 8.2, 6, 0, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      // Torn collar
      zctx.fillStyle = '#3f382f';
      zctx.fillRect(-5, -2, 10, 3);
      zctx.fillStyle = '#b9c9a3';
      zctx.beginPath();
      zctx.arc(0, -2.5, 5.4, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#ff4a3d';
      zctx.fillRect(-3.2, -6.2, 2.1, 1.8);
      zctx.fillRect(1.1, -6.2, 2.1, 1.8);
    } else if (kind === 1) {
      // Runner: lean forward-lunging crimson sprinter
      zctx.fillStyle = '#b36b66';
      zctx.beginPath();
      zctx.ellipse(-6.5, -7.5 + sw * 1.3, 2.5, 7, -0.25, 0, Math.PI * 2);
      zctx.ellipse(6.5, -7.5 - sw * 1.3, 2.5, 7, 0.25, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#7a2b2b';
      zctx.beginPath();
      zctx.ellipse(0, 1, 7, 5.2, 0, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#dfb0a8';
      zctx.beginPath();
      zctx.arc(0, -3.5, 4.9, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#ff9d2e';
      zctx.fillRect(-2.9, -7, 2, 1.8);
      zctx.fillRect(0.9, -7, 2, 1.8);
    } else if (kind === 2) {
      // Brute: huge armored scrap-iron shoulders & heavy club fists
      zctx.fillStyle = '#75695f';
      zctx.beginPath();
      zctx.ellipse(-11, -5 + sw, 4.4, 7.5, -0.3, 0, Math.PI * 2);
      zctx.ellipse(11, -5 - sw, 4.4, 7.5, 0.3, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#4b4540';
      zctx.beginPath();
      zctx.ellipse(0, 1, 12.5, 8.5, 0, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      // Scrap iron pauldrons
      zctx.fillStyle = '#7d8590';
      zctx.beginPath();
      zctx.arc(-8.5, 0, 4.8, 0, Math.PI * 2);
      zctx.arc(8.5, 0, 4.8, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#a89f94';
      zctx.beginPath();
      zctx.arc(0, -3.5, 6.2, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#ff3b2f';
      zctx.fillRect(-3.6, -7.8, 2.4, 2);
      zctx.fillRect(1.2, -7.8, 2.4, 2);
    } else if (kind === 3) {
      // Spitter: gaunt hunched silhouette with glowing neon-green acid sacs
      zctx.fillStyle = '#627d55';
      zctx.beginPath();
      zctx.ellipse(-7, -5.5 + sw, 2.5, 6, -0.4, 0, Math.PI * 2);
      zctx.ellipse(7, -5.5 - sw, 2.5, 6, 0.4, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#334d2d';
      zctx.beginPath();
      zctx.ellipse(0, 1.5, 7.6, 6.2, 0, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      // Glowing toxic acid sacs
      zctx.fillStyle = '#8ef542';
      zctx.beginPath();
      zctx.arc(-5, 3, 3.6, 0, Math.PI * 2);
      zctx.arc(5, 3, 3.6, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#b9f578';
      zctx.beginPath();
      zctx.arc(0, -3, 5, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#d9ff66';
      zctx.fillRect(-2.8, -6.8, 2, 1.9);
      zctx.fillRect(0.8, -6.8, 2, 1.9);
    } else if (kind === 4) {
      // Bloater: swollen toxic pustule body
      zctx.fillStyle = '#7e8c4a';
      zctx.beginPath();
      zctx.ellipse(-10.5, -4 + sw * 0.7, 3.5, 5.5, -0.4, 0, Math.PI * 2);
      zctx.ellipse(10.5, -4 - sw * 0.7, 3.5, 5.5, 0.4, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#687836';
      zctx.beginPath();
      zctx.arc(0, 1, 11.8, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      // Glowing volatile boils
      zctx.fillStyle = '#e8d84c';
      for (const [bx, by, br] of [[-5, 4, 3.3], [5.5, 2, 3.0], [0, 6.5, 2.8], [-4, -3, 2.4]]) {
        zctx.beginPath();
        zctx.arc(bx, by, br, 0, Math.PI * 2);
        zctx.fill();
      }
      zctx.fillStyle = '#a9bd64';
      zctx.beginPath();
      zctx.arc(0, -5, 5.2, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#fff066';
      zctx.fillRect(-2.8, -8.5, 2, 1.8);
      zctx.fillRect(0.8, -8.5, 2, 1.8);
    } else {
      // Behemoth Boss: massive iron-plated juggernaut with horns & magma glow
      zctx.fillStyle = '#4a2a28';
      zctx.beginPath();
      zctx.ellipse(-14, -6 + sw * 1.1, 5.2, 9.5, -0.25, 0, Math.PI * 2);
      zctx.ellipse(14, -6 - sw * 1.1, 5.2, 9.5, 0.25, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#362326';
      zctx.beginPath();
      zctx.ellipse(0, 1.5, 16, 11.5, 0, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      // Spiked steel shoulder armor
      zctx.fillStyle = '#5c6670';
      zctx.beginPath();
      zctx.arc(-11, 0, 6.2, 0, Math.PI * 2);
      zctx.arc(11, 0, 6.2, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      // Magma core fissure
      zctx.fillStyle = '#ff6a2b';
      zctx.beginPath();
      zctx.arc(0, 2, 3.8, 0, Math.PI * 2);
      zctx.fill();
      // Horned head
      zctx.fillStyle = '#d4c3a3';
      zctx.beginPath();
      zctx.moveTo(-6, -6); zctx.lineTo(-12, -13); zctx.lineTo(-3, -9);
      zctx.moveTo(6, -6); zctx.lineTo(12, -13); zctx.lineTo(3, -9);
      zctx.fill();
      zctx.fillStyle = '#6b4744';
      zctx.beginPath();
      zctx.arc(0, -4.5, 7.2, 0, Math.PI * 2);
      zctx.fill(); zctx.stroke();
      zctx.fillStyle = '#ffea4a';
      zctx.fillRect(-4.2, -9.2, 2.8, 2.4);
      zctx.fillRect(1.4, -9.2, 2.8, 2.4);
    }
    zctx.restore();
  };
  for (let k = 0; k < 6; k++) {
    drawZombieCell(k, 0);
    drawZombieCell(k, 1);
  }
  const zSheetTex = Texture.from(zSheet);
  const zombieFrames: [Texture, Texture][] = Array.from({ length: 6 }, (_, k) => [
    new Texture({ source: zSheetTex.source, frame: new Rectangle(k * CELL, 0, CELL, CELL) }),
    new Texture({ source: zSheetTex.source, frame: new Rectangle(k * CELL, CELL, CELL, CELL) }),
  ]);

  const buildUnitFrame = (kind: 'ranger' | 'sniper' | 'hero', step: number): Texture => {
    const [uc, uctx] = mkCanvas(42, 42);
    const sway = step === 0 ? -1.8 : 1.8;
    // Ground shadow
    uctx.fillStyle = 'rgba(0,0,0,0.46)';
    uctx.beginPath();
    uctx.ellipse(22.5, 24.5, kind === 'hero' ? 12 : 9.2, 7.5, 0, 0, Math.PI * 2);
    uctx.fill();
    // Alternating combat boots
    uctx.fillStyle = '#1b1d22';
    uctx.beginPath();
    uctx.ellipse(17, 25 + sway * 0.8, 2.8, 4.2, 0, 0, Math.PI * 2);
    uctx.ellipse(25, 25 - sway * 0.8, 2.8, 4.2, 0, 0, Math.PI * 2);
    uctx.fill();

    if (kind === 'hero') {
      // Golden commandant aura ring + flowing crimson cape with gold trim
      uctx.strokeStyle = 'rgba(255, 214, 92, 0.72)';
      uctx.lineWidth = 2;
      uctx.beginPath();
      uctx.arc(21, 21, 17, 0, Math.PI * 2);
      uctx.stroke();
      uctx.fillStyle = '#8f1d21';
      uctx.strokeStyle = '#e8b948';
      uctx.lineWidth = 1.4;
      uctx.beginPath();
      uctx.moveTo(13, 22);
      uctx.lineTo(10, 34 + sway * 0.5);
      uctx.lineTo(32, 34 - sway * 0.5);
      uctx.lineTo(29, 22);
      uctx.closePath();
      uctx.fill(); uctx.stroke();
      // Heavy twin carbine with glowing core
      uctx.fillStyle = '#2c3138';
      uctx.strokeStyle = '#121417';
      uctx.lineWidth = 1.4;
      uctx.fillRect(23, 3 + sway * 0.5, 5.2, 17);
      uctx.strokeRect(23, 3 + sway * 0.5, 5.2, 17);
      uctx.fillStyle = '#ffd666';
      uctx.fillRect(24.5, 5 + sway * 0.5, 2.2, 6);
      // Gilded pauldrons & chestplate
      uctx.fillStyle = '#d4962a';
      uctx.beginPath();
      uctx.ellipse(21, 21, 11.2, 7.6, 0, 0, Math.PI * 2);
      uctx.fill(); uctx.stroke();
      uctx.fillStyle = '#f5cb5c';
      uctx.beginPath();
      uctx.arc(13, 21, 4.2, 0, Math.PI * 2);
      uctx.arc(29, 21, 4.2, 0, Math.PI * 2);
      uctx.fill(); uctx.stroke();
      // Helmet + cyan tactical visor
      uctx.fillStyle = '#fff0b3';
      uctx.beginPath();
      uctx.arc(21, 17.5, 6.2, 0, Math.PI * 2);
      uctx.fill(); uctx.stroke();
      uctx.fillStyle = '#5eead4';
      uctx.fillRect(17, 13.2, 8, 2.5);
    } else if (kind === 'sniper') {
      // Tactical backpack
      uctx.fillStyle = '#3f362b';
      uctx.strokeStyle = '#15171a';
      uctx.lineWidth = 1.3;
      uctx.fillRect(15.5, 23, 11, 5.5);
      uctx.strokeRect(15.5, 23, 11, 5.5);
      // Long scoped precision rifle
      uctx.fillStyle = '#374151';
      uctx.fillRect(22.5, 1 + sway * 0.5, 3.4, 20);
      uctx.strokeRect(22.5, 1 + sway * 0.5, 3.4, 20);
      uctx.fillStyle = '#6cf0ff';
      uctx.fillRect(20.5, 7 + sway * 0.5, 2.6, 5.5);
      // Dark ghillie cloak shoulders
      uctx.fillStyle = '#28363b';
      uctx.beginPath();
      uctx.ellipse(21, 21.5 + sway * 0.3, 9.2, 6.5, 0, 0, Math.PI * 2);
      uctx.fill(); uctx.stroke();
      // Hooded bronze helm + optics
      uctx.fillStyle = '#c49d4a';
      uctx.beginPath();
      uctx.arc(21, 18, 5.5, 0, Math.PI * 2);
      uctx.fill(); uctx.stroke();
      uctx.fillStyle = '#7ef9ff';
      uctx.fillRect(18, 14, 6, 2);
    } else {
      // Ranger tactical pack
      uctx.fillStyle = '#4a3d2d';
      uctx.strokeStyle = '#16191e';
      uctx.lineWidth = 1.3;
      uctx.fillRect(16, 23, 10, 5);
      uctx.strokeRect(16, 23, 10, 5);
      // Carbine rifle
      uctx.fillStyle = '#d4a34c';
      uctx.fillRect(22.5, 4 + sway * 0.6, 3.4, 15);
      uctx.strokeRect(22.5, 4 + sway * 0.6, 3.4, 15);
      // Armored blue-steel coat + shoulder pads
      uctx.fillStyle = '#36657d';
      uctx.beginPath();
      uctx.ellipse(21, 21.5 + sway * 0.35, 9.2, 6.4, 0, 0, Math.PI * 2);
      uctx.fill(); uctx.stroke();
      uctx.fillStyle = '#538aa6';
      uctx.beginPath();
      uctx.arc(14, 21, 3.4, 0, Math.PI * 2);
      uctx.arc(28, 21, 3.4, 0, Math.PI * 2);
      uctx.fill(); uctx.stroke();
      // Steel helmet + visor gleam
      uctx.fillStyle = '#7ec8e3';
      uctx.beginPath();
      uctx.arc(21, 18, 5.6, 0, Math.PI * 2);
      uctx.fill(); uctx.stroke();
      uctx.fillStyle = '#dff7ff';
      uctx.fillRect(17.5, 14.2, 7, 2.1);
    }
    return Texture.from(uc);
  };
  const soldierFrames: [Texture, Texture] = [buildUnitFrame('ranger', 0), buildUnitFrame('ranger', 1)];
  const sniperFrames: [Texture, Texture] = [buildUnitFrame('sniper', 0), buildUnitFrame('sniper', 1)];
  const heroFrames: [Texture, Texture] = [buildUnitFrame('hero', 0), buildUnitFrame('hero', 1)];
  const titanFrames: [Texture, Texture] = ([0, 1] as const).map((frame) => {
    const [tc, tctx] = mkCanvas(48, 48);
    const swing = frame === 0 ? -2.0 : 2.0;
    tctx.fillStyle = 'rgba(0,0,0,0.48)';
    tctx.beginPath();
    tctx.ellipse(25, 27, 15, 11.5, 0, 0, Math.PI * 2);
    tctx.fill();
    // Heavy mech legs stepping
    tctx.fillStyle = '#1e293b';
    tctx.strokeStyle = '#0f172a';
    tctx.lineWidth = 1.6;
    tctx.fillRect(12, 26 + swing, 8, 9);
    tctx.strokeRect(12, 26 + swing, 8, 9);
    tctx.fillRect(28, 26 - swing, 8, 9);
    tctx.strokeRect(28, 26 - swing, 8, 9);
    // Armored torso chassis
    tctx.fillStyle = '#475569';
    tctx.lineWidth = 2.1;
    tctx.beginPath();
    tctx.roundRect(9, 14 + swing * 0.4, 30, 19, 6);
    tctx.fill(); tctx.stroke();
    // Left shield arm
    tctx.fillStyle = '#64748b';
    tctx.fillRect(5, 10 - swing * 0.6, 7, 14);
    tctx.strokeRect(5, 10 - swing * 0.6, 7, 14);
    // Right plasma cannon
    tctx.fillStyle = '#cbd5e1';
    tctx.fillRect(33, 3 + swing, 8, 21);
    tctx.strokeRect(33, 3 + swing, 8, 21);
    tctx.fillStyle = '#38bdf8';
    tctx.fillRect(35.5, 4 + swing, 3, 9);
    // Dome cockpit & glowing cyan visor
    tctx.fillStyle = '#94a3b8';
    tctx.beginPath();
    tctx.arc(24, 23, 9, 0, Math.PI * 2);
    tctx.fill(); tctx.stroke();
    tctx.fillStyle = '#38bdf8';
    tctx.fillRect(18, 17.5, 12, 3.8);
    tctx.fillStyle = '#e0f2fe';
    tctx.fillRect(20, 18.2, 8, 1.4);
    return Texture.from(tc);
  }) as [Texture, Texture];

  // Rally flag
  const [rc, rctx] = mkCanvas(48, 48);
  rctx.strokeStyle = 'rgba(110,210,245,0.6)';
  rctx.lineWidth = 2;
  rctx.beginPath();
  rctx.arc(24, 34, 10, 0, Math.PI * 2);
  rctx.stroke();
  rctx.strokeStyle = '#e8d298';
  rctx.lineWidth = 2.5;
  rctx.beginPath();
  rctx.moveTo(24, 34);
  rctx.lineTo(24, 8);
  rctx.stroke();
  rctx.fillStyle = '#5ec6e8';
  rctx.beginPath();
  rctx.moveTo(25, 8);
  rctx.lineTo(42, 14);
  rctx.lineTo(25, 21);
  rctx.closePath();
  rctx.fill();

  // Warm radial lantern glow
  const [gc, gctx] = mkCanvas(64, 64);
  const grad = gctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,212,128,0.55)');
  grad.addColorStop(0.45, 'rgba(240,168,72,0.18)');
  grad.addColorStop(1, 'rgba(240,150,50,0)');
  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, 64, 64);

  return {
    buildings,
    walls,
    turrets,
    mortarTurrets,
    flameTurrets: [buildFlameTurretTexture(1), buildFlameTurretTexture(2), buildFlameTurretTexture(3)],
    sawblade,
    zombie: zombieFrames[0][0],
    zombieFrames,
    soldier: soldierFrames[0],
    soldierFrames,
    sniper: sniperFrames[0],
    sniperFrames,
    hero: heroFrames[0],
    heroFrames,
    titan: titanFrames[0],
    titanFrames,
    rally: Texture.from(rc),
    glow: Texture.from(gc),
    padTiles: PAD / BS,
  };
}

/** Crisp toolbar icon matching the exact in-world building sprite. */
export function buildToolIcon(id: number): HTMLCanvasElement {
  const [c, ctx] = mkCanvas(64, 64);
  if (id > 0) {
    paintBuilding(ctx, id, id === B.WALL ? 10 : 0, 1, true);
  } else if (id === TOOL_RALLY) {
    ctx.strokeStyle = '#5ec6e8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(32, 46, 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#e8d298';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(32, 46);
    ctx.lineTo(32, 12);
    ctx.stroke();
    ctx.fillStyle = '#5ec6e8';
    ctx.beginPath();
    ctx.moveTo(34, 12);
    ctx.lineTo(54, 20);
    ctx.lineTo(34, 28);
    ctx.closePath();
    ctx.fill();
  } else if (id === TOOL_SOLDIER) {
    ctx.fillStyle = '#3b6a82';
    ctx.strokeStyle = '#1b1d20';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(32, 38, 16, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#7ec8e3';
    ctx.beginPath();
    ctx.arc(32, 26, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#d4a34c';
    ctx.fillRect(38, 10, 6, 22);
  } else if (id === TOOL_SNIPER) {
    ctx.fillStyle = '#2d3748';
    ctx.strokeStyle = '#14171c';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(32, 40, 16, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e8b64a';
    ctx.fillRect(36, 6, 6, 28);
    ctx.strokeRect(36, 6, 6, 28);
    ctx.fillStyle = '#6cf0ff';
    ctx.fillRect(32, 14, 5, 8);
    ctx.fillStyle = '#c4a052';
    ctx.beginPath();
    ctx.arc(32, 32, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (id === TOOL_TITAN) {
    ctx.fillStyle = '#475569';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(10, 22, 44, 26, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(42, 8, 9, 26);
    ctx.strokeRect(42, 8, 9, 26);
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.arc(30, 32, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(23, 26, 14, 5);
  } else {
    ctx.strokeStyle = '#e0564a';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(16, 16);
    ctx.lineTo(48, 48);
    ctx.moveTo(48, 16);
    ctx.lineTo(16, 48);
    ctx.stroke();
  }
  return c;
}
