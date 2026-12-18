export interface SimExports {
  memory: WebAssembly.Memory;
  init(seed: number): void;
  init_level(level: number, seed: number): void;
  step(): void;
  try_place(kind: number, x: number, y: number): number;
  upgrade_at(x: number, y: number): number;
  upg_cost(kind: number, level: number): number;
  call_wave_early(): number;
  repair_at(x: number, y: number): number;
  under_attack_at(x: number, y: number): number;
  repair_all(): number;
  demolish(x: number, y: number): number;
  train_soldier(): number;
  train_sniper(): number;
  train_titan(): number;
  set_stance(s: number): void;
  set_difficulty(d: number): void;
  toggle_target_mode(x: number, y: number): number;
  get_target_mode(x: number, y: number): number;
  trade_resources(dir: number): number;
  set_perks(mask: number): void;
  set_mutators(mask: number): void;
  svet_ptr(): number;
  poi_ptr(): number;
  poi_count(): number;
  upgrade_tech(id: number): number;
  tech_level(id: number): number;
  tech_cost(id: number): number;
  set_rally(x: number, y: number): number;
  spawn_stress(n: number): void;
  add_wood(v: number): void;
  set_sandbox(on: number): void;
  map_w(): number;
  map_h(): number;
  terrain_ptr(): number;
  buildable_ptr(): number;
  vis_ptr(): number;
  z_count(): number;
  zx_ptr(): number;
  zy_ptr(): number;
  zpx_ptr(): number;
  zpy_ptr(): number;
  zkind_ptr(): number;
  s_count(): number;
  sx_ptr(): number;
  sy_ptr(): number;
  spx_ptr(): number;
  spy_ptr(): number;
  shp_ptr(): number;
  skind_ptr(): number;
  sgarrison_ptr(): number;
  stx_ptr(): number;
  sty_ptr(): number;
  command_soldier(idx: number, x: number, y: number): number;
  ungarrison_at(x: number, y: number): number;
  civ_ptr(): number;
  civ_count(): number;
  hero_shockwave(): number;
  hero_rally_cry(): number;
  boss_ptr(): number;
  boss_count(): number;
  get_seed(): number;
  clear_blds_for_load(): void;
  place_saved_bld(kind: number, level: number, x: number, y: number, hp: number): void;
  spawn_saved_soldier(x: number, y: number, kind: number): void;
  restore_state(time: number, wood: number, nextWave: number, kills: number, breaches: number, t0: number, t1: number, t2: number, t3: number): void;
  bld_ptr(): number;
  bld_count(): number;
  shots_ptr(): number;
  shots_count(): number;
  stats_ptr(): number;
  sawmill_wood_at(x: number, y: number): number;
  set_stone(v: number): void;
  set_stump(x: number, y: number): void;
  set_bld_build(x: number, y: number, p: number): void;
  mark_poi_claimed(i: number): void;
  poi_claimed_mask(): number;
  train_q_ptr(): number;
  train_q_len(): number;
  push_train_q(kind: number): void;
  binfo(kind: number, field: number): number;
}

export const S = {
  wood: 0, woodRate: 1, workersUsed: 2, workersCap: 3, foodUsed: 4, foodCap: 5, powerUsed: 6, powerCap: 7,
  day: 8, dayFrac: 9, waveIn: 10, waveSize: 11, zombies: 12, waveZombies: 13, state: 14, kills: 15,
  buildings: 16, time: 17, finalDay: 18, waveDirs: 19, version: 20, waveIndex: 21, waveCount: 22,
  soldiers: 23, breaches: 24, rallyX: 25, rallyY: 26, damaged: 27, levelId: 28, heroCd1: 29, heroCd2: 30, rallyBuff: 31,
  stone: 32, stoneRate: 33, poisClaimed: 34, stance: 35,
  dmgTowers: 36, dmgSquad: 37, dmgSpecial: 38, peakZombies: 39, airdropsClaimed: 40, unitCap: 41,
  hqLevel: 42, trainQ: 43, trainProg: 44, trainKind: 45, terrainVer: 46,
} as const;

export const BF = {
  cost: 0, hp: 1, workers: 2, food: 3, power: 4, size: 5, range: 6, damage: 7, cooldown: 8, splash: 9, upgCost: 10, reqHq: 11, buildTime: 12,
} as const;

/** Thin wrapper around the Rust/WASM simulation; exposes zero-copy views into its memory. */
export class Sim {
  readonly w: number;
  readonly h: number;
  private constructor(readonly ex: SimExports) {
    this.w = ex.map_w();
    this.h = ex.map_h();
  }

  static async load(url: string): Promise<Sim> {
    const bytes = await (await fetch(url)).arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new Sim(instance.exports as unknown as SimExports);
  }

  private get buf() {
    return this.ex.memory.buffer;
  }
  f32(ptr: number, len: number) {
    return new Float32Array(this.buf, ptr, len);
  }
  u8(ptr: number, len: number) {
    return new Uint8Array(this.buf, ptr, len);
  }
  stats() {
    return this.f32(this.ex.stats_ptr(), 47);
  }
  terrain() {
    return this.u8(this.ex.terrain_ptr(), this.w * this.h);
  }
  buildable() {
    return this.u8(this.ex.buildable_ptr(), this.w * this.h);
  }
  vis() {
    return this.u8(this.ex.vis_ptr(), this.w * this.h);
  }
  buildings() {
    return this.f32(this.ex.bld_ptr(), this.ex.bld_count() * 8);
  }
  shots() {
    return this.f32(this.ex.shots_ptr(), this.ex.shots_count() * 5);
  }
  bosses() {
    return this.f32(this.ex.boss_ptr(), this.ex.boss_count() * 4);
  }
  civs() {
    return this.f32(this.ex.civ_ptr(), this.ex.civ_count() * 6);
  }
  pois() {
    return this.f32(this.ex.poi_ptr(), this.ex.poi_count() * 3);
  }
  zombies() {
    const n = this.ex.z_count();
    const e = this.ex;
    return {
      n,
      x: this.f32(e.zx_ptr(), n),
      y: this.f32(e.zy_ptr(), n),
      px: this.f32(e.zpx_ptr(), n),
      py: this.f32(e.zpy_ptr(), n),
      kind: this.u8(e.zkind_ptr(), n),
    };
  }
  soldiers() {
    const n = this.ex.s_count();
    const e = this.ex;
    return {
      n,
      x: this.f32(e.sx_ptr(), n),
      y: this.f32(e.sy_ptr(), n),
      px: this.f32(e.spx_ptr(), n),
      py: this.f32(e.spy_ptr(), n),
      hp: this.f32(e.shp_ptr(), n),
      kind: this.u8(e.skind_ptr(), n),
      vet: this.u8(e.svet_ptr(), n),
      garrison: new Int32Array(this.buf, e.sgarrison_ptr(), n),
      tx: this.f32(e.stx_ptr(), n),
      ty: this.f32(e.sty_ptr(), n),
    };
  }
}
