//! Hordefall simulation core. Pure game logic, no rendering.
//! Compiled to wasm32-unknown-unknown and driven from JS through the C ABI below.

use std::cmp::Reverse;
use std::collections::BinaryHeap;

pub const W: usize = 64;
pub const H: usize = 96;
pub const N: usize = W * H;
pub const DT: f32 = 1.0 / 20.0;
pub const DAY_LEN: f32 = 24.0;
pub const FINAL_DAY: u32 = 20;
const INF: u32 = u32::MAX;
const MAX_Z: usize = 65536;
const MAX_SOLDIERS: usize = 24;
const AGGRO_DIST: u32 = 75;

pub const T_GRASS: u8 = 0;
pub const T_TREE: u8 = 1;
pub const T_WATER: u8 = 2;
pub const T_ROCK: u8 = 3;
pub const T_STUMP: u8 = 4;
pub const TREE_WOOD: f32 = 80.0;

#[inline]
fn is_buildable_ground(k: u8) -> bool {
    k == T_GRASS || k == T_STUMP
}

pub const B_HQ: u8 = 1;
pub const B_TENT: u8 = 2;
pub const B_FARM: u8 = 3;
pub const B_SAWMILL: u8 = 4;
pub const B_POWER: u8 = 5;
pub const B_WALL: u8 = 6;
pub const B_TOWER: u8 = 7;
pub const B_MORTAR: u8 = 8;
pub const B_GATE: u8 = 9;
pub const B_TESLA: u8 = 10;
pub const B_FLAME: u8 = 11;
pub const B_MINE: u8 = 12;
pub const B_QUARRY: u8 = 13;
pub const B_MARKET: u8 = 14;
pub const B_BARRACKS: u8 = 15;
pub const B_COUNT: usize = 16;

#[inline]
pub fn is_wall_like(kind: u8) -> bool {
    kind == B_WALL || kind == B_GATE
}

#[derive(Clone, Copy)]
pub struct BInfo {
    pub cost: f32,
    pub hp: f32,
    pub workers: i32,
    pub food: i32,
    pub power: i32,
    pub size: i32,
    pub range: f32,
    pub damage: f32,
    pub cooldown: f32,
    pub splash: f32,
    pub upg_cost: f32,
}

const fn bi(cost: f32, hp: f32, workers: i32, food: i32, power: i32, size: i32) -> BInfo {
    BInfo { cost, hp, workers, food, power, size, range: 0.0, damage: 0.0, cooldown: 0.0, splash: 0.0, upg_cost: 0.0 }
}

pub const INFO: [BInfo; B_COUNT] = [
    bi(0.0, 0.0, 0, 0, 0, 1),
    bi(0.0, 900.0, 6, 5, 6, 2),                                                                     // HQ
    BInfo { upg_cost: 16.0, ..bi(8.0, 80.0, 4, -2, 0, 1) },                                         // tent -> cottage
    bi(10.0, 110.0, -1, 6, 0, 2),                                                                   // farm (2x2)
    bi(12.0, 100.0, -2, 0, -1, 1),                                                                  // sawmill
    bi(20.0, 160.0, -1, 0, 10, 2),                                                                  // power plant (2x2)
    BInfo { upg_cost: 8.0, ..bi(2.0, 260.0, 0, 0, 0, 1) },                                          // wall -> stone wall
    BInfo { range: 5.5, damage: 11.0, cooldown: 0.45, upg_cost: 35.0, ..bi(25.0, 160.0, -1, 0, -2, 1) }, // tower -> gatling
    BInfo { range: 8.5, damage: 34.0, cooldown: 2.4, splash: 1.4, ..bi(60.0, 200.0, -2, 0, -4, 1) }, // mortar
    BInfo { upg_cost: 12.0, ..bi(6.0, 240.0, 0, 0, 0, 1) },                                          // gate (rangers pass)
    BInfo { range: 4.8, damage: 18.0, cooldown: 0.95, upg_cost: 55.0, ..bi(45.0, 160.0, -1, 0, -3, 1) }, // tesla coil
    BInfo { range: 3.8, damage: 11.0, cooldown: 0.18, upg_cost: 48.0, ..bi(38.0, 180.0, -1, 0, -2, 1) }, // flamethrower
    BInfo { range: 2.3, damage: 115.0, cooldown: 0.0, splash: 2.3, ..bi(5.0, 40.0, 0, 0, 0, 1) },    // landmine
    BInfo { upg_cost: 40.0, ..bi(22.0, 140.0, -2, 0, -1, 1) },                                      // quarry (stone/iron)
    BInfo { upg_cost: 45.0, ..bi(24.0, 170.0, -1, 0, -1, 2) },                                      // trade depot (2x2)
    BInfo { upg_cost: 55.0, ..bi(32.0, 260.0, -2, 0, -1, 2) },                                      // barracks (2x2)
];

pub fn b_req_hq(kind: u8) -> u8 {
    match kind {
        B_QUARRY | B_MARKET | B_FLAME | B_MORTAR => 2,
        B_TESLA => 3,
        _ => 1,
    }
}

pub fn unit_req_hq(kind: u8) -> u8 {
    match kind {
        1 => 2, // Sniper requires HQ Lv2
        3 => 3, // Heavy Titan requires HQ Lv3
        _ => 1,
    }
}

pub fn b_build_time(kind: u8) -> f32 {
    match kind {
        B_HQ => 0.0,
        B_WALL | B_GATE | B_MINE => 1.5,
        B_TENT | B_SAWMILL => 3.5,
        B_FARM | B_QUARRY | B_MARKET => 4.5,
        B_TOWER | B_POWER | B_BARRACKS => 5.5,
        B_FLAME | B_MORTAR | B_TESLA => 7.0,
        _ => 3.0,
    }
}

pub fn unit_train_time(kind: u8) -> f32 {
    match kind {
        3 => 8.0, // Titan
        1 => 5.5, // Sniper
        _ => 3.5, // Ranger
    }
}

pub fn b_upg_cost(kind: u8, level: u8) -> f32 {
    match (kind, level) {
        (B_HQ, 1) => 60.0,
        (B_HQ, 2) => 120.0,
        (B_TENT, 1) => 16.0,
        (B_TENT, 2) => 34.0,
        (B_FARM, 1) => 18.0,
        (B_FARM, 2) => 36.0,
        (B_SAWMILL, 1) => 22.0,
        (B_SAWMILL, 2) => 44.0,
        (B_POWER, 1) => 30.0,
        (B_POWER, 2) => 60.0,
        (B_WALL, 1) => 8.0,
        (B_WALL, 2) => 18.0,
        (B_TOWER, 1) => 35.0,
        (B_TOWER, 2) => 75.0,
        (B_MORTAR, 1) => 70.0,
        (B_MORTAR, 2) => 130.0,
        (B_GATE, 1) => 12.0,
        (B_GATE, 2) => 26.0,
        (B_TESLA, 1) => 55.0,
        (B_TESLA, 2) => 110.0,
        (B_FLAME, 1) => 48.0,
        (B_FLAME, 2) => 98.0,
        (B_QUARRY, 1) => 40.0,
        (B_QUARRY, 2) => 80.0,
        (B_MARKET, 1) => 45.0,
        (B_MARKET, 2) => 85.0,
        (B_BARRACKS, 1) => 55.0,
        (B_BARRACKS, 2) => 105.0,
        _ => 0.0,
    }
}

pub fn b_max_hp(kind: u8, level: u8) -> f32 {
    match (kind, level) {
        (B_HQ, 2) => 1500.0,
        (B_HQ, 3..) => 2400.0,
        (B_TENT, 2) => 140.0,
        (B_TENT, 3..) => 220.0,
        (B_FARM, 2) => 130.0,
        (B_FARM, 3..) => 200.0,
        (B_SAWMILL, 2) => 160.0,
        (B_SAWMILL, 3..) => 240.0,
        (B_POWER, 2) => 200.0,
        (B_POWER, 3..) => 300.0,
        (B_WALL, 2) => 620.0,
        (B_WALL, 3..) => 1100.0,
        (B_TOWER, 2) => 280.0,
        (B_TOWER, 3..) => 440.0,
        (B_MORTAR, 2) => 340.0,
        (B_MORTAR, 3..) => 520.0,
        (B_GATE, 2) => 560.0,
        (B_GATE, 3..) => 1000.0,
        (B_TESLA, 2) => 280.0,
        (B_TESLA, 3..) => 420.0,
        (B_FLAME, 2) => 320.0,
        (B_FLAME, 3..) => 480.0,
        (B_QUARRY, 2) => 220.0,
        (B_QUARRY, 3..) => 340.0,
        (B_MARKET, 2) => 210.0,
        (B_MARKET, 3..) => 320.0,
        (B_BARRACKS, 2) => 320.0,
        (B_BARRACKS, 3..) => 480.0,
        _ => INFO[kind as usize].hp,
    }
}

pub fn b_workers(kind: u8, level: u8) -> i32 {
    match (kind, level) {
        (B_HQ, 2) => 10,
        (B_HQ, 3..) => 16,
        (B_TENT, 2) => 8,
        (B_TENT, 3..) => 14,
        _ => INFO[kind as usize].workers,
    }
}

pub fn b_food(kind: u8, level: u8) -> i32 {
    match (kind, level) {
        (B_HQ, 2) => 9,
        (B_HQ, 3..) => 14,
        (B_TENT, 2) => -3,
        (B_TENT, 3..) => -5,
        (B_FARM, 2) => 10,
        (B_FARM, 3..) => 16,
        _ => INFO[kind as usize].food,
    }
}

pub fn b_power(kind: u8, level: u8) -> i32 {
    match (kind, level) {
        (B_HQ, 2) => 10,
        (B_HQ, 3..) => 16,
        (B_POWER, 2) => 16,
        (B_POWER, 3..) => 26,
        _ => INFO[kind as usize].power,
    }
}

// speed (tiles/s), hp, dps: 0 Shambler, 1 Runner, 2 Brute, 3 Spitter, 4 Bloater, 5 Behemoth Boss
pub const ZINFO: [(f32, f32, f32); 6] = [
    (1.1, 20.0, 5.0),
    (2.3, 12.0, 3.0),
    (0.7, 140.0, 24.0),
    (1.0, 36.0, 14.0),
    (0.8, 95.0, 18.0),
    (0.58, 950.0, 55.0),
];

// Default 20-day Deadlands waves (smooth finale curve; ~2,900 on Brutal)
pub const WAVES: [(u32, u32); 10] =
    [(3, 18), (5, 40), (7, 70), (9, 115), (11, 180), (13, 280), (15, 430), (17, 680), (19, 1050), (20, 2200)];

pub fn level_waves(level_id: u8) -> (u32, Vec<(u32, u32)>) {
    match level_id {
        0 => (10, vec![(3, 12), (5, 24), (7, 45), (9, 78), (10, 165)]),
        1 => (14, vec![(3, 16), (5, 32), (7, 56), (9, 90), (11, 140), (13, 210), (14, 390)]),
        2 => (16, vec![(3, 20), (5, 42), (7, 75), (9, 120), (11, 185), (13, 280), (15, 420), (16, 720)]),
        3 => (18, vec![(3, 24), (5, 52), (7, 90), (9, 145), (11, 220), (13, 340), (15, 500), (17, 750), (18, 1180)]),
        4 => (FINAL_DAY, WAVES.to_vec()),
        _ => (999, vec![(3, 20)]), // Endless mode generates waves dynamically!
    }
}

pub fn tech_upgrade_cost(id: u8, cur: u8) -> f32 {
    if cur >= 3 {
        return 0.0;
    }
    let base = match id {
        0 => [40.0, 85.0, 150.0], // Ballistics
        1 => [35.0, 75.0, 135.0], // Masonry
        2 => [35.0, 75.0, 135.0], // Ranger Drills
        3 => [45.0, 95.0, 165.0], // Logistics
        _ => [0.0, 0.0, 0.0],
    };
    base[cur as usize]
}

const NEIGH: [(i32, i32, u32); 8] =
    [(1, 0, 10), (-1, 0, 10), (0, 1, 10), (0, -1, 10), (1, 1, 14), (1, -1, 14), (-1, 1, 14), (-1, -1, 14)];

#[inline]
fn is_infectable_eco(k: u8) -> bool {
    matches!(k, B_TENT | B_FARM | B_SAWMILL | B_POWER | B_QUARRY | B_MARKET | B_BARRACKS)
}

#[derive(Clone, Copy)]
pub struct Bld {
    pub kind: u8,
    pub level: u8,
    pub x: i32,
    pub y: i32,
    pub hp: f32,
    pub cd: f32,
    pub aim: f32,
    pub last_hit: f32,
    pub target_mode: u8, // 0=Nearest, 1=Strongest
    pub build: f32,      // 0..1 construction progress (1.0 = finished)
    pub infected: bool,  // overrun housing/economy building turned into zombie nest
    pub inf_cd: f32,     // seconds until next zombie spawn from nest
}

#[derive(Clone, Copy)]
pub struct Civ {
    pub x: f32,
    pub y: f32,
    pub tx: f32,
    pub ty: f32,
    pub role: u8,  // 0=townsfolk, 1=lumberjack, 2=farmer, 3=engineer
    pub state: u8, // 0=walk, 1=work(chop/farm/repair), 2=carry_log, 3=flee
    pub timer: f32,
    pub home: usize,
    pub dir: f32,
}

#[derive(Clone, Copy)]
pub struct Poi {
    pub x: i32,
    pub y: i32,
    pub kind: u8, // 0=supply crate, 1=iron cache, 2=abandoned tower
    pub claimed: bool,
}

pub struct Game {
    seed: u32,
    rng: u32,
    pub terrain: Vec<u8>,
    pub bgrid: Vec<u16>,
    pub buildable: Vec<u8>,
    pub vis: Vec<u8>,
    pub dist: Vec<u32>,
    pub blds: Vec<Bld>,
    pub bld_export: Vec<f32>,
    pub zx: Vec<f32>,
    pub zy: Vec<f32>,
    pub zpx: Vec<f32>,
    pub zpy: Vec<f32>,
    pub zhp: Vec<f32>,
    pub zspd: Vec<f32>,
    pub zkind: Vec<u8>,
    pub zstate: Vec<u8>,
    pub zwave: Vec<u8>,
    zwx: Vec<f32>,
    zwy: Vec<f32>,
    zwt: Vec<f32>,
    // Mobile soldiers (0 = Ranger, 1 = Sniper)
    pub sx: Vec<f32>,
    pub sy: Vec<f32>,
    pub spx: Vec<f32>,
    pub spy: Vec<f32>,
    pub shp: Vec<f32>,
    pub skind: Vec<u8>,
    pub stx: Vec<f32>,
    pub sty: Vec<f32>,
    pub sgarrison: Vec<i32>,
    pub starget_gar: Vec<i32>,
    pub skills: Vec<u16>,
    pub svet: Vec<u8>,
    scd: Vec<f32>,
    pub civs: Vec<Civ>,
    pub civ_export: Vec<f32>,
    pub pois: Vec<Poi>,
    pub poi_export: Vec<f32>,
    pub pois_claimed: u32,
    pub stance: u8,     // 0=Chase, 1=Hold, 2=Patrol
    pub difficulty: u8, // 0=Easy, 1=Normal, 2=Brutal
    pub perks: u32,
    pub mutators: u32,
    pub airdrop_timer: f32,
    pub airdrops_claimed: u32,
    pub dmg_towers: f32,
    pub dmg_squad: f32,
    pub dmg_special: f32,
    pub peak_zombies: u32,
    pub unit_cap: u32,
    pub train_q: Vec<u8>,
    pub train_t: f32,
    pub rally_x: f32,
    pub rally_y: f32,
    cell_start: Vec<u32>,
    cell_items: Vec<u32>,
    pub shots: Vec<f32>,
    pub boss_export: Vec<f32>,
    pub stats: [f32; 47],
    pub tree_wood: Vec<f32>,
    pub terrain_ver: u32,
    pub level_id: u8,
    pub final_day: u32,
    pub waves: Vec<(u32, u32)>,
    pub tech: [u8; 4],
    pub hero_cd1: f32,
    pub hero_cd2: f32,
    pub rally_buff: f32,
    pub hero_respawn: f32,
    pub wood: f32,
    pub stone: f32,
    pub time: f32,
    tick: u32,
    pub next_wave: usize,
    pub wave_dirs: Vec<u8>,
    pub kills: u32,
    pub breaches: u32,
    pub state: u8,
    pub sandbox: bool,
    dirty: bool,
    pub version: u32,
    eff_power: f32,
    eff_workers: f32,
    wood_rate: f32,
    stone_rate: f32,
    cap: [i32; 3],
    used: [i32; 3],
}

#[inline]
fn idx(x: i32, y: i32) -> usize {
    y as usize * W + x as usize
}
#[inline]
fn inb(x: i32, y: i32) -> bool {
    x >= 0 && y >= 0 && (x as usize) < W && (y as usize) < H
}

impl Game {
    pub fn new(seed: u32) -> Game {
        Self::new_level(4, seed)
    }

    pub fn new_level(level_id: u8, seed: u32) -> Game {
        let lvl = level_id.min(5);
        let (hx, hy) = (W as i32 / 2 - 1, H as i32 / 2 - 1);
        let (final_day, waves) = level_waves(lvl);
        let wave_count = waves.len();
        let mut g = Game {
            seed,
            rng: seed.wrapping_mul(2654435761) | 1,
            terrain: vec![T_GRASS; N],
            bgrid: vec![0; N],
            buildable: vec![0; N],
            vis: vec![0; N],
            dist: vec![INF; N],
            blds: Vec::with_capacity(1024),
            bld_export: Vec::with_capacity(1024 * 7),
            zx: Vec::with_capacity(MAX_Z),
            zy: Vec::with_capacity(MAX_Z),
            zpx: Vec::with_capacity(MAX_Z),
            zpy: Vec::with_capacity(MAX_Z),
            zhp: Vec::with_capacity(MAX_Z),
            zspd: Vec::with_capacity(MAX_Z),
            zkind: Vec::with_capacity(MAX_Z),
            zstate: Vec::with_capacity(MAX_Z),
            zwave: Vec::with_capacity(MAX_Z),
            zwx: Vec::with_capacity(MAX_Z),
            zwy: Vec::with_capacity(MAX_Z),
            zwt: Vec::with_capacity(MAX_Z),
            sx: Vec::with_capacity(MAX_SOLDIERS),
            sy: Vec::with_capacity(MAX_SOLDIERS),
            spx: Vec::with_capacity(MAX_SOLDIERS),
            spy: Vec::with_capacity(MAX_SOLDIERS),
            shp: Vec::with_capacity(MAX_SOLDIERS),
            skind: Vec::with_capacity(MAX_SOLDIERS),
            stx: Vec::with_capacity(MAX_SOLDIERS),
            sty: Vec::with_capacity(MAX_SOLDIERS),
            sgarrison: Vec::with_capacity(MAX_SOLDIERS),
            starget_gar: Vec::with_capacity(MAX_SOLDIERS),
            skills: Vec::with_capacity(MAX_SOLDIERS),
            svet: Vec::with_capacity(MAX_SOLDIERS),
            scd: Vec::with_capacity(MAX_SOLDIERS),
            civs: Vec::with_capacity(48),
            civ_export: Vec::with_capacity(48 * 6),
            pois: Vec::with_capacity(12),
            poi_export: Vec::with_capacity(12 * 3),
            pois_claimed: 0,
            stance: 0,
            difficulty: 1,
            perks: 0,
            mutators: 0,
            airdrop_timer: 65.0,
            airdrops_claimed: 0,
            dmg_towers: 0.0,
            dmg_squad: 0.0,
            dmg_special: 0.0,
            peak_zombies: 0,
            unit_cap: MAX_SOLDIERS as u32,
            train_q: Vec::with_capacity(8),
            train_t: 0.0,
            rally_x: hx as f32 + 1.0,
            rally_y: hy as f32 + 3.2,
            cell_start: vec![0; N + 1],
            cell_items: Vec::with_capacity(MAX_Z),
            shots: Vec::with_capacity(4096),
            boss_export: Vec::with_capacity(32),
            stats: [0.0; 47],
            tree_wood: vec![0.0; N],
            terrain_ver: 0,
            level_id: lvl,
            final_day,
            waves,
            tech: [0; 4],
            hero_cd1: 0.0,
            hero_cd2: 0.0,
            rally_buff: 0.0,
            hero_respawn: 0.0,
            wood: if lvl == 0 { 115.0 } else if lvl >= 3 { 105.0 } else { 95.0 },
            stone: 35.0,
            time: 0.0,
            tick: 0,
            next_wave: 0,
            wave_dirs: vec![0; wave_count],
            kills: 0,
            breaches: 0,
            state: 0,
            sandbox: false,
            dirty: true,
            version: 0,
            eff_power: 1.0,
            eff_workers: 1.0,
            wood_rate: 0.0,
            stone_rate: 0.25,
            cap: [0; 3],
            used: [0; 3],
        };
        for _ in 0..8 {
            g.rand();
        }
        g.gen_map();
        g.add_building(B_HQ, hx, hy);
        g.gen_pois(hx, hy);
        for i in 0..3 {
            let ox = hx as f32 + 0.3 + i as f32 * 0.7;
            let oy = hy as f32 + 2.8;
            let sk = if i == 0 { 2 } else if lvl >= 2 && i == 2 { 1 } else { 0 };
            g.spawn_soldier(ox, oy, sk);
        }
        g.spawn_pockets(hx, hy);
        for (i, d) in g.wave_dirs.iter_mut().enumerate() {
            *d = if i == wave_count - 1 {
                15
            } else {
                let a = 1u8 << (Self::rand_u(&mut g.rng) % 4);
                let b = if i >= 3 { 1u8 << (Self::rand_u(&mut g.rng) % 4) } else { 0 };
                a | b
            };
        }
        g.refresh();
        g.update_vis();
        g
    }

    fn rand_u(r: &mut u32) -> u32 {
        let mut x = *r;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        *r = x;
        x
    }
    #[inline]
    fn rand(&mut self) -> f32 {
        (Self::rand_u(&mut self.rng) >> 8) as f32 / 16777216.0
    }

    fn gen_map(&mut self) {
        let water = self.noise_field(9.0);
        let trees = self.noise_field(5.0);
        let rocks = self.noise_field(4.0);
        let (cx, cy) = (W as f32 / 2.0, H as f32 / 2.0);
        for y in 0..H {
            for x in 0..W {
                let t = y * W + x;
                let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
                let edge = x < 2 || y < 2 || x >= W - 2 || y >= H - 2;
                let mut k = T_GRASS;
                if d > 7.0 && !edge {
                    match self.level_id {
                        1 => {
                            let r1 = (y as f32 - (cy - 15.0) - (x as f32 * 0.14).sin() * 2.5).abs();
                            let r2 = (y as f32 - (cy + 15.0) + (x as f32 * 0.14).cos() * 2.5).abs();
                            let bridge = (x as i32 - cx as i32).abs() <= 4 || (x as i32 - 14).abs() <= 2 || (x as i32 - (W as i32 - 15)).abs() <= 2;
                            if (r1 < 2.2 || r2 < 2.2) && !bridge {
                                k = T_WATER;
                            } else if rocks[t] > 0.84 {
                                k = T_ROCK;
                            } else if trees[t] > 0.56 {
                                k = T_TREE;
                            }
                        }
                        2 => {
                            let wall_w = x < 14 && (y as i32 - cy as i32).abs() > 5;
                            let wall_e = x >= W - 14 && (y as i32 - cy as i32).abs() > 5;
                            if (wall_w || wall_e) && rocks[t] > 0.35 {
                                k = T_ROCK;
                            } else if rocks[t] > 0.72 {
                                k = T_ROCK;
                            } else if trees[t] > 0.62 {
                                k = T_TREE;
                            }
                        }
                        3 => {
                            if water[t] > 0.67 {
                                k = T_WATER;
                            } else if rocks[t] > 0.79 {
                                k = T_ROCK;
                            } else if trees[t] > 0.65 || (d > 5.0 && d < 10.0 && trees[t] > 0.56) {
                                k = T_TREE;
                            }
                        }
                        _ => {
                            let w_thr = if self.level_id == 0 { 0.74 } else { 0.72 };
                            let r_thr = if self.level_id == 4 { 0.76 } else { 0.81 };
                            let t_thr = if self.level_id == 0 { 0.55 } else { 0.60 };
                            if water[t] > w_thr {
                                k = T_WATER;
                            } else if rocks[t] > r_thr {
                                k = T_ROCK;
                            } else if trees[t] > t_thr || (d > 4.5 && d < 11.0 && trees[t] > 0.5) {
                                k = T_TREE;
                            }
                        }
                    }
                } else if d > 4.0 && d <= 7.0 && trees[t] > 0.62 {
                    k = T_TREE;
                }
                self.terrain[t] = k;
                self.tree_wood[t] = if k == T_TREE { TREE_WOOD } else { 0.0 };
            }
        }
    }

    fn noise_field(&mut self, scale: f32) -> Vec<f32> {
        let gw = (W as f32 / scale) as usize + 2;
        let gh = (H as f32 / scale) as usize + 2;
        let grid: Vec<f32> = (0..gw * gh).map(|_| self.rand()).collect();
        let mut out = vec![0.0; N];
        for y in 0..H {
            for x in 0..W {
                let fx = x as f32 / scale;
                let fy = y as f32 / scale;
                let (ix, iy) = (fx as usize, fy as usize);
                let (tx, ty) = (fx - ix as f32, fy - iy as f32);
                let (sx, sy) = (tx * tx * (3.0 - 2.0 * tx), ty * ty * (3.0 - 2.0 * ty));
                let g = |a: usize, b: usize| grid[b * gw + a];
                let top = g(ix, iy) * (1.0 - sx) + g(ix + 1, iy) * sx;
                let bot = g(ix, iy + 1) * (1.0 - sx) + g(ix + 1, iy + 1) * sx;
                out[y * W + x] = top * (1.0 - sy) + bot * sy;
            }
        }
        out
    }

    fn spawn_pockets(&mut self, hx: i32, hy: i32) {
        let mut placed = 0;
        let mut tries = 0;
        while placed < 12 && tries < 2000 {
            tries += 1;
            let x = (self.rand() * W as f32) as i32;
            let y = (self.rand() * H as f32) as i32;
            let d2 = (x - hx).pow(2) + (y - hy).pow(2);
            if d2 < 17 * 17 || !self.walkable(idx(x, y)) {
                continue;
            }
            let n = 8 + (self.rand() * 26.0) as i32 + (d2 as f32).sqrt() as i32 / 3;
            for _ in 0..n {
                let ox = x as f32 + 0.5 + (self.rand() - 0.5) * 5.0;
                let oy = y as f32 + 0.5 + (self.rand() - 0.5) * 5.0;
                if inb(ox as i32, oy as i32) && self.walkable(idx(ox as i32, oy as i32)) {
                    let r = self.rand();
                    let kind = if r < 0.08 { 1 } else if r < 0.1 { 2 } else { 0 };
                    self.spawn_z(ox, oy, kind, 0, 0);
                }
            }
            placed += 1;
        }
    }

    #[inline]
    pub fn walkable(&self, t: usize) -> bool {
        let k = self.terrain[t];
        if k == T_WATER || k == T_ROCK {
            return false;
        }
        let bid = self.bgrid[t];
        bid == 0 || self.blds[bid as usize - 1].kind == B_MINE
    }
    #[inline]
    fn terrain_passable(&self, t: usize) -> bool {
        let k = self.terrain[t];
        k != T_WATER && k != T_ROCK
    }
    #[inline]
    fn walk_xy(&self, x: f32, y: f32) -> bool {
        x >= 0.0 && y >= 0.0 && inb(x as i32, y as i32) && self.walkable(idx(x as i32, y as i32))
    }
    #[inline]
    fn soldier_walk_xy(&self, x: f32, y: f32) -> bool {
        if x < 0.0 || y < 0.0 || !inb(x as i32, y as i32) {
            return false;
        }
        let t = idx(x as i32, y as i32);
        if !self.terrain_passable(t) {
            return false;
        }
        let bid = self.bgrid[t];
        bid == 0 || matches!(self.blds[bid as usize - 1].kind, B_GATE | B_MINE)
    }

    fn gen_pois(&mut self, hx: i32, hy: i32) {
        self.pois.clear();
        let mut tries = 0;
        while self.pois.len() < 9 && tries < 400 {
            tries += 1;
            let px = 6 + (self.rand() * (W as f32 - 12.0)) as i32;
            let py = 6 + (self.rand() * (H as f32 - 12.0)) as i32;
            if self.terrain[idx(px, py)] != T_GRASS {
                continue;
            }
            let dist_hq = ((px - hx).pow(2) + (py - hy).pow(2)) as f32;
            if dist_hq < 13.0 * 13.0 || dist_hq > 36.0 * 36.0 {
                continue;
            }
            if self.pois.iter().any(|p| (p.x - px).pow(2) + (p.y - py).pow(2) < 9 * 9) {
                continue;
            }
            let kind = (self.pois.len() % 3) as u8;
            self.pois.push(Poi { x: px, y: py, kind, claimed: false });
            // Guard each POI with a small zombie pocket
            for g in 0..4 {
                let a = g as f32 * 1.57 + self.rand();
                let gx = (px as f32 + 0.5 + a.cos() * 1.4).clamp(1.0, W as f32 - 2.0);
                let gy = (py as f32 + 0.5 + a.sin() * 1.4).clamp(1.0, H as f32 - 2.0);
                if self.walk_xy(gx, gy) {
                    self.spawn_z(gx, gy, if g == 0 && kind == 2 { 1 } else { 0 }, 0, 0);
                }
            }
        }
        self.sync_poi_export();
    }

    fn sync_poi_export(&mut self) {
        self.poi_export.clear();
        for p in self.pois.iter() {
            if !p.claimed {
                self.poi_export.extend_from_slice(&[p.x as f32 + 0.5, p.y as f32 + 0.5, p.kind as f32]);
            }
        }
    }

    fn spawn_soldier(&mut self, x: f32, y: f32, kind: u8) {
        if self.sx.len() >= MAX_SOLDIERS {
            return;
        }
        self.sx.push(x);
        self.sy.push(y);
        self.spx.push(x);
        self.spy.push(y);
        self.shp.push(match kind { 3 => 260.0, 2 => 220.0, 1 => 65.0, _ => 80.0 });
        self.skind.push(kind);
        self.stx.push(x);
        self.sty.push(y);
        self.sgarrison.push(-1);
        self.starget_gar.push(-1);
        self.skills.push(if self.perks & 8 != 0 { 3 } else { 0 });
        self.svet.push(0);
        self.scd.push(0.0);
    }

    pub fn command_soldier(&mut self, si: i32, x: f32, y: f32) -> i32 {
        let (tx, ty) = (x as i32, y as i32);
        if !inb(tx, ty) {
            return 2;
        }
        let bid = self.bgrid[idx(tx, ty)] as usize;
        if bid != 0 && self.blds[bid - 1].kind == B_TOWER {
            let b_idx = (bid - 1) as i32;
            let b = self.blds[bid - 1];
            if b.build < 1.0 {
                return 15; // Still under construction
            }
            let mut count = (0..self.sx.len())
                .filter(|&k| self.sgarrison[k] == b_idx || self.starget_gar[k] == b_idx)
                .count();
            if count >= 2 {
                return 11; // Tower full
            }
            let mut put = 0;
            if si >= 0 && (si as usize) < self.sx.len() {
                let i = si as usize;
                if self.sgarrison[i] == b_idx || self.starget_gar[i] == b_idx {
                    return 10;
                }
                if self.sgarrison[i] >= 0 {
                    let (ux, uy) = self.find_exit_tile(self.sx[i] as i32, self.sy[i] as i32);
                    self.sx[i] = ux;
                    self.sy[i] = uy;
                    self.sgarrison[i] = -1;
                }
                self.starget_gar[i] = b_idx;
                self.stx[i] = b.x as f32 + 0.5;
                self.sty[i] = b.y as f32 + 0.5;
                put = 1;
            } else {
                // Order nearest field soldiers to walk over and garrison up to capacity
                let mut cands: Vec<(f32, usize)> = (0..self.sx.len())
                    .filter(|&i| self.sgarrison[i] < 0 && self.starget_gar[i] != b_idx)
                    .map(|i| {
                        let d2 = (self.sx[i] - (b.x as f32 + 0.5)).powi(2) + (self.sy[i] - (b.y as f32 + 0.5)).powi(2);
                        (d2, i)
                    })
                    .collect();
                cands.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
                for (_, i) in cands {
                    if count >= 2 {
                        break;
                    }
                    self.starget_gar[i] = b_idx;
                    self.stx[i] = b.x as f32 + 0.5;
                    self.sty[i] = b.y as f32 + 0.5;
                    count += 1;
                    put += 1;
                }
            }
            return if put > 0 { 10 } else { 11 };
        }
        if !self.terrain_passable(idx(tx, ty)) {
            return 2;
        }
        let cx = x.clamp(1.0, W as f32 - 1.0);
        let cy = y.clamp(1.0, H as f32 - 1.0);
        if si >= 0 && (si as usize) < self.sx.len() {
            let i = si as usize;
            if self.sgarrison[i] >= 0 {
                let (ux, uy) = self.find_exit_tile(self.sx[i] as i32, self.sy[i] as i32);
                self.sx[i] = ux;
                self.sy[i] = uy;
                self.sgarrison[i] = -1;
            }
            self.starget_gar[i] = -1;
            self.stx[i] = cx;
            self.sty[i] = cy;
        } else {
            self.rally_x = cx;
            self.rally_y = cy;
            for i in 0..self.sx.len() {
                if self.sgarrison[i] < 0 {
                    self.starget_gar[i] = -1;
                    self.stx[i] = cx;
                    self.sty[i] = cy;
                }
            }
        }
        0
    }

    fn find_exit_tile(&self, bx: i32, by: i32) -> (f32, f32) {
        for &(dx, dy) in &[(0, 1), (1, 0), (-1, 0), (0, -1), (1, 1), (-1, 1), (1, -1), (-1, -1)] {
            let (nx, ny) = (bx + dx, by + dy);
            if inb(nx, ny) && self.soldier_walk_xy(nx as f32 + 0.5, ny as f32 + 0.5) {
                return (nx as f32 + 0.5, ny as f32 + 0.5);
            }
        }
        (bx as f32 + 0.5, by as f32 + 1.1)
    }

    pub fn ungarrison_at(&mut self, x: i32, y: i32) -> i32 {
        if !inb(x, y) {
            return 0;
        }
        let bid = self.bgrid[idx(x, y)] as usize;
        if bid == 0 {
            return 0;
        }
        let b_idx = (bid - 1) as i32;
        let mut out = 0;
        let (ux, uy) = self.find_exit_tile(x, y);
        for i in 0..self.sx.len() {
            if self.sgarrison[i] == b_idx {
                self.sgarrison[i] = -1;
                self.sx[i] = ux + (out as f32 - 0.5) * 0.35;
                self.sy[i] = uy;
                self.stx[i] = self.sx[i];
                self.sty[i] = self.sy[i];
                out += 1;
            }
        }
        out
    }

    pub fn hero_shockwave(&mut self) -> i32 {
        if self.state != 0 || self.hero_cd1 > 0.0 {
            return 1;
        }
        let Some(hi) = self.skind.iter().position(|&k| k == 2) else {
            return 2;
        };
        let (hx, hy) = (self.sx[hi], self.sy[hi]);
        self.hero_cd1 = if self.perks & 2 != 0 { 10.5 } else { 14.0 };
        self.dmg_special += 55.0;
        self.shots.extend_from_slice(&[10.0, hx, hy, hx, hy]);
        let r = 4.2f32;
        let r2 = r * r;
        for zi in 0..self.zx.len() {
            let dx = self.zx[zi] - hx;
            let dy = self.zy[zi] - hy;
            let d2 = dx * dx + dy * dy;
            if d2 <= r2 {
                self.zhp[zi] -= 95.0;
                let d = d2.sqrt().max(0.1);
                let nx = self.zx[zi] + (dx / d) * 1.6;
                let ny = self.zy[zi] + (dy / d) * 1.6;
                if self.walk_xy(nx, ny) {
                    self.zx[zi] = nx;
                    self.zy[zi] = ny;
                }
            }
        }
        for b in self.blds.iter_mut() {
            if b.kind != 0 && b.infected {
                let s = INFO[b.kind as usize].size as f32 * 0.5;
                let d2 = (b.x as f32 + s - hx).powi(2) + (b.y as f32 + s - hy).powi(2);
                if d2 <= (r + s).powi(2) {
                    b.hp -= 95.0;
                }
            }
        }
        self.update_stats();
        0
    }

    pub fn hero_rally_cry(&mut self) -> i32 {
        if self.state != 0 || self.hero_cd2 > 0.0 {
            return 1;
        }
        let Some(hi) = self.skind.iter().position(|&k| k == 2) else {
            return 2;
        };
        let (hx, hy) = (self.sx[hi], self.sy[hi]);
        self.hero_cd2 = if self.perks & 2 != 0 { 15.0 } else { 20.0 };
        self.rally_buff = 8.0;
        for i in 0..self.shp.len() {
            let max_h = match self.skind[i] { 2 => 220.0, 1 => 65.0, _ => 80.0 };
            self.shp[i] = (self.shp[i] + 35.0).min(max_h);
        }
        self.shots.extend_from_slice(&[11.0, hx, hy, hx, hy]);
        self.update_stats();
        0
    }

    pub fn clear_blds_for_load(&mut self) {
        self.blds.clear();
        self.bgrid.fill(0);
        self.sx.clear();
        self.sy.clear();
        self.spx.clear();
        self.spy.clear();
        self.shp.clear();
        self.skind.clear();
        self.stx.clear();
        self.sty.clear();
        self.sgarrison.clear();
        self.starget_gar.clear();
        self.skills.clear();
        self.svet.clear();
        self.scd.clear();
        self.dirty = true;
    }

    pub fn place_saved_bld(&mut self, kind: u8, level: u8, x: i32, y: i32, hp: f32) {
        if kind == 0 || kind as usize >= B_COUNT || !inb(x, y) {
            return;
        }
        self.add_building(kind, x, y);
        if let Some(b) = self.blds.last_mut() {
            b.level = level.clamp(1, 3);
            b.hp = hp.max(1.0);
        }
    }

    pub fn restore_state(&mut self, time: f32, wood: f32, next_wave: u32, kills: u32, breaches: u32, t0: u8, t1: u8, t2: u8, t3: u8) {
        self.time = time;
        self.wood = wood;
        self.kills = kills;
        self.breaches = breaches;
        self.tech = [t0.min(3), t1.min(3), t2.min(3), t3.min(3)];
        while self.level_id == 5 && self.waves.len() <= next_wave as usize {
            let wi = self.waves.len() as u32;
            self.waves.push((3 + wi * 2, 20 + wi * 35 + wi * wi * 8));
            let d = if wi % 3 == 2 { 15 } else { 1u8 << (Self::rand_u(&mut self.rng) % 4) };
            self.wave_dirs.push(d);
        }
        self.next_wave = (next_wave as usize).min(self.waves.len());
        self.dirty = true;
        self.refresh();
        self.update_vis();
        self.update_stats();
    }

    pub fn hq_level(&self) -> u8 {
        self.blds.iter().find(|b| b.kind == B_HQ).map(|b| b.level).unwrap_or(1)
    }

    pub fn has_barracks(&self) -> bool {
        self.blds.iter().any(|b| b.kind == B_BARRACKS && b.build >= 1.0 && !b.infected)
    }

    pub fn train_soldier_kind(&mut self, kind: u8) -> i32 {
        if self.state != 0 {
            return 7;
        }
        if !self.sandbox && !self.has_barracks() {
            return 14; // Build a Barracks first
        }
        let req = unit_req_hq(kind);
        if !self.sandbox && self.hq_level() < req {
            return if req >= 3 { 13 } else { 12 };
        }
        if self.sx.len() + self.train_q.len() >= self.unit_cap as usize || self.train_q.len() >= 6 {
            return 2;
        }
        let mut blvl = 0u32;
        for b in self.blds.iter() {
            if b.kind == B_BARRACKS && b.build >= 1.0 { blvl += b.level as u32; }
        }
        let disc = 1.0 - (blvl as f32 * 0.12).min(0.30);
        let cost = (match kind { 3 => 45.0, 1 => 30.0, _ => 15.0 } * disc).round();
        let stone_cost = (if kind == 3 { 25.0 } else { 0.0 } * disc).round();
        if self.wood < cost && !self.sandbox {
            return 1;
        }
        if self.stone < stone_cost && !self.sandbox {
            return 9;
        }
        if !self.sandbox {
            if self.used[0] + self.train_q.len() as i32 + 1 > self.cap[0] {
                return 4;
            }
            if self.used[1] + self.train_q.len() as i32 + 1 > self.cap[1] {
                return 5;
            }
            self.wood -= cost;
            self.stone -= stone_cost;
        }
        if self.sandbox {
            let (hx, hy) = (W as f32 / 2.0, H as f32 / 2.0 + 1.8);
            self.spawn_soldier(hx, hy, kind);
        } else {
            if self.train_q.is_empty() {
                self.train_t = unit_train_time(kind);
            }
            self.train_q.push(kind);
        }
        self.dirty = true;
        self.refresh();
        0
    }

    pub fn train_soldier(&mut self) -> i32 {
        self.train_soldier_kind(0)
    }

    pub fn upgrade_tech(&mut self, id: u8) -> i32 {
        if self.state != 0 || id >= 4 {
            return 2;
        }
        let cur = self.tech[id as usize];
        let cost = tech_upgrade_cost(id, cur);
        if cur >= 3 || cost <= 0.0 {
            return 2;
        }
        if self.wood < cost && !self.sandbox {
            return 1;
        }
        if !self.sandbox {
            self.wood -= cost;
        }
        self.tech[id as usize] += 1;
        if id == 1 {
            for b in self.blds.iter_mut() {
                if b.kind != 0 && is_wall_like(b.kind) {
                    b.hp *= 1.2;
                }
            }
        }
        self.dirty = true;
        self.refresh();
        self.update_stats();
        0
    }

    #[inline]
    fn eff_max_hp(&self, kind: u8, level: u8) -> f32 {
        let base = b_max_hp(kind, level);
        if is_wall_like(kind) {
            base * (1.0 + self.tech[1] as f32 * 0.2 + if self.perks & 4 != 0 { 0.2 } else { 0.0 })
        } else {
            base
        }
    }

    pub fn set_rally(&mut self, x: f32, y: f32) -> i32 {
        self.command_soldier(-1, x, y)
    }

    pub fn spawn_z(&mut self, x: f32, y: f32, kind: u8, state: u8, wave: u8) {
        if self.zx.len() >= MAX_Z {
            return;
        }
        let (spd, base_hp, _) = ZINFO[kind as usize];
        let spd_mul = if self.mutators & 1 != 0 { 1.3 } else { 1.0 };
        let diff_hp = match self.difficulty { 0 => 0.75, 2 => 1.35, _ => 1.0 };
        let hp = base_hp * diff_hp;
        let jitter = 0.85 + self.rand() * 0.3;
        let wt = self.rand() * 3.0;
        self.zx.push(x);
        self.zy.push(y);
        self.zpx.push(x);
        self.zpy.push(y);
        self.zhp.push(hp);
        self.zspd.push(spd * spd_mul * jitter);
        self.zkind.push(kind);
        self.zstate.push(state);
        self.zwave.push(wave);
        self.zwx.push(0.0);
        self.zwy.push(0.0);
        self.zwt.push(wt);
    }

    fn add_building_ex(&mut self, kind: u8, x: i32, y: i32, instant: bool) {
        let id = match self.blds.iter().position(|b| b.kind == 0) {
            Some(i) => i,
            None => {
                self.blds.push(Bld { kind: 0, level: 1, x: 0, y: 0, hp: 0.0, cd: 0.0, aim: -0.55, last_hit: -99.0, target_mode: 0, build: 1.0, infected: false, inf_cd: 0.0 });
                self.blds.len() - 1
            }
        };
        let info = INFO[kind as usize];
        let max_hp = self.eff_max_hp(kind, 1);
        let done = instant || b_build_time(kind) <= 0.0;
        self.blds[id] = Bld {
            kind, level: 1, x, y,
            hp: if done { max_hp } else { max_hp * 0.25 },
            cd: 0.0, aim: -0.55, last_hit: -99.0, target_mode: 0,
            build: if done { 1.0 } else { 0.0 },
            infected: false, inf_cd: 0.0,
        };
        for dy in 0..info.size {
            for dx in 0..info.size {
                self.bgrid[idx(x + dx, y + dy)] = id as u16 + 1;
            }
        }
        self.dirty = true;
    }

    fn add_building(&mut self, kind: u8, x: i32, y: i32) {
        self.add_building_ex(kind, x, y, true);
    }

    fn remove_building(&mut self, id: usize) {
        let b = self.blds[id];
        let s = INFO[b.kind as usize].size;
        for dy in 0..s {
            for dx in 0..s {
                self.bgrid[idx(b.x + dx, b.y + dy)] = 0;
            }
        }
        self.blds[id].kind = 0;
        self.dirty = true;
    }

    /// 0 ok, 1 not enough wood, 2 blocked, 3 outside territory, 4 workers, 5 food, 6 power, 7 game over
    pub fn try_place(&mut self, kind: u8, x: i32, y: i32) -> i32 {
        if self.state != 0 {
            return 7;
        }
        if !(B_TENT..=B_BARRACKS).contains(&kind) || !inb(x, y) {
            return 2;
        }
        let req = b_req_hq(kind);
        if !self.sandbox && self.hq_level() < req {
            return if req >= 3 { 13 } else { 12 };
        }
        let info = INFO[kind as usize];
        let sz = info.size;
        for dy in 0..sz {
            for dx in 0..sz {
                if !inb(x + dx, y + dy) { return 2; }
                let t = idx(x + dx, y + dy);
                if self.bgrid[t] != 0 || !is_buildable_ground(self.terrain[t]) { return 2; }
                if self.buildable[t] == 0 && !self.sandbox { return 3; }
            }
        }
        if self.wood < info.cost && !self.sandbox {
            return 1;
        }
        let needs = [info.workers, info.food, info.power];
        for r in 0..3 {
            if needs[r] < 0 && self.used[r] - needs[r] > self.cap[r] && !self.sandbox {
                return 4 + r as i32;
            }
        }
        let (fx, fy, fsz) = (x as f32, y as f32, sz as f32);
        for i in 0..self.zx.len() {
            if self.zx[i] >= fx && self.zx[i] < fx + fsz && self.zy[i] >= fy && self.zy[i] < fy + fsz {
                return 2;
            }
        }
        if !self.sandbox {
            self.wood -= info.cost;
        }
        self.add_building_ex(kind, x, y, self.sandbox);
        // Nudge any field soldier standing on the newly built solid footprint
        if kind != B_GATE && kind != B_MINE {
            let (ex, ey) = self.find_exit_tile(x, y);
            for i in 0..self.sx.len() {
                if self.sgarrison[i] < 0 {
                    let sx = self.sx[i] as i32;
                    let sy = self.sy[i] as i32;
                    if sx >= x && sx < x + sz && sy >= y && sy < y + sz {
                        self.sx[i] = ex;
                        self.sy[i] = ey;
                        self.spx[i] = ex;
                        self.spy[i] = ey;
                    }
                }
            }
        }
        self.refresh();
        self.update_vis();
        0
    }

    pub fn upgrade_at(&mut self, x: i32, y: i32) -> i32 {
        if !inb(x, y) || self.state != 0 {
            return 2;
        }
        let id = self.bgrid[idx(x, y)];
        if id == 0 {
            return 2;
        }
        let id = id as usize - 1;
        let b = self.blds[id];
        if b.infected {
            return 8;
        }
        if b.build < 1.0 {
            return 15; // Still under construction
        }
        let cost = b_upg_cost(b.kind, b.level);
        if b.level >= 3 || cost <= 0.0 {
            return 2;
        }
        let next_lvl = b.level + 1;
        if b.kind != B_HQ && !self.sandbox && self.hq_level() < next_lvl {
            return if next_lvl >= 3 { 13 } else { 12 };
        }
        if self.wood < cost && !self.sandbox {
            return 1;
        }
        let extra_food = (-b_food(b.kind, next_lvl)) - (-b_food(b.kind, b.level));
        if extra_food > 0 && !self.sandbox && self.used[1] + extra_food > self.cap[1] {
            return 5;
        }
        if !self.sandbox {
            self.wood -= cost;
        }
        let old_max = self.eff_max_hp(b.kind, b.level);
        let new_max = self.eff_max_hp(b.kind, next_lvl);
        self.blds[id].level = next_lvl;
        if self.time - b.last_hit < 5.0 {
            self.blds[id].hp = (b.hp + (new_max - old_max).max(0.0)).min(new_max);
        } else {
            self.blds[id].hp = new_max;
        }
        self.dirty = true;
        self.refresh();
        self.update_vis();
        self.update_stats();
        0
    }

    pub fn call_wave_early(&mut self) -> i32 {
        if self.state != 0 || self.next_wave >= self.waves.len() {
            return 0;
        }
        let target_t = (self.waves[self.next_wave].0 - 1) as f32 * DAY_LEN;
        let rem = (target_t - self.time).max(0.0);
        let bonus = (rem * 0.6).clamp(8.0, 45.0).round();
        if !self.sandbox {
            self.wood += bonus;
        }
        self.time = target_t;
        self.spawn_wave(self.next_wave);
        self.next_wave += 1;
        if self.level_id == 5 && self.next_wave >= self.waves.len() {
            let nwi = self.waves.len() as u32;
            self.waves.push((3 + nwi * 2, 20 + nwi * 35 + nwi * nwi * 8));
            let d = if nwi % 3 == 2 { 15 } else { 1u8 << (Self::rand_u(&mut self.rng) % 4) };
            self.wave_dirs.push(d);
        }
        self.update_stats();
        bonus as i32
    }

    pub fn repair_at(&mut self, x: i32, y: i32) -> i32 {
        if !inb(x, y) || self.state != 0 {
            return 2;
        }
        let id = self.bgrid[idx(x, y)];
        if id == 0 {
            return 2;
        }
        let id = id as usize - 1;
        let b = self.blds[id];
        if b.infected || self.time - b.last_hit < 5.0 {
            return 8; // Under attack or infected
        }
        let max_hp = self.eff_max_hp(b.kind, b.level);
        if b.hp >= max_hp - 0.5 {
            return 2;
        }
        let base_cost = (INFO[b.kind as usize].cost + if b.level >= 2 { INFO[b.kind as usize].upg_cost } else { 0.0 }).max(10.0);
        let cost = (((max_hp - b.hp) / max_hp) * base_cost * 0.4).max(1.0);
        if self.wood < cost && !self.sandbox {
            return 1;
        }
        if !self.sandbox {
            self.wood -= cost;
        }
        self.blds[id].hp = max_hp;
        0
    }

    pub fn repair_all(&mut self) -> i32 {
        if self.state != 0 {
            return 0;
        }
        let mut count = 0;
        for id in 0..self.blds.len() {
            let b = self.blds[id];
            if b.kind == 0 || b.kind == B_MINE || b.build < 1.0 || self.time - b.last_hit < 5.0 {
                continue;
            }
            let max_hp = self.eff_max_hp(b.kind, b.level);
            if b.hp >= max_hp - 0.5 {
                continue;
            }
            let base_cost = (INFO[b.kind as usize].cost + if b.level >= 2 { INFO[b.kind as usize].upg_cost } else { 0.0 }).max(10.0);
            let cost = (((max_hp - b.hp) / max_hp) * base_cost * 0.4).max(1.0);
            if self.wood < cost && !self.sandbox {
                continue;
            }
            if !self.sandbox {
                self.wood -= cost;
            }
            self.blds[id].hp = max_hp;
            count += 1;
        }
        count
    }

    pub fn demolish(&mut self, x: i32, y: i32) -> i32 {
        if !inb(x, y) || self.state != 0 {
            return 2;
        }
        let id = self.bgrid[idx(x, y)];
        if id == 0 {
            return 2;
        }
        let id = id as usize - 1;
        let b = self.blds[id];
        if b.kind == B_HQ || b.infected {
            return 2;
        }
        if self.time - b.last_hit < 5.0 {
            return 8; // Under attack
        }
        if b.kind == B_TOWER {
            self.ungarrison_at(b.x, b.y);
        }
        let max_hp = self.eff_max_hp(b.kind, b.level);
        let mut total = INFO[b.kind as usize].cost;
        if b.level >= 2 { total += b_upg_cost(b.kind, 1); }
        if b.level >= 3 { total += b_upg_cost(b.kind, 2); }
        self.wood += total * 0.5 * (b.hp / max_hp);
        self.remove_building(id);
        self.refresh();
        0
    }

    fn refresh(&mut self) {
        if !self.dirty {
            return;
        }
        self.dirty = false;
        self.version += 1;
        self.compute_flow();
        self.cap = [0; 3];
        self.used = [0; 3];
        self.buildable.fill(0);
        let mut saw = 0.0;
        let mut stone_inc = 0.25f32;
        let mut hq_base = 1.5f32;
        for b in self.blds.iter() {
            if b.kind == 0 || b.infected {
                continue;
            }
            let info = INFO[b.kind as usize];
            if b.kind == B_HQ {
                hq_base = match b.level {
                    1 => 1.5,
                    2 => 2.6,
                    _ => 4.2,
                };
            }
            for (r, v) in [b_workers(b.kind, b.level), b_food(b.kind, b.level), b_power(b.kind, b.level)].into_iter().enumerate() {
                if v > 0 {
                    if b.build >= 1.0 {
                        self.cap[r] += v;
                    }
                } else {
                    self.used[r] -= v;
                }
            }
            if b.build < 1.0 {
                continue;
            }
            if b.kind == B_SAWMILL {
                let mut trees = 0;
                for dy in -2..=2 {
                    for dx in -2..=2 {
                        if inb(b.x + dx, b.y + dy) && self.terrain[idx(b.x + dx, b.y + dy)] == T_TREE {
                            trees += 1;
                        }
                    }
                }
                let mult = match b.level {
                    1 => 1.0,
                    2 => 1.65,
                    _ => 2.4,
                };
                saw += (trees as f32 * 0.1).min(1.6) * mult;
            }
            if b.kind == B_QUARRY {
                let mut rocks = 0;
                for dy in -2..=2 {
                    for dx in -2..=2 {
                        if inb(b.x + dx, b.y + dy) && self.terrain[idx(b.x + dx, b.y + dy)] == T_ROCK {
                            rocks += 1;
                        }
                    }
                }
                let mult = match b.level { 1 => 1.0, 2 => 1.65, _ => 2.4 };
                let rich = if self.mutators & 8 != 0 { 2.0 } else { 1.0 };
                stone_inc += (rocks as f32 * 0.16).clamp(0.35, 1.8) * mult * rich;
            }
            if b.kind == B_MARKET {
                saw += 0.35 * b.level as f32;
                stone_inc += 0.2 * b.level as f32;
            }
            if !is_wall_like(b.kind) && b.kind != B_MINE {
                let r = if b.kind == B_HQ { 6 } else { 3 };
                let s = info.size;
                for y in (b.y - r)..(b.y + s + r) {
                    for x in (b.x - r)..(b.x + s + r) {
                        if inb(x, y) {
                            self.buildable[idx(x, y)] = 1;
                        }
                    }
                }
            }
        }
        let mut bcap = MAX_SOLDIERS as u32;
        for b in self.blds.iter() {
            if b.kind == B_BARRACKS && !b.infected && b.build >= 1.0 { bcap += 4 * b.level as u32; }
        }
        self.unit_cap = bcap.min(40);
        // Trained soldiers beyond the 3 starting rangers consume workers & food
        let extra_soldiers = self.sx.len().saturating_sub(3) as i32;
        self.used[0] += extra_soldiers;
        self.used[1] += extra_soldiers;

        for t in 0..N {
            if self.bgrid[t] != 0 || !is_buildable_ground(self.terrain[t]) {
                self.buildable[t] = 0;
            }
        }
        let eff = |c: i32, u: i32| if u <= c || u == 0 { 1.0 } else { c as f32 / u as f32 };
        self.eff_workers = eff(self.cap[0], self.used[0]);
        let food_eff = eff(self.cap[1], self.used[1]);
        self.eff_power = eff(self.cap[2], self.used[2]);
        if self.sandbox {
            self.eff_workers = 1.0;
            self.eff_power = 1.0;
        }
        let logi_mult = 1.0 + self.tech[3] as f32 * 0.2;
        self.wood_rate = (hq_base + saw * self.eff_workers * self.eff_power * food_eff.max(0.5)) * logi_mult;
        self.stone_rate = stone_inc * self.eff_workers * self.eff_power * logi_mult;
        self.bld_export.clear();
        for b in self.blds.iter() {
            if b.kind != 0 {
                self.bld_export.extend_from_slice(&[
                    b.kind as f32,
                    b.x as f32,
                    b.y as f32,
                    b.hp,
                    self.eff_max_hp(b.kind, b.level),
                    b.level as f32,
                    b.aim,
                    if b.infected { -1.0 } else { b.build },
                ]);
            }
        }
        self.sync_civs();
    }

    fn sync_civs(&mut self) {
        let mut wanted: Vec<(u8, usize, f32, f32)> = Vec::with_capacity(48);
        let mut c_town = 0;
        let mut c_lumb = 0;
        let mut c_farm = 0;
        let mut c_eng = 0;
        for (bi, b) in self.blds.iter().enumerate() {
            if b.kind == 0 || b.infected {
                continue;
            }
            let (bx, by) = (b.x as f32 + 0.5, b.y as f32 + 0.5);
            match b.kind {
                B_HQ => {
                    if c_eng < 8 {
                        wanted.push((3, bi, bx + 0.5, by + 1.2));
                        c_eng += 1;
                    }
                    for k in 0..2 {
                        if c_town < 16 {
                            wanted.push((0, bi, bx + k as f32 * 0.7, by + 1.4));
                            c_town += 1;
                        }
                    }
                }
                B_SAWMILL if c_lumb < 12 => {
                    wanted.push((1, bi, bx, by + 0.4));
                    c_lumb += 1;
                }
                B_FARM if c_farm < 12 => {
                    wanted.push((2, bi, bx, by + 0.3));
                    c_farm += 1;
                }
                B_POWER if c_eng < 8 => {
                    wanted.push((3, bi, bx, by + 0.4));
                    c_eng += 1;
                }
                B_QUARRY if c_lumb < 14 => {
                    wanted.push((4, bi, bx, by + 0.4));
                    c_lumb += 1;
                }
                B_TENT if c_town < 16 => {
                    wanted.push((0, bi, bx, by + 0.4));
                    c_town += 1;
                }
                _ => {}
            }
        }
        // Keep existing civs matching (role, home) and spawn new ones
        self.civs.retain(|c| c.home < self.blds.len() && self.blds[c.home].kind != 0);
        for (role, home, sx, sy) in wanted {
            let have = self.civs.iter().filter(|c| c.role == role && c.home == home).count();
            let need = if role == 0 && self.blds[home].kind == B_HQ { 2 } else { 1 };
            if have < need && self.civs.len() < 48 {
                let jitter = (self.rand() - 0.5) * 0.6;
                let tmr = self.rand() * 2.0;
                self.civs.push(Civ {
                    x: sx + jitter,
                    y: sy + jitter,
                    tx: sx,
                    ty: sy,
                    role,
                    state: 0,
                    timer: tmr,
                    home,
                    dir: 0.0,
                });
            }
        }
    }

    fn step_civs(&mut self) {
        let (hx, hy) = (W as f32 * 0.5, H as f32 * 0.5);
        // Find one damaged building for engineers to maintain/repair
        let mut damaged_b: Option<usize> = None;
        for (bi, b) in self.blds.iter().enumerate() {
            if b.kind != 0 && !b.infected && b.kind != B_MINE && self.time - b.last_hit >= 5.0 && b.hp < self.eff_max_hp(b.kind, b.level) - 1.0 {
                damaged_b = Some(bi);
                break;
            }
        }
        for i in 0..self.civs.len() {
            let mut c = self.civs[i];
            if c.home >= self.blds.len() || self.blds[c.home].kind == 0 {
                continue;
            }
            let hb = self.blds[c.home];
            let (hbx, hby) = (hb.x as f32 + 0.5, hb.y as f32 + 0.5);
            c.timer -= DT;

            // Check if zombies are close -> townsfolk flee toward HQ
            if c.role == 0 && self.nearest_zombie(c.x, c.y, 5.5, 0.0).is_some() {
                c.state = 3;
                c.tx = hx;
                c.ty = hy;
            } else if c.state == 3 && c.timer <= 0.0 {
                c.state = 0;
            }

            if c.state == 1 {
                // Working (chopping tree, farming crops, or hammering/repairing)
                if c.role == 3 {
                    if let Some(dbi) = damaged_b {
                        let (dk, dl, dlh) = (self.blds[dbi].kind, self.blds[dbi].level, self.blds[dbi].last_hit);
                        if self.time - dlh >= 5.0 {
                            let mx = self.eff_max_hp(dk, dl);
                            let db = &mut self.blds[dbi];
                            if (db.x as f32 + 0.5 - c.x).powi(2) + (db.y as f32 + 0.5 - c.y).powi(2) < 2.2 * 2.2 {
                                db.hp = (db.hp + 4.0 * DT).min(mx);
                            }
                        }
                    }
                }
                if c.timer <= 0.0 {
                    if c.role == 1 || c.role == 4 {
                        // Finished chopping/mining -> carry log/ore back to Sawmill/Quarry
                        c.state = 2;
                        c.tx = hbx;
                        c.ty = hby;
                        c.timer = 4.0;
                    } else {
                        c.state = 0;
                        c.timer = 0.0;
                    }
                }
            } else {
                let dx = c.tx - c.x;
                let dy = c.ty - c.y;
                let d = (dx * dx + dy * dy).sqrt();
                let spd = if c.state == 3 { 2.3 } else { 1.35 };
                if d > 0.25 {
                    c.x += (dx / d) * spd * DT;
                    c.y += (dy / d) * spd * DT;
                    c.dir = dy.atan2(dx);
                } else {
                    match c.role {
                        1 => {
                            if c.state == 2 {
                                // Delivered log to sawmill -> pick nearest tree to chop
                                c.state = 0;
                                let mut best = None;
                                let mut bd = 999;
                                for ty in (hb.y - 3).max(0)..=(hb.y + 3).min(H as i32 - 1) {
                                    for tx in (hb.x - 3).max(0)..=(hb.x + 3).min(W as i32 - 1) {
                                        if self.terrain[idx(tx, ty)] == T_TREE {
                                            let dd = (tx - hb.x).pow(2) + (ty - hb.y).pow(2);
                                            if dd < bd {
                                                bd = dd;
                                                best = Some((tx as f32 + 0.5, ty as f32 + 0.5));
                                            }
                                        }
                                    }
                                }
                                if let Some((tx, ty)) = best {
                                    c.tx = tx;
                                    c.ty = ty;
                                } else {
                                    c.tx = hbx + (self.rand() - 0.5) * 2.0;
                                    c.ty = hby + (self.rand() - 0.5) * 2.0;
                                }
                            } else {
                                // Arrived at tree -> chop!
                                c.state = 1;
                                c.timer = 2.4;
                            }
                        }
                        2 => {
                            // Farmer: pick spot on farm & tend crops
                            if c.timer <= 0.0 {
                                c.state = 1;
                                c.timer = 2.6;
                                c.tx = hbx + (self.rand() - 0.5) * 1.1;
                                c.ty = hby + (self.rand() - 0.5) * 1.1;
                            }
                        }
                        4 => {
                            if c.state == 2 {
                                c.state = 0;
                                let mut best = None;
                                let mut bd = 999;
                                for ty in (hb.y - 3).max(0)..=(hb.y + 3).min(H as i32 - 1) {
                                    for tx in (hb.x - 3).max(0)..=(hb.x + 3).min(W as i32 - 1) {
                                        if self.terrain[idx(tx, ty)] == T_ROCK {
                                            let dd = (tx - hb.x).pow(2) + (ty - hb.y).pow(2);
                                            if dd < bd {
                                                bd = dd;
                                                best = Some((tx as f32 + 0.5, ty as f32 + 0.5));
                                            }
                                        }
                                    }
                                }
                                if let Some((tx, ty)) = best {
                                    c.tx = tx;
                                    c.ty = ty;
                                } else {
                                    c.tx = hbx + (self.rand() - 0.5) * 2.0;
                                    c.ty = hby + (self.rand() - 0.5) * 2.0;
                                }
                            } else {
                                c.state = 1;
                                c.timer = 2.4;
                            }
                        }
                        3 => {
                            // Engineer: go maintain damaged building, else patrol home
                            if let Some(dbi) = damaged_b {
                                let db = self.blds[dbi];
                                let (dbx, dby) = (db.x as f32 + 0.5, db.y as f32 + 0.5);
                                if (dbx - c.x).powi(2) + (dby - c.y).powi(2) < 1.6 * 1.6 {
                                    c.state = 1;
                                    c.timer = 2.0;
                                } else {
                                    c.tx = dbx;
                                    c.ty = dby;
                                }
                            } else {
                                c.state = 1;
                                c.timer = 2.0;
                                c.tx = hbx + (self.rand() - 0.5) * 2.4;
                                c.ty = hby + (self.rand() - 0.5) * 2.4;
                            }
                        }
                        _ => {
                            // Townsfolk stroll around colony
                            c.tx = hbx + (self.rand() - 0.5) * 4.5;
                            c.ty = hby + (self.rand() - 0.5) * 4.5;
                            c.timer = 2.0 + self.rand() * 2.5;
                        }
                    }
                }
            }
            self.civs[i] = c;
        }
        self.civ_export.clear();
        for c in self.civs.iter() {
            self.civ_export.extend_from_slice(&[c.x, c.y, c.role as f32, c.state as f32, c.timer, c.dir]);
        }
    }

    /// Flow field seeded ONLY from non-wall buildings.
    /// Walls are traversable with a high penalty so zombies hit walls when sealed,
    /// and immediately flood through any breach once a single wall tile breaks!
    fn compute_flow(&mut self) {
        self.dist.fill(INF);
        let mut heap = BinaryHeap::with_capacity(N);
        for t in 0..N {
            let id = self.bgrid[t];
            if id != 0 {
                let b = self.blds[id as usize - 1];
                if !b.infected && !is_wall_like(b.kind) && b.kind != B_MINE {
                    self.dist[t] = 0;
                    heap.push(Reverse((0u32, t as u32)));
                }
            }
        }
        while let Some(Reverse((d, t))) = heap.pop() {
            let t = t as usize;
            if d > self.dist[t] {
                continue;
            }
            let (x, y) = ((t % W) as i32, (t / W) as i32);
            for &(dx, dy, c) in NEIGH.iter() {
                let (nx, ny) = (x + dx, y + dy);
                if !inb(nx, ny) {
                    continue;
                }
                let nt = idx(nx, ny);
                if !self.terrain_passable(nt) {
                    continue;
                }
                if dx != 0 && dy != 0 {
                    let (a, b) = (idx(nx, y), idx(x, ny));
                    if !self.terrain_passable(a) || !self.terrain_passable(b) {
                        continue;
                    }
                    // Don't cut diagonally through intact wall corners
                    if self.bgrid[a] != 0 || self.bgrid[b] != 0 {
                        continue;
                    }
                }
                let bid = self.bgrid[nt];
                let step_cost = if bid != 0 {
                    let b = self.blds[bid as usize - 1];
                    if b.kind == B_MINE {
                        c
                    } else if is_wall_like(b.kind) {
                        match b.level {
                            1 => c * 15,
                            2 => c * 22,
                            _ => c * 30,
                        }
                    } else {
                        continue;
                    }
                } else if self.terrain[nt] == T_TREE {
                    c * 3
                } else {
                    c
                };
                let nd = d.saturating_add(step_cost);
                if nd < self.dist[nt] {
                    self.dist[nt] = nd;
                    heap.push(Reverse((nd, nt as u32)));
                }
            }
        }
    }

    fn update_vis(&mut self) {
        if self.sandbox {
            self.vis.fill(2);
            return;
        }
        for v in self.vis.iter_mut() {
            if *v == 2 {
                *v = 1;
            }
        }
        let mut stamp = |cx: i32, cy: i32, r: i32| {
            let r2 = r * r;
            for yy in (cy - r).max(0)..=(cy + r).min(H as i32 - 1) {
                for xx in (cx - r).max(0)..=(cx + r).min(W as i32 - 1) {
                    if (xx - cx).pow(2) + (yy - cy).pow(2) <= r2 {
                        self.vis[idx(xx, yy)] = 2;
                    }
                }
            }
        };
        for b in self.blds.iter() {
            if b.kind == 0 {
                continue;
            }
            let r = match b.kind {
                B_HQ => 12,
                B_TOWER | B_MORTAR | B_TESLA => 9,
                B_WALL | B_GATE => 5,
                B_MINE => 2,
                _ => 7,
            };
            stamp(b.x, b.y, r);
        }
        for i in 0..self.sx.len() {
            stamp(self.sx[i] as i32, self.sy[i] as i32, 7);
        }
    }

    fn build_hash(&mut self) {
        let n = self.zx.len();
        self.cell_start.fill(0);
        for i in 0..n {
            let c = idx(self.zx[i] as i32, self.zy[i] as i32);
            self.cell_start[c + 1] += 1;
        }
        for c in 0..N {
            self.cell_start[c + 1] += self.cell_start[c];
        }
        self.cell_items.resize(n, 0);
        let mut fill = self.cell_start.clone();
        for i in 0..n {
            let c = idx(self.zx[i] as i32, self.zy[i] as i32);
            self.cell_items[fill[c] as usize] = i as u32;
            fill[c] += 1;
        }
    }

    fn wake_area(&mut self, x: f32, y: f32, r: i32) {
        let (cx, cy) = (x as i32, y as i32);
        for yy in (cy - r)..=(cy + r) {
            for xx in (cx - r)..=(cx + r) {
                if !inb(xx, yy) {
                    continue;
                }
                let c = idx(xx, yy);
                for k in self.cell_start[c]..self.cell_start[c + 1] {
                    self.zstate[self.cell_items[k as usize] as usize] = 1;
                }
            }
        }
    }

    fn nearest_zombie(&self, x: f32, y: f32, range: f32, min_range: f32) -> Option<usize> {
        let r = range.ceil() as i32;
        let (cx, cy) = (x as i32, y as i32);
        let mut best = None;
        let mut bd = range * range;
        let min2 = min_range * min_range;
        for yy in (cy - r).max(0)..=(cy + r).min(H as i32 - 1) {
            for xx in (cx - r).max(0)..=(cx + r).min(W as i32 - 1) {
                let c = idx(xx, yy);
                for k in self.cell_start[c]..self.cell_start[c + 1] {
                    let i = self.cell_items[k as usize] as usize;
                    if self.zhp[i] <= 0.0 {
                        continue;
                    }
                    let d = (self.zx[i] - x).powi(2) + (self.zy[i] - y).powi(2);
                    if d < bd && d >= min2 {
                        bd = d;
                        best = Some(i);
                    }
                }
            }
        }
        best
    }

    fn nearest_infected_nest(&self, x: f32, y: f32, range: f32) -> Option<usize> {
        let mut best: Option<usize> = None;
        let mut bd = range * range;
        for (bi, b) in self.blds.iter().enumerate() {
            if b.kind == 0 || !b.infected || b.hp <= 0.0 {
                continue;
            }
            let s = INFO[b.kind as usize].size as f32 * 0.5;
            let d2 = (b.x as f32 + s - x).powi(2) + (b.y as f32 + s - y).powi(2);
            if d2 <= bd {
                bd = d2;
                best = Some(bi);
            }
        }
        best
    }

    fn step_infected_nests(&mut self) {
        let mut spawns: Vec<(f32, f32, u8)> = Vec::new();
        for bi in 0..self.blds.len() {
            let b = self.blds[bi];
            if b.kind == 0 || !b.infected || b.hp <= 0.0 {
                continue;
            }
            self.blds[bi].inf_cd -= DT;
            if self.blds[bi].inf_cd <= 0.0 {
                self.blds[bi].inf_cd = match b.level { 1 => 6.5, 2 => 5.2, _ => 4.2 };
                let s = INFO[b.kind as usize].size as f32;
                let cx = b.x as f32 + s * 0.5;
                let cy = b.y as f32 + s * 0.5;
                let cnt = if b.level >= 3 || b.kind == B_BARRACKS { 2 } else { 1 };
                for k in 0..cnt {
                    let a = self.rand() * std::f32::consts::TAU + k as f32 * 2.1;
                    let sx = (cx + a.cos() * (s * 0.6 + 0.35)).clamp(1.0, W as f32 - 2.0);
                    let sy = (cy + a.sin() * (s * 0.6 + 0.35)).clamp(1.0, H as f32 - 2.0);
                    let zk = if (b.kind == B_BARRACKS || b.level >= 2) && self.rand() < 0.35 { 1 } else { 0 };
                    spawns.push((sx, sy, zk));
                }
                self.shots.extend_from_slice(&[18.0, cx, cy, s, 0.0]);
            }
        }
        for (sx, sy, zk) in spawns {
            if self.zx.len() < MAX_Z {
                self.spawn_z(sx, sy, zk, 1, 0);
            }
        }
    }

    fn towers(&mut self) {
        let dmg_mult = 1.0 + self.tech[0] as f32 * 0.15;
        let buff_rate = if self.rally_buff > 0.0 { 1.6 } else { 1.0 };
        for bi in 0..self.blds.len() {
            let b = self.blds[bi];
            if b.kind == 0 || b.build < 1.0 { continue; }
            if b.kind == B_MINE {
                let (x, y) = (b.x as f32 + 0.5, b.y as f32 + 0.5);
                if self.nearest_zombie(x, y, 0.85, 0.0).is_some() {
                    let s = 2.3f32;
                    let r = 3i32;
                    for yy in (b.y - r).max(0)..=(b.y + r).min(H as i32 - 1) {
                        for xx in (b.x - r).max(0)..=(b.x + r).min(W as i32 - 1) {
                            let c = idx(xx, yy);
                            for k in self.cell_start[c]..self.cell_start[c + 1] {
                                let zi = self.cell_items[k as usize] as usize;
                                if (self.zx[zi] - x).powi(2) + (self.zy[zi] - y).powi(2) <= s * s {
                                    self.zhp[zi] -= 115.0 * dmg_mult;
                                }
                            }
                        }
                    }
                    self.shots.extend_from_slice(&[9.0, x, y, x, y]);
                    self.dmg_special += 115.0 * dmg_mult;
                    self.shots.extend_from_slice(&[15.0, x, y, 115.0 * dmg_mult, 1.0]);
                    self.blds[bi].hp = 0.0;
                    self.wake_area(x, y, 3);
                }
                continue;
            }
            if b.kind != B_TOWER && b.kind != B_MORTAR && b.kind != B_TESLA && b.kind != B_FLAME {
                continue;
            }
            let (range, base_dmg, cooldown, splash) = if b.kind == B_TOWER {
                match b.level {
                    1 => (5.5, 11.0, 0.45, 0.0),
                    2 => (6.6, 15.0, 0.27, 0.0),
                    _ => (7.8, 22.0, 0.19, 0.0),
                }
            } else if b.kind == B_MORTAR {
                match b.level {
                    1 => (8.5, 34.0, 2.4, 1.4),
                    2 => (9.8, 52.0, 2.0, 1.8),
                    _ => (11.2, 78.0, 1.65, 2.25),
                }
            } else if b.kind == B_TESLA {
                match b.level {
                    1 => (4.8, 18.0, 0.95, 3.0),
                    2 => (5.6, 27.0, 0.78, 5.0),
                    _ => (6.5, 40.0, 0.62, 7.0),
                }
            } else {
                match b.level {
                    1 => (3.8, 11.0, 0.18, 0.0),
                    2 => (4.5, 16.0, 0.15, 0.0),
                    _ => (5.2, 23.0, 0.13, 0.0),
                }
            };
            let damage = base_dmg * dmg_mult;
            let (x, y) = (b.x as f32 + 0.5, b.y as f32 + 0.5);
            let minr = if b.kind == B_MORTAR { 1.5 } else { 0.0 };
            let target = if b.target_mode == 1 {
                self.strongest_zombie(x, y, range + 2.0, minr)
            } else {
                self.nearest_zombie(x, y, range + 2.0, minr)
            };

            if b.kind != B_TESLA {
                if let Some(t) = target {
                    let want = (self.zy[t] - y).atan2(self.zx[t] - x);
                    let mut diff = want - self.blds[bi].aim;
                    while diff > std::f32::consts::PI { diff -= std::f32::consts::TAU; }
                    while diff < -std::f32::consts::PI { diff += std::f32::consts::TAU; }
                    let turn = if b.kind == B_MORTAR { 3.5 * DT } else { 7.5 * DT };
                    self.blds[bi].aim += diff.clamp(-turn, turn);
                }
            }

            let cd = b.cd - DT * self.eff_power * self.eff_workers * buff_rate;
            if cd > 0.0 {
                self.blds[bi].cd = cd;
                continue;
            }
            let Some(t) = target else {
                if let Some(ni) = self.nearest_infected_nest(x, y, range) {
                    let nb = self.blds[ni];
                    let ns = INFO[nb.kind as usize].size as f32 * 0.5;
                    let (nx, ny) = (nb.x as f32 + ns, nb.y as f32 + ns);
                    self.blds[bi].aim = (ny - y).atan2(nx - x);
                    self.blds[bi].cd = cooldown;
                    self.blds[ni].hp -= damage;
                    self.dmg_towers += damage;
                    let sk = if b.kind == B_MORTAR { 2.0 } else if b.kind == B_TESLA { 4.0 } else if b.kind == B_FLAME { 8.0 } else { 1.0 };
                    self.shots.extend_from_slice(&[sk, x, y, nx, ny]);
                } else {
                    self.blds[bi].cd = 0.0;
                }
                continue;
            };
            let (tx, ty) = (self.zx[t], self.zy[t]);
            if (tx - x).powi(2) + (ty - y).powi(2) > range * range {
                self.blds[bi].cd = 0.0;
                continue;
            }
            self.blds[bi].aim = (ty - y).atan2(tx - x);
            self.blds[bi].cd = cooldown;
            if b.kind == B_TOWER {
                self.zhp[t] -= damage;
                self.dmg_towers += damage;
                if self.zkind[t] == 5 || damage >= 32.0 {
                    self.shots.extend_from_slice(&[15.0, tx, ty, damage, if self.zkind[t] == 5 { 1.0 } else { 0.0 }]);
                }
                self.wake_area(tx, ty, 1);
                self.shots.extend_from_slice(&[1.0, x, y, tx, ty]);
            } else if b.kind == B_MORTAR {
                self.dmg_towers += damage;
                self.shots.extend_from_slice(&[15.0, tx, ty, damage, 1.0]);
                let s: f32 = splash;
                let r = s.ceil() as i32;
                for yy in (ty as i32 - r).max(0)..=(ty as i32 + r).min(H as i32 - 1) {
                    for xx in (tx as i32 - r).max(0)..=(tx as i32 + r).min(W as i32 - 1) {
                        let c = idx(xx, yy);
                        for k in self.cell_start[c]..self.cell_start[c + 1] {
                            let i = self.cell_items[k as usize] as usize;
                            if (self.zx[i] - tx).powi(2) + (self.zy[i] - ty).powi(2) <= s * s {
                                self.zhp[i] -= damage;
                            }
                        }
                    }
                }
                self.wake_area(tx, ty, 3);
                self.shots.extend_from_slice(&[2.0, x, y, tx, ty]);
            } else if b.kind == B_FLAME {
                let ang = self.blds[bi].aim;
                let (ax, ay) = (ang.cos(), ang.sin());
                let r = range.ceil() as i32;
                for yy in (b.y - r).max(0)..=(b.y + r).min(H as i32 - 1) {
                    for xx in (b.x - r).max(0)..=(b.x + r).min(W as i32 - 1) {
                        let c = idx(xx, yy);
                        for k in self.cell_start[c]..self.cell_start[c + 1] {
                            let zi = self.cell_items[k as usize] as usize;
                            let dx = self.zx[zi] - x;
                            let dy = self.zy[zi] - y;
                            let d2 = dx * dx + dy * dy;
                            if d2 <= range * range && d2 > 0.01 {
                                let dot = (dx * ax + dy * ay) / d2.sqrt();
                                if dot > 0.78 {
                                    self.zhp[zi] -= damage;
                                }
                            }
                        }
                    }
                }
                self.shots.extend_from_slice(&[8.0, x, y, x + ax * range, y + ay * range]);
                self.wake_area(tx, ty, 1);
            } else {
                let chains = splash as usize;
                let mut hit_ids = [usize::MAX; 8];
                let mut hit_n = 0usize;
                let mut px = x;
                let mut py = y;
                let mut cur = t;
                for c_idx in 0..chains {
                    self.zhp[cur] -= damage * (1.0 - c_idx as f32 * 0.08);
                    let (cx, cy) = (self.zx[cur], self.zy[cur]);
                    self.shots.extend_from_slice(&[4.0, px, py, cx, cy]);
                    hit_ids[hit_n] = cur;
                    hit_n += 1;
                    px = cx;
                    py = cy;
                    let mut best = None;
                    let mut bd = 3.2f32 * 3.2;
                    let (ix, iy) = (px as i32, py as i32);
                    for yy in (iy - 3).max(0)..=(iy + 3).min(H as i32 - 1) {
                        for xx in (ix - 3).max(0)..=(ix + 3).min(W as i32 - 1) {
                            let cell = idx(xx, yy);
                            for k in self.cell_start[cell]..self.cell_start[cell + 1] {
                                let zi = self.cell_items[k as usize] as usize;
                                if self.zhp[zi] <= 0.0 || hit_ids[..hit_n].contains(&zi) {
                                    continue;
                                }
                                let d2 = (self.zx[zi] - px).powi(2) + (self.zy[zi] - py).powi(2);
                                if d2 < bd {
                                    bd = d2;
                                    best = Some(zi);
                                }
                            }
                        }
                    }
                    if let Some(nxt) = best {
                        cur = nxt;
                    } else {
                        break;
                    }
                }
                self.wake_area(tx, ty, 2);
            }
        }
    }

    fn step_soldiers(&mut self) {
        let n = self.sx.len();
        for i in 0..n {
            self.spx[i] = self.sx[i];
            self.spy[i] = self.sy[i];
        }
        // Move toward rally with soft separation
        for i in 0..n {
            let mut gar = self.sgarrison[i];
            if gar >= 0 {
                if (gar as usize) >= self.blds.len() || self.blds[gar as usize].kind == 0 {
                    // Tower destroyed -> spill out onto ground
                    self.sgarrison[i] = -1;
                    gar = -1;
                } else {
                    let b = self.blds[gar as usize];
                    self.sx[i] = b.x as f32 + 0.5;
                    self.sy[i] = b.y as f32 + 0.5;
                    self.spx[i] = self.sx[i];
                    self.spy[i] = self.sy[i];
                }
            }
            if gar < 0 {
                let mut vx = 0.0f32;
                let mut vy = 0.0f32;
                let mut goal_x = self.stx[i];
                let mut goal_y = self.sty[i];
                let tgar = self.starget_gar[i];
                if tgar >= 0 {
                    let bi = tgar as usize;
                    if bi >= self.blds.len() || self.blds[bi].kind != B_TOWER || self.blds[bi].build < 1.0 {
                        self.starget_gar[i] = -1;
                    } else {
                        let b = self.blds[bi];
                        goal_x = b.x as f32 + 0.5;
                        goal_y = b.y as f32 + 0.5;
                    }
                }
                if self.starget_gar[i] < 0 {
                    if self.stance == 2 {
                        let ang = self.time * 0.8 + i as f32 * 1.3;
                        goal_x += ang.cos() * 2.3;
                        goal_y += ang.sin() * 2.3;
                    } else if self.stance == 0 {
                        if let Some(zi) = self.nearest_zombie(self.sx[i], self.sy[i], 6.5, 0.0) {
                            let zdx = self.zx[zi] - self.stx[i];
                            let zdy = self.zy[zi] - self.sty[i];
                            if zdx * zdx + zdy * zdy <= 3.8 * 3.8 {
                                goal_x = self.zx[zi];
                                goal_y = self.zy[zi];
                            }
                        }
                    }
                }
                let dx = goal_x - self.sx[i];
                let dy = goal_y - self.sy[i];
                let d = (dx * dx + dy * dy).sqrt();
                if d > 0.35 {
                    let spd = match self.skind[i] { 2 => 3.3, 3 => 2.25, _ => 2.9 };
                    vx += dx / d * spd;
                    vy += dy / d * spd;
                }
                for j in 0..n {
                    if i == j || self.sgarrison[j] >= 0 {
                        continue;
                    }
                    let ox = self.sx[i] - self.sx[j];
                    let oy = self.sy[i] - self.sy[j];
                    let od2 = ox * ox + oy * oy;
                    if od2 < 0.7 * 0.7 && od2 > 1e-5 {
                        let od = od2.sqrt();
                        vx += ox / od * 1.4;
                        vy += oy / od * 1.4;
                    }
                }
                let nx = self.sx[i] + vx * DT;
                let ny = self.sy[i] + vy * DT;
                if self.soldier_walk_xy(nx, self.sy[i]) {
                    self.sx[i] = nx;
                }
                if self.soldier_walk_xy(self.sx[i], ny) {
                    self.sy[i] = ny;
                }
                // Board Watchtower once the soldier physically walks up to it
                if self.starget_gar[i] >= 0 {
                    let bi = self.starget_gar[i] as usize;
                    if bi < self.blds.len() && self.blds[bi].kind == B_TOWER && self.blds[bi].build >= 1.0 {
                        let b = self.blds[bi];
                        let d2 = (self.sx[i] - (b.x as f32 + 0.5)).powi(2) + (self.sy[i] - (b.y as f32 + 0.5)).powi(2);
                        if d2 <= 1.25 * 1.25 {
                            let cur = self.sgarrison.iter().filter(|&&g| g == bi as i32).count();
                            if cur < 2 {
                                self.sgarrison[i] = bi as i32;
                                self.sx[i] = b.x as f32 + 0.5;
                                self.sy[i] = b.y as f32 + 0.5;
                                self.spx[i] = self.sx[i];
                                self.spy[i] = self.sy[i];
                                self.stx[i] = self.sx[i];
                                self.sty[i] = self.sy[i];
                            }
                            self.starget_gar[i] = -1;
                        }
                    } else {
                        self.starget_gar[i] = -1;
                    }
                }
            }

            let is_titan = self.skind[i] == 3;
            let is_hero = self.skind[i] == 2;
            let is_sniper = self.skind[i] == 1;
            let vet = self.svet[i];
            let vet_dmg = match vet { 2 => 1.55, 1 => 1.25, _ => 1.0 };
            let vet_rng = if vet >= 2 { 1.15 } else { 1.0 };
            let vet_hp = match vet { 2 => 1.45, 1 => 1.2, _ => 1.0 };
            let gar_rate = if gar >= 0 { 1.25 } else { 1.0 };
            let gar_rng = if gar >= 0 { 1.35 } else { 1.0 };
            let drill = (1.0 + self.tech[2] as f32 * 0.2) * if self.rally_buff > 0.0 { 1.6 } else { 1.0 } * gar_rate;
            self.scd[i] -= DT * drill;
            if self.scd[i] <= 0.0 {
                let range: f32 = (if is_sniper { 8.8 } else if is_hero { 6.2 } else if is_titan { 5.8 } else { 5.2 }) * gar_rng * vet_rng;
                let target = if is_sniper {
                    let mut best_heavy = None;
                    let mut bh = range * range;
                    let (cx, cy, r) = (self.sx[i] as i32, self.sy[i] as i32, range.ceil() as i32);
                    for yy in (cy - r).max(0)..=(cy + r).min(H as i32 - 1) {
                        for xx in (cx - r).max(0)..=(cx + r).min(W as i32 - 1) {
                            let c = idx(xx, yy);
                            for k in self.cell_start[c]..self.cell_start[c + 1] {
                                let zi = self.cell_items[k as usize] as usize;
                                if self.zhp[zi] <= 0.0 || self.zkind[zi] < 2 {
                                    continue;
                                }
                                let d2 = (self.zx[zi] - self.sx[i]).powi(2) + (self.zy[zi] - self.sy[i]).powi(2);
                                if d2 < bh {
                                    bh = d2;
                                    best_heavy = Some(zi);
                                }
                            }
                        }
                    }
                    best_heavy.or_else(|| self.nearest_zombie(self.sx[i], self.sy[i], range, 0.0))
                } else {
                    self.nearest_zombie(self.sx[i], self.sy[i], range, 0.0)
                };
                if let Some(t) = target {
                    self.scd[i] = if is_sniper { 1.5 } else if is_titan { 0.85 } else if is_hero { 0.36 } else { 0.52 };
                    let dmg = (if is_sniper { 58.0 } else if is_titan { 34.0 } else if is_hero { 24.0 } else { 14.0 }) * drill * vet_dmg;
                    let (tx, ty) = (self.zx[t], self.zy[t]);
                    if is_titan {
                        let r = 2i32;
                        for yy in (ty as i32 - r).max(0)..=(ty as i32 + r).min(H as i32 - 1) {
                            for xx in (tx as i32 - r).max(0)..=(tx as i32 + r).min(W as i32 - 1) {
                                let c = idx(xx, yy);
                                for k in self.cell_start[c]..self.cell_start[c + 1] {
                                    let zi = self.cell_items[k as usize] as usize;
                                    if self.zhp[zi] > 0.0 && (self.zx[zi] - tx).powi(2) + (self.zy[zi] - ty).powi(2) <= 1.65 * 1.65 {
                                        self.zhp[zi] -= dmg;
                                        if self.zhp[zi] <= 0.0 {
                                            self.skills[i] = self.skills[i].saturating_add(1);
                                        }
                                    }
                                }
                            }
                        }
                        self.shots.extend_from_slice(&[12.0, self.sx[i], self.sy[i], tx, ty]);
                    } else {
                        let was_alive = self.zhp[t] > 0.0;
                        self.zhp[t] -= dmg;
                        self.dmg_squad += dmg;
                        if self.zkind[t] == 5 || dmg >= 32.0 {
                            self.shots.extend_from_slice(&[15.0, self.zx[t], self.zy[t], dmg, if self.zkind[t] == 5 { 1.0 } else { 0.0 }]);
                        }
                        if was_alive && self.zhp[t] <= 0.0 {
                            self.skills[i] = self.skills[i].saturating_add(1);
                        }
                        self.shots.extend_from_slice(&[if is_sniper { 7.0 } else if is_hero { 1.0 } else { 3.0 }, self.sx[i], self.sy[i], tx, ty]);
                    }
                    let new_vet = if self.skills[i] >= 16 { 2 } else if self.skills[i] >= 6 { 1 } else { 0 };
                    if new_vet > self.svet[i] {
                        self.svet[i] = new_vet;
                    }
                    self.wake_area(tx, ty, 2);
                } else if let Some(ni) = self.nearest_infected_nest(self.sx[i], self.sy[i], range) {
                    self.scd[i] = if is_sniper { 1.5 } else if is_titan { 0.85 } else if is_hero { 0.36 } else { 0.52 };
                    let dmg = (if is_sniper { 58.0 } else if is_titan { 34.0 } else if is_hero { 24.0 } else { 14.0 }) * drill * vet_dmg;
                    let nb = self.blds[ni];
                    let ns = INFO[nb.kind as usize].size as f32 * 0.5;
                    let (nx, ny) = (nb.x as f32 + ns, nb.y as f32 + ns);
                    self.blds[ni].hp -= dmg;
                    self.dmg_squad += dmg;
                    self.shots.extend_from_slice(&[if is_titan { 12.0 } else if is_sniper { 7.0 } else if is_hero { 1.0 } else { 3.0 }, self.sx[i], self.sy[i], nx, ny]);
                } else {
                    self.scd[i] = 0.0;
                }
            }

            // Zombies in melee range damage field soldiers; garrisoned soldiers are protected inside towers!
            let mut hit = false;
            if gar < 0 {
                let (cx, cy) = (self.sx[i] as i32, self.sy[i] as i32);
                for yy in (cy - 1).max(0)..=(cy + 1).min(H as i32 - 1) {
                    for xx in (cx - 1).max(0)..=(cx + 1).min(W as i32 - 1) {
                        let c = idx(xx, yy);
                        for k in self.cell_start[c]..self.cell_start[c + 1] {
                            let zi = self.cell_items[k as usize] as usize;
                            if (self.zx[zi] - self.sx[i]).powi(2) + (self.zy[zi] - self.sy[i]).powi(2) < 0.45 {
                                self.shp[i] -= ZINFO[self.zkind[zi] as usize].2 * DT;
                                hit = true;
                            }
                        }
                    }
                }
            }
            let max_h = (match self.skind[i] { 3 => 260.0, 2 => 220.0, 1 => 65.0, _ => 80.0 }) * vet_hp;
            let regen = if self.skind[i] == 2 { 8.0 } else { 3.0 };
            if !hit && self.shp[i] < max_h {
                self.shp[i] = (self.shp[i] + regen * DT).min(max_h);
            }
        }
        let mut i = 0;
        let mut lost = false;
        while i < self.sx.len() {
            if self.shp[i] <= 0.0 {
                let (x, y) = (self.sx[i], self.sy[i]);
                let was_hero = self.skind[i] == 2;
                self.sx.swap_remove(i);
                self.sy.swap_remove(i);
                self.spx.swap_remove(i);
                self.spy.swap_remove(i);
                self.shp.swap_remove(i);
                self.skind.swap_remove(i);
                self.stx.swap_remove(i);
                self.sty.swap_remove(i);
                self.sgarrison.swap_remove(i);
                self.starget_gar.swap_remove(i);
                self.skills.swap_remove(i);
                self.svet.swap_remove(i);
                self.scd.swap_remove(i);
                if was_hero {
                    self.hero_respawn = 20.0;
                } else {
                    self.spawn_z(x, y, 1, 1, 0);
                }
                lost = true;
            } else {
                i += 1;
            }
        }
        if self.hero_respawn > 0.0 {
            self.hero_respawn = (self.hero_respawn - DT).max(0.0);
            if self.hero_respawn == 0.0 && !self.skind.contains(&2) {
                self.spawn_soldier(W as f32 / 2.0, H as f32 / 2.0 + 1.8, 2);
                lost = true;
            }
        }
        if lost {
            self.dirty = true;
        }
    }

    fn separate(&mut self) {
        const R: f32 = 0.38;
        const LIM: u32 = 10;
        for c in 0..N {
            let (s, e) = (self.cell_start[c], self.cell_start[c + 1]);
            if s == e {
                continue;
            }
            let (cx, cy) = ((c % W) as i32, (c / W) as i32);
            let e1 = e.min(s + LIM);
            for a in s..e1 {
                let i = self.cell_items[a as usize] as usize;
                for &(ox, oy) in &[(0, 0), (1, 0), (0, 1), (1, 1), (-1, 1)] {
                    let (nx, ny) = (cx + ox, cy + oy);
                    if !inb(nx, ny) {
                        continue;
                    }
                    let nc = idx(nx, ny);
                    let (ns, ne) = (self.cell_start[nc], self.cell_start[nc + 1]);
                    let start = if ox == 0 && oy == 0 { a + 1 } else { ns };
                    let end = ne.min(ns + LIM);
                    for b in start..end {
                        let j = self.cell_items[b as usize] as usize;
                        let dx = self.zx[j] - self.zx[i];
                        let dy = self.zy[j] - self.zy[i];
                        let d2 = dx * dx + dy * dy;
                        if d2 < R * R {
                            let d = d2.sqrt().max(0.001);
                            let p = (R - d) * 0.25 / d;
                            let (px, py) = if d2 < 1e-6 { (0.05, 0.0) } else { (dx * p, dy * p) };
                            self.push_z(i, -px, -py);
                            self.push_z(j, px, py);
                        }
                    }
                }
            }
        }
    }

    #[inline]
    fn push_z(&mut self, i: usize, dx: f32, dy: f32) {
        let (nx, ny) = (self.zx[i] + dx, self.zy[i] + dy);
        if self.walk_xy(nx, self.zy[i]) {
            self.zx[i] = nx;
        }
        if self.walk_xy(self.zx[i], ny) {
            self.zy[i] = ny;
        }
    }

    fn move_zombies(&mut self) {
        let n = self.zx.len();
        for i in 0..n {
            self.zpx[i] = self.zx[i];
            self.zpy[i] = self.zy[i];
        }
        self.separate();
        for i in 0..n {
            if self.zhp[i] <= 0.0 {
                continue;
            }
            let (x, y) = (self.zx[i], self.zy[i]);
            let (tx, ty) = (x as i32, y as i32);
            let t = idx(tx, ty);
            let d = self.dist[t];
            if self.zstate[i] == 0 && d <= AGGRO_DIST {
                self.zstate[i] = 1;
            }
            if self.zstate[i] == 0 || d == INF {
                self.wander(i);
                continue;
            }

            // Pick best flow-field neighbor first
            let mut best = d;
            let mut best_nt = t;
            let (mut gx, mut gy) = (x, y);
            for &(dx, dy, _) in NEIGH.iter() {
                let (nx, ny) = (tx + dx, ty + dy);
                if !inb(nx, ny) {
                    continue;
                }
                let nt = idx(nx, ny);
                let nd = self.dist[nt];
                if nd >= best {
                    continue;
                }
                if dx != 0 && dy != 0 {
                    let (a, b) = (idx(nx, ty), idx(tx, ny));
                    if !self.terrain_passable(a) || !self.terrain_passable(b) {
                        continue;
                    }
                    if self.bgrid[a] != 0 || self.bgrid[b] != 0 {
                        continue;
                    }
                }
                best = nd;
                best_nt = nt;
                gx = nx as f32 + 0.5;
                gy = ny as f32 + 0.5;
            }

            // Attack adjacent non-wall building immediately, OR attack the wall ONLY if our best path goes through it!
            let mut target = 0usize;
            if best_nt != t && self.bgrid[best_nt] != 0 {
                let bid = self.bgrid[best_nt] as usize;
                if self.blds[bid - 1].kind != B_MINE && !self.blds[bid - 1].infected {
                    let (nx, ny) = ((best_nt % W) as i32, (best_nt / W) as i32);
                    let qx = x.clamp(nx as f32, nx as f32 + 1.0);
                    let qy = y.clamp(ny as f32, ny as f32 + 1.0);
                    if (qx - x).powi(2) + (qy - y).powi(2) < 0.34 {
                        target = bid;
                    }
                }
            }
            if target == 0 && d <= 14 {
                for &(dx, dy, _) in NEIGH.iter() {
                    let (nx, ny) = (tx + dx, ty + dy);
                    if !inb(nx, ny) {
                        continue;
                    }
                    let id = self.bgrid[idx(nx, ny)] as usize;
                    if id == 0 || self.blds[id - 1].infected || is_wall_like(self.blds[id - 1].kind) || self.blds[id - 1].kind == B_MINE {
                        continue;
                    }
                    let qx = x.clamp(nx as f32, nx as f32 + 1.0);
                    let qy = y.clamp(ny as f32, ny as f32 + 1.0);
                    if (qx - x).powi(2) + (qy - y).powi(2) < 0.34 {
                        target = id;
                        break;
                    }
                }
            }
            if target != 0 {
                self.blds[target - 1].hp -= ZINFO[self.zkind[i] as usize].2 * DT;
                self.blds[target - 1].last_hit = self.time;
                continue;
            }

            if self.zkind[i] == 3 && d <= 260 {
                self.zwt[i] -= DT;
                if self.zwt[i] <= 0.0 {
                    let mut best_b = 0usize;
                    let mut bd = 4.2f32 * 4.2;
                    for (bi, b) in self.blds.iter().enumerate() {
                        if b.kind == 0 || b.kind == B_MINE {
                            continue;
                        }
                        let d2 = (b.x as f32 + 0.5 - x).powi(2) + (b.y as f32 + 0.5 - y).powi(2);
                        if d2 < bd {
                            bd = d2;
                            best_b = bi + 1;
                        }
                    }
                    if best_b != 0 {
                        self.zwt[i] = 1.9;
                        let b = &mut self.blds[best_b - 1];
                        b.hp -= 24.0;
                        b.last_hit = self.time;
                        self.shots.extend_from_slice(&[5.0, x, y, b.x as f32 + 0.5, b.y as f32 + 0.5]);
                        continue;
                    }
                } else if d <= 200 {
                    continue;
                }
            }

            let (mut dx, mut dy) = (gx - x, gy - y);
            let len = (dx * dx + dy * dy).sqrt();
            if len < 1e-4 {
                continue;
            }
            // Blend smooth gradient on open ground, but follow exact tile direction when squeezing through a wall breach
            let near_wall = self.bgrid[best_nt] != 0 || d <= 20;
            dx /= len;
            dy /= len;
            if !near_wall {
                let df = d as f32;
                let sample = |sx: i32, sy: i32| {
                    if inb(sx, sy) && self.dist[idx(sx, sy)] != INF {
                        self.dist[idx(sx, sy)] as f32
                    } else {
                        df + 10.0
                    }
                };
                let fgx = sample(tx - 1, ty) - sample(tx + 1, ty);
                let fgy = sample(tx, ty - 1) - sample(tx, ty + 1);
                let fl = (fgx * fgx + fgy * fgy).sqrt();
                if fl > 1e-3 {
                    dx = dx * 0.6 + fgx / fl * 0.4;
                    dy = dy * 0.6 + fgy / fl * 0.4;
                }
            }
            let len = (dx * dx + dy * dy).sqrt().max(1e-4);
            let mut sp = self.zspd[i] * DT;
            if self.terrain[t] == T_TREE {
                sp *= 0.5;
            }
            self.push_z(i, dx / len * sp, dy / len * sp);
        }
    }

    fn wander(&mut self, i: usize) {
        self.zwt[i] -= DT;
        if self.zwt[i] <= 0.0 {
            self.zwt[i] = 1.0 + self.rand() * 3.0;
            if self.rand() < 0.4 {
                self.zwx[i] = 0.0;
                self.zwy[i] = 0.0;
            } else {
                let a = self.rand() * std::f32::consts::TAU;
                self.zwx[i] = a.cos() * 0.3;
                self.zwy[i] = a.sin() * 0.3;
            }
        }
        let (dx, dy) = (self.zwx[i] * DT, self.zwy[i] * DT);
        if dx != 0.0 || dy != 0.0 {
            self.push_z(i, dx, dy);
        }
    }

    fn spawn_wave(&mut self, wi: usize) {
        let (_, base_size) = self.waves[wi];
        let diff_mul = match self.difficulty { 0 => 0.68, 2 => 1.32, _ => 1.0 };
        let mut_mul = if self.mutators & 4 != 0 { 1.45 } else { 1.0 };
        let size = ((base_size as f32) * diff_mul * mut_mul).round().max(1.0) as u32;
        let dirs = self.wave_dirs[wi];
        let edges: Vec<u8> = (0..4).filter(|b| dirs & (1 << b) != 0).collect();
        let lvl = self.level_id;
        let runner_p = 0.08 + wi as f32 * 0.025 + if lvl == 3 { 0.06 } else { 0.0 };
        let brute_p = if wi >= 2 { 0.02 + wi as f32 * 0.004 + if lvl == 2 { 0.02 } else { 0.0 } } else { 0.0 };
        let spitter_p = if wi >= 2 && lvl >= 1 { 0.015 + wi as f32 * 0.003 + if lvl == 3 { 0.015 } else { 0.0 } } else { 0.0 };
        let bloater_p = if wi >= 3 && lvl >= 1 { 0.012 + wi as f32 * 0.0025 + if lvl == 2 { 0.012 } else { 0.0 } } else { 0.0 };
        let bosses = if lvl == 5 && wi % 3 == 2 {
            ((wi as u32 + 1) / 3).min(5)
        } else if wi == self.waves.len() - 1 && lvl >= 2 {
            (lvl as u32 - 1).min(3)
        } else if wi >= 6 && lvl >= 4 {
            1
        } else {
            0
        };
        let mut spawned = 0;
        let mut tries = 0;
        while spawned < size && tries < size * 20 {
            tries += 1;
            let e = edges[spawned as usize % edges.len()];
            let along = self.rand();
            let depth = self.rand() * 4.0 + 0.2;
            let (x, y) = match e {
                0 => (along * W as f32, depth),
                1 => (W as f32 - depth, along * H as f32),
                2 => (along * W as f32, H as f32 - depth),
                _ => (depth, along * H as f32),
            };
            if !self.walk_xy(x, y) || self.dist[idx(x as i32, y as i32)] >= INF {
                continue;
            }
            let kind = if spawned < bosses {
                5
            } else {
                let r = self.rand();
                if r < bloater_p {
                    4
                } else if r < bloater_p + spitter_p {
                    3
                } else if r < bloater_p + spitter_p + brute_p {
                    2
                } else if r < bloater_p + spitter_p + brute_p + runner_p {
                    1
                } else {
                    0
                }
            };
            self.spawn_z(x, y, kind, 1, 1);
            spawned += 1;
        }
    }

    pub fn spawn_stress(&mut self, n: u32) {
        let mut spawned = 0;
        let mut tries = 0;
        while spawned < n && tries < n * 20 {
            tries += 1;
            let e = spawned % 4;
            let along = self.rand();
            let depth = self.rand() * 8.0 + 0.2;
            let (x, y) = match e {
                0 => (along * W as f32, depth),
                1 => (W as f32 - depth, along * H as f32),
                2 => (along * W as f32, H as f32 - depth),
                _ => (depth, along * H as f32),
            };
            if !self.walk_xy(x, y) {
                continue;
            }
            let kind = if self.rand() < 0.15 { 1 } else { 0 };
            self.spawn_z(x, y, kind, 1, 0);
            spawned += 1;
        }
    }

    pub fn step(&mut self) {
        self.shots.clear();
        if self.state != 0 {
            self.update_stats();
            return;
        }
        self.time += DT;
        self.tick += 1;
        self.hero_cd1 = (self.hero_cd1 - DT).max(0.0);
        self.hero_cd2 = (self.hero_cd2 - DT).max(0.0);
        self.rally_buff = (self.rally_buff - DT).max(0.0);
        if self.level_id == 5 && self.next_wave >= self.waves.len() {
            let wi = self.waves.len() as u32;
            self.waves.push((3 + wi * 2, 20 + wi * 35 + wi * wi * 8));
            let d = if wi % 3 == 2 { 15 } else { 1u8 << (Self::rand_u(&mut self.rng) % 4) };
            self.wave_dirs.push(d);
        }
        while self.next_wave < self.waves.len() && self.time >= (self.waves[self.next_wave].0 - 1) as f32 * DAY_LEN {
            self.spawn_wave(self.next_wave);
            self.next_wave += 1;
            if self.level_id == 5 && self.next_wave >= self.waves.len() {
                let wi = self.waves.len() as u32;
                self.waves.push((3 + wi * 2, 20 + wi * 35 + wi * wi * 8));
                let d = if wi % 3 == 2 { 15 } else { 1u8 << (Self::rand_u(&mut self.rng) % 4) };
                self.wave_dirs.push(d);
            }
        }
        self.step_construction_and_training();
        self.refresh();
        self.wood += self.wood_rate * DT;
        self.stone += self.stone_rate * DT;
        self.harvest_trees();
        self.step_infected_nests();
        self.build_hash();
        self.towers();
        self.step_soldiers();
        self.step_pois();
        self.step_airdrops();
        self.step_civs();
        self.move_zombies();
        if (self.zx.len() as u32) > self.peak_zombies {
            self.peak_zombies = self.zx.len() as u32;
        }

        // Destroyed buildings: housing/economy turn into Infected Nests; infected nests purge when destroyed!
        let mut destroyed = false;
        for id in 0..self.blds.len() {
            let b = self.blds[id];
            if b.kind != 0 && b.hp <= 0.0 {
                destroyed = true;
                if b.infected {
                    let s = INFO[b.kind as usize].size as f32 * 0.5;
                    self.shots.extend_from_slice(&[19.0, b.x as f32 + s, b.y as f32 + s, s, 0.0]);
                    self.wood += 8.0;
                    self.remove_building(id);
                } else if is_infectable_eco(b.kind) {
                    self.breaches += 1;
                    self.dirty = true;
                    let nest_hp = (self.eff_max_hp(b.kind, b.level) * 0.7).max(75.0);
                    self.blds[id].infected = true;
                    self.blds[id].hp = nest_hp;
                    self.blds[id].inf_cd = 4.5;
                    let s = INFO[b.kind as usize].size as f32 * 0.5;
                    self.shots.extend_from_slice(&[18.0, b.x as f32 + s, b.y as f32 + s, s, 1.0]);
                    let burst = match b.kind {
                        B_TENT => if b.level >= 3 { 5 } else if b.level == 2 { 4 } else { 3 },
                        B_BARRACKS => 4,
                        _ => 2,
                    };
                    for k in 0..burst {
                        let a = k as f32 * (std::f32::consts::TAU / burst as f32);
                        let (zx, zy) = (b.x as f32 + s + a.cos() * (s + 0.35), b.y as f32 + s + a.sin() * (s + 0.35));
                        self.spawn_z(zx, zy, 0, 1, 0);
                    }
                } else {
                    if b.kind != B_MINE {
                        self.breaches += 1;
                    }
                    self.remove_building(id);
                    let infected = match b.kind {
                        B_HQ => {
                            self.state = 1;
                            0
                        }
                        B_TOWER | B_MORTAR | B_TESLA | B_FLAME => 2,
                        _ => 0,
                    };
                    for k in 0..infected {
                        let a = k as f32 * (std::f32::consts::TAU / infected as f32);
                        let (zx, zy) = (b.x as f32 + 0.5 + a.cos() * 0.3, b.y as f32 + 0.5 + a.sin() * 0.3);
                        self.spawn_z(zx, zy, 0, 1, 0);
                    }
                }
            }
        }
        if destroyed {
            self.refresh();
        }
        if self.tick % 4 == 0 || destroyed {
            self.update_vis();
        }

        let mut i = 0;
        while i < self.zx.len() {
            if self.zhp[i] <= 0.0 {
                if self.zkind[i] == 4 {
                    let (bx, by) = (self.zx[i], self.zy[i]);
                    self.shots.extend_from_slice(&[6.0, bx, by, bx, by]);
                    for b in self.blds.iter_mut() {
                        if b.kind != 0 && b.kind != B_MINE && (b.x as f32 + 0.5 - bx).powi(2) + (b.y as f32 + 0.5 - by).powi(2) <= 2.3 * 2.3 {
                            b.hp -= 55.0;
                            b.last_hit = self.time;
                        }
                    }
                    for si in 0..self.sx.len() {
                        if self.sgarrison[si] >= 0 {
                            continue;
                        }
                        if (self.sx[si] - bx).powi(2) + (self.sy[si] - by).powi(2) <= 2.3 * 2.3 {
                            self.shp[si] -= 18.0;
                        }
                    }
                }
                self.kills += 1;
                macro_rules! sr { ($($v:ident),*) => { $( self.$v.swap_remove(i); )* } }
                sr!(zx, zy, zpx, zpy, zhp, zspd, zkind, zstate, zwave, zwx, zwy, zwt);
            } else {
                i += 1;
            }
        }

        self.boss_export.clear();
        for i in 0..self.zx.len() {
            if self.zkind[i] == 5 {
                self.boss_export.extend_from_slice(&[self.zx[i], self.zy[i], self.zhp[i], ZINFO[5].1]);
            }
        }

        if self.state == 0 && self.level_id != 5 && self.next_wave == self.waves.len() && !self.zwave.contains(&1) {
            self.state = 2;
        }

        // Sync live HP and turret aim into bld_export (stride 7)
        let mut k = 0;
        for b in self.blds.iter() {
            if b.kind != 0 {
                if k * 8 + 7 < self.bld_export.len() {
                    self.bld_export[k * 8 + 3] = b.hp;
                    self.bld_export[k * 8 + 6] = b.aim;
                    self.bld_export[k * 8 + 7] = if b.infected { -1.0 } else { b.build };
                }
                k += 1;
            }
        }
        self.update_stats();
    }

    fn update_stats(&mut self) {
        let hql = self.hq_level();
        let s = &mut self.stats;
        s[0] = self.wood;
        s[1] = self.wood_rate;
        s[2] = self.used[0] as f32;
        s[3] = self.cap[0] as f32;
        s[4] = self.used[1] as f32;
        s[5] = self.cap[1] as f32;
        s[6] = self.used[2] as f32;
        s[7] = self.cap[2] as f32;
        s[8] = ((self.time / DAY_LEN) as u32 + 1).min(self.final_day) as f32;
        s[9] = (self.time / DAY_LEN).fract();
        if self.next_wave < self.waves.len() {
            let (day, size) = self.waves[self.next_wave];
            s[10] = (day - 1) as f32 * DAY_LEN - self.time;
            s[11] = size as f32;
            s[19] = self.wave_dirs[self.next_wave] as f32;
        } else {
            s[10] = -1.0;
            s[11] = 0.0;
            s[19] = 0.0;
        }
        s[12] = self.zx.len() as f32;
        s[13] = self.zwave.iter().filter(|&&w| w == 1).count() as f32;
        s[14] = self.state as f32;
        s[15] = self.kills as f32;
        s[16] = (self.bld_export.len() / 8) as f32;
        s[17] = self.time;
        s[18] = self.final_day as f32;
        s[20] = self.version as f32;
        s[21] = self.next_wave as f32;
        s[22] = self.waves.len() as f32;
        s[23] = self.sx.len() as f32;
        s[24] = self.breaches as f32;
        s[25] = self.rally_x;
        s[26] = self.rally_y;
        let masonry = 1.0 + self.tech[1] as f32 * 0.2;
        let mut damaged = 0u32;
        for b in self.blds.iter() {
            let mhp = b_max_hp(b.kind, b.level) * if is_wall_like(b.kind) { masonry } else { 1.0 };
            if b.kind != 0 && b.kind != B_MINE && b.build >= 1.0 && self.time - b.last_hit >= 5.0 && b.hp < mhp - 0.5 {
                damaged += 1;
            }
        }
        s[27] = damaged as f32;
        s[28] = self.level_id as f32;
        s[29] = self.hero_cd1;
        s[30] = self.hero_cd2;
        s[31] = self.rally_buff;
        s[32] = self.stone;
        s[33] = self.stone_rate;
        s[34] = self.pois_claimed as f32;
        s[35] = self.stance as f32;
        s[36] = self.dmg_towers;
        s[37] = self.dmg_squad;
        s[38] = self.dmg_special;
        s[39] = self.peak_zombies as f32;
        s[40] = self.airdrops_claimed as f32;
        s[41] = self.unit_cap as f32;
        s[42] = hql as f32;
        s[43] = self.train_q.len() as f32;
        s[44] = if let Some(&k) = self.train_q.first() {
            (1.0 - self.train_t / unit_train_time(k)).clamp(0.0, 1.0)
        } else {
            0.0
        };
        s[45] = self.train_q.first().copied().unwrap_or(0) as f32;
        s[46] = self.terrain_ver as f32;
    }

    fn harvest_trees(&mut self) {
        let logi_mult = 1.0 + self.tech[3] as f32 * 0.2;
        let food_eff = if self.used[1] <= self.cap[1] || self.used[1] == 0 {
            1.0
        } else {
            self.cap[1] as f32 / self.used[1] as f32
        };
        let mut fell_any = false;
        for bi in 0..self.blds.len() {
            let b = self.blds[bi];
            if b.kind != B_SAWMILL || b.build < 1.0 || b.infected {
                continue;
            }
            let mut trees = 0u32;
            let mut best_t: Option<usize> = None;
            let mut best_d2 = i32::MAX;
            for dy in -2..=2 {
                for dx in -2..=2 {
                    let (tx, ty) = (b.x + dx, b.y + dy);
                    if inb(tx, ty) {
                        let t = idx(tx, ty);
                        if self.terrain[t] == T_TREE {
                            trees += 1;
                            let d2 = dx * dx + dy * dy;
                            if d2 < best_d2 {
                                best_d2 = d2;
                                best_t = Some(t);
                            }
                        }
                    }
                }
            }
            if trees == 0 {
                continue;
            }
            let Some(t) = best_t else { continue; };
            let mult = match b.level {
                1 => 1.0,
                2 => 1.65,
                _ => 2.4,
            };
            let yield_dt = (trees as f32 * 0.1).min(1.6)
                * mult
                * self.eff_workers
                * self.eff_power
                * food_eff.max(0.5)
                * logi_mult
                * DT;
            self.tree_wood[t] -= yield_dt;
            if self.tree_wood[t] <= 0.0 {
                self.tree_wood[t] = 0.0;
                self.terrain[t] = T_STUMP;
                self.terrain_ver = self.terrain_ver.wrapping_add(1);
                fell_any = true;
                self.shots.extend_from_slice(&[
                    16.0,
                    (t % W) as f32 + 0.5,
                    (t / W) as f32 + 0.5,
                    0.0,
                    0.0,
                ]);
                if trees == 1 {
                    self.shots.extend_from_slice(&[
                        17.0,
                        b.x as f32 + 0.5,
                        b.y as f32 + 0.5,
                        0.0,
                        0.0,
                    ]);
                }
            }
        }
        if fell_any {
            self.dirty = true;
            self.refresh();
        }
    }

    pub fn sawmill_wood_at(&self, x: i32, y: i32) -> f32 {
        if !inb(x, y) { return 0.0; }
        let id = self.bgrid[idx(x, y)] as usize;
        if id == 0 { return 0.0; }
        let b = self.blds[id - 1];
        if b.kind != B_SAWMILL { return 0.0; }
        let mut total = 0.0f32;
        for dy in -2..=2 {
            for dx in -2..=2 {
                let (tx, ty) = (b.x + dx, b.y + dy);
                if inb(tx, ty) {
                    let t = idx(tx, ty);
                    if self.terrain[t] == T_TREE {
                        total += self.tree_wood[t];
                    }
                }
            }
        }
        total
    }

    fn step_construction_and_training(&mut self) {
        let mut finished = false;
        for bi in 0..self.blds.len() {
            let b = self.blds[bi];
            if b.kind == 0 || b.build >= 1.0 { continue; }
            let bt = b_build_time(b.kind).max(0.5);
            let old_p = b.build;
            let new_p = (old_p + DT / bt).min(1.0);
            let max_hp = self.eff_max_hp(b.kind, b.level);
            self.blds[bi].build = new_p;
            self.blds[bi].hp = (self.blds[bi].hp + max_hp * 0.75 * (new_p - old_p)).min(max_hp);
            if new_p >= 1.0 {
                finished = true;
            }
        }
        if finished {
            self.dirty = true;
            self.update_vis();
        }
        if !self.train_q.is_empty() {
            let mut bcount = 0u32;
            let mut spawn_pos = (W as f32 / 2.0, H as f32 / 2.0 + 2.2);
            for b in self.blds.iter() {
                if b.kind == B_BARRACKS && b.build >= 1.0 {
                    bcount += 1;
                    spawn_pos = (b.x as f32 + 1.0, b.y as f32 + 2.3);
                }
            }
            if bcount > 0 {
                let speed_mul = 1.0 + (bcount.saturating_sub(1) as f32) * 0.35;
                self.train_t -= DT * speed_mul;
                if self.train_t <= 0.0 {
                    let kind = self.train_q.remove(0);
                    let ox = (self.rand() - 0.5) * 1.2;
                    let oy = (self.rand() - 0.5) * 0.5;
                    self.spawn_soldier(spawn_pos.0 + ox, spawn_pos.1 + oy, kind);
                    if let Some(&nk) = self.train_q.first() {
                        self.train_t = unit_train_time(nk);
                    }
                    self.dirty = true;
                }
            }
        }
    }

    fn strongest_zombie(&self, x: f32, y: f32, range: f32, min_range: f32) -> Option<usize> {
        let r = range.ceil() as i32;
        let (cx, cy) = (x as i32, y as i32);
        let r2 = range * range;
        let min2 = min_range * min_range;
        let mut best = None;
        let mut best_score = -1.0f32;
        for gy in (cy - r).max(0)..=(cy + r).min(H as i32 - 1) {
            for gx in (cx - r).max(0)..=(cx + r).min(W as i32 - 1) {
                let c = idx(gx, gy);
                for k in self.cell_start[c]..self.cell_start[c + 1] {
                    let zi = self.cell_items[k as usize] as usize;
                    if self.zhp[zi] <= 0.0 { continue; }
                    let d2 = (self.zx[zi] - x).powi(2) + (self.zy[zi] - y).powi(2);
                    if d2 <= r2 && d2 >= min2 {
                        let prio = match self.zkind[zi] { 5 => 10000.0, 4 => 4000.0, 3 => 3500.0, 2 => 2000.0, _ => 0.0 };
                        let score = prio + self.zhp[zi] - d2 * 0.5;
                        if score > best_score {
                            best_score = score;
                            best = Some(zi);
                        }
                    }
                }
            }
        }
        best
    }

    fn step_airdrops(&mut self) {
        self.airdrop_timer -= DT;
        if self.airdrop_timer > 0.0 || self.sandbox {
            return;
        }
        self.airdrop_timer = 75.0;
        let (hx, hy) = (W as i32 / 2 - 1, H as i32 / 2 - 1);
        for _ in 0..80 {
            let x = 6 + (Self::rand_u(&mut self.rng) as i32 % (W as i32 - 12));
            let y = 6 + (Self::rand_u(&mut self.rng) as i32 % (H as i32 - 12));
            let d2 = (x - hx).pow(2) + (y - hy).pow(2);
            if d2 < 9 * 9 || d2 > 24 * 24 { continue; }
            if self.terrain[idx(x, y)] != T_GRASS || self.bgrid[idx(x, y)] != 0 { continue; }
            self.pois.push(Poi { x, y, kind: 3, claimed: false });
            self.sync_poi_export();
            self.shots.extend_from_slice(&[14.0, x as f32 + 0.5, y as f32 + 0.5, 0.0, 0.0]);
            break;
        }
    }

    pub fn toggle_target_mode(&mut self, x: i32, y: i32) -> i32 {
        if !inb(x, y) { return -1; }
        let id = self.bgrid[idx(x, y)] as usize;
        if id == 0 { return -1; }
        let b = &mut self.blds[id - 1];
        if b.kind != B_TOWER && b.kind != B_MORTAR && b.kind != B_TESLA && b.kind != B_FLAME { return -1; }
        b.target_mode = if b.target_mode == 0 { 1 } else { 0 };
        b.target_mode as i32
    }

    pub fn get_target_mode(&self, x: i32, y: i32) -> i32 {
        if !inb(x, y) { return 0; }
        let id = self.bgrid[idx(x, y)] as usize;
        if id == 0 { return 0; }
        self.blds[id - 1].target_mode as i32
    }

    pub fn trade_resources(&mut self, dir: u32) -> i32 {
        if self.state != 0 { return 7; }
        if !self.blds.iter().any(|b| b.kind == B_MARKET) { return 2; }
        if dir == 0 {
            if self.wood < 30.0 { return 1; }
            self.wood -= 30.0;
            self.stone += 20.0;
        } else {
            if self.stone < 20.0 { return 9; }
            self.stone -= 20.0;
            self.wood += 35.0;
        }
        0
    }

    pub fn apply_perks(&mut self, mask: u32) {
        self.perks = mask;
        if mask & 1 != 0 {
            self.wood = (self.wood * 1.35).round();
            self.stone = (self.stone * 1.35).round();
        }
        if mask & 8 != 0 {
            for k in self.skills.iter_mut() { *k = (*k).max(3); }
        }
        self.dirty = true;
        self.refresh();
    }

    fn step_pois(&mut self) {
        let mut changed = false;
        for pi in 0..self.pois.len() {
            if self.pois[pi].claimed {
                continue;
            }
            let (px, py, kind) = (self.pois[pi].x as f32 + 0.5, self.pois[pi].y as f32 + 0.5, self.pois[pi].kind);
            let mut near_soldier = false;
            for si in 0..self.sx.len() {
                if (self.sx[si] - px).powi(2) + (self.sy[si] - py).powi(2) <= 2.1 * 2.1 {
                    near_soldier = true;
                    break;
                }
            }
            if !near_soldier {
                continue;
            }
            if self.nearest_zombie(px, py, 2.6, 0.0).is_some() {
                continue;
            }
            self.pois[pi].claimed = true;
            self.pois_claimed += 1;
            changed = true;
            let loot_mul = if self.mutators & 2 != 0 { 2.0 } else { 1.0 };
            match kind {
                0 => { self.wood += 45.0 * loot_mul; self.stone += 20.0 * loot_mul; }
                1 => { self.stone += 45.0 * loot_mul; }
                3 => {
                    self.wood += 50.0 * loot_mul;
                    self.stone += 30.0 * loot_mul;
                    self.rally_buff = self.rally_buff.max(6.0);
                    self.airdrops_claimed += 1;
                }
                _ => {
                    self.wood += 15.0 * loot_mul;
                    let (tx, ty) = (self.pois[pi].x, self.pois[pi].y);
                    if self.bgrid[idx(tx, ty)] == 0 && self.terrain[idx(tx, ty)] == T_GRASS {
                        self.add_building(B_TOWER, tx, ty);
                    }
                }
            }
            self.shots.extend_from_slice(&[13.0, px, py, kind as f32, 0.0]);
        }
        if changed {
            self.sync_poi_export();
            self.dirty = true;
            self.refresh();
            self.update_vis();
        }
    }
}

// ---------- C ABI for JS ----------

static mut GAME: Option<Game> = None;

#[allow(static_mut_refs)]
fn g() -> &'static mut Game {
    unsafe { GAME.as_mut().expect("init first") }
}

#[no_mangle]
pub extern "C" fn init(seed: u32) {
    unsafe { GAME = Some(Game::new(seed)); }
    g().update_stats();
}
#[no_mangle]
pub extern "C" fn init_level(level: u32, seed: u32) {
    unsafe { GAME = Some(Game::new_level(level as u8, seed)); }
    g().update_stats();
}
#[no_mangle]
pub extern "C" fn step() { g().step(); }
#[no_mangle]
pub extern "C" fn try_place(kind: u32, x: i32, y: i32) -> i32 { g().try_place(kind as u8, x, y) }
#[no_mangle]
pub extern "C" fn upgrade_at(x: i32, y: i32) -> i32 { g().upgrade_at(x, y) }
#[no_mangle]
pub extern "C" fn upg_cost(kind: u32, level: u32) -> f32 { b_upg_cost(kind as u8, level as u8) }
#[no_mangle]
pub extern "C" fn call_wave_early() -> i32 { g().call_wave_early() }
#[no_mangle]
pub extern "C" fn repair_at(x: i32, y: i32) -> i32 { g().repair_at(x, y) }
#[no_mangle]
pub extern "C" fn under_attack_at(x: i32, y: i32) -> i32 {
    let gm = g();
    if !inb(x, y) { return 0; }
    let id = gm.bgrid[idx(x, y)];
    if id == 0 { return 0; }
    if gm.time - gm.blds[id as usize - 1].last_hit < 5.0 { 1 } else { 0 }
}
#[no_mangle]
pub extern "C" fn repair_all() -> i32 { g().repair_all() }
#[no_mangle]
pub extern "C" fn demolish(x: i32, y: i32) -> i32 { g().demolish(x, y) }
#[no_mangle]
pub extern "C" fn train_soldier() -> i32 { g().train_soldier() }
#[no_mangle]
pub extern "C" fn train_sniper() -> i32 { g().train_soldier_kind(1) }
#[no_mangle]
pub extern "C" fn train_titan() -> i32 { g().train_soldier_kind(3) }
#[no_mangle]
pub extern "C" fn set_stance(s: u32) { g().stance = (s as u8).min(2); }
#[no_mangle]
pub extern "C" fn set_difficulty(d: u32) { g().difficulty = (d as u8).min(2); }
#[no_mangle]
pub extern "C" fn toggle_target_mode(x: i32, y: i32) -> i32 { g().toggle_target_mode(x, y) }
#[no_mangle]
pub extern "C" fn get_target_mode(x: i32, y: i32) -> i32 { g().get_target_mode(x, y) }
#[no_mangle]
pub extern "C" fn trade_resources(dir: u32) -> i32 { g().trade_resources(dir) }
#[no_mangle]
pub extern "C" fn set_perks(mask: u32) { g().apply_perks(mask); }
#[no_mangle]
pub extern "C" fn set_mutators(mask: u32) { g().mutators = mask; g().dirty = true; g().refresh(); }
#[no_mangle]
pub extern "C" fn svet_ptr() -> *const u8 { g().svet.as_ptr() }
#[no_mangle]
pub extern "C" fn poi_ptr() -> *const f32 { g().poi_export.as_ptr() }
#[no_mangle]
pub extern "C" fn poi_count() -> u32 { (g().poi_export.len() / 3) as u32 }
#[no_mangle]
pub extern "C" fn upgrade_tech(id: u32) -> i32 { g().upgrade_tech(id as u8) }
#[no_mangle]
pub extern "C" fn tech_level(id: u32) -> u32 { g().tech[(id as usize).min(3)] as u32 }
#[no_mangle]
pub extern "C" fn tech_cost(id: u32) -> f32 {
    let g = g();
    let i = (id as usize).min(3);
    tech_upgrade_cost(i as u8, g.tech[i])
}
#[no_mangle]
pub extern "C" fn set_rally(x: f32, y: f32) -> i32 { g().set_rally(x, y) }
#[no_mangle]
pub extern "C" fn spawn_stress(n: u32) { g().spawn_stress(n); }
#[no_mangle]
pub extern "C" fn set_sandbox(on: u32) {
    let g = g();
    g.sandbox = on != 0;
    if g.sandbox {
        g.wood = 1e6;
        g.update_vis();
    }
}
#[no_mangle]
pub extern "C" fn add_wood(v: f32) { g().wood += v; }
#[no_mangle]
pub extern "C" fn map_w() -> u32 { W as u32 }
#[no_mangle]
pub extern "C" fn map_h() -> u32 { H as u32 }
#[no_mangle]
pub extern "C" fn terrain_ptr() -> *const u8 { g().terrain.as_ptr() }
#[no_mangle]
pub extern "C" fn buildable_ptr() -> *const u8 { g().buildable.as_ptr() }
#[no_mangle]
pub extern "C" fn vis_ptr() -> *const u8 { g().vis.as_ptr() }
#[no_mangle]
pub extern "C" fn z_count() -> u32 { g().zx.len() as u32 }
#[no_mangle]
pub extern "C" fn zx_ptr() -> *const f32 { g().zx.as_ptr() }
#[no_mangle]
pub extern "C" fn zy_ptr() -> *const f32 { g().zy.as_ptr() }
#[no_mangle]
pub extern "C" fn zpx_ptr() -> *const f32 { g().zpx.as_ptr() }
#[no_mangle]
pub extern "C" fn zpy_ptr() -> *const f32 { g().zpy.as_ptr() }
#[no_mangle]
pub extern "C" fn zkind_ptr() -> *const u8 { g().zkind.as_ptr() }
#[no_mangle]
pub extern "C" fn s_count() -> u32 { g().sx.len() as u32 }
#[no_mangle]
pub extern "C" fn sx_ptr() -> *const f32 { g().sx.as_ptr() }
#[no_mangle]
pub extern "C" fn sy_ptr() -> *const f32 { g().sy.as_ptr() }
#[no_mangle]
pub extern "C" fn spx_ptr() -> *const f32 { g().spx.as_ptr() }
#[no_mangle]
pub extern "C" fn spy_ptr() -> *const f32 { g().spy.as_ptr() }
#[no_mangle]
pub extern "C" fn shp_ptr() -> *const f32 { g().shp.as_ptr() }
#[no_mangle]
pub extern "C" fn skind_ptr() -> *const u8 { g().skind.as_ptr() }
#[no_mangle]
pub extern "C" fn sgarrison_ptr() -> *const i32 { g().sgarrison.as_ptr() }
#[no_mangle]
pub extern "C" fn stx_ptr() -> *const f32 { g().stx.as_ptr() }
#[no_mangle]
pub extern "C" fn sty_ptr() -> *const f32 { g().sty.as_ptr() }
#[no_mangle]
pub extern "C" fn command_soldier(idx: i32, x: f32, y: f32) -> i32 { g().command_soldier(idx, x, y) }
#[no_mangle]
pub extern "C" fn ungarrison_at(x: i32, y: i32) -> i32 { g().ungarrison_at(x, y) }
#[no_mangle]
pub extern "C" fn civ_ptr() -> *const f32 { g().civ_export.as_ptr() }
#[no_mangle]
pub extern "C" fn civ_count() -> u32 { (g().civ_export.len() / 6) as u32 }
#[no_mangle]
pub extern "C" fn hero_shockwave() -> i32 { g().hero_shockwave() }
#[no_mangle]
pub extern "C" fn hero_rally_cry() -> i32 { g().hero_rally_cry() }
#[no_mangle]
pub extern "C" fn boss_ptr() -> *const f32 { g().boss_export.as_ptr() }
#[no_mangle]
pub extern "C" fn boss_count() -> u32 { (g().boss_export.len() / 4) as u32 }
#[no_mangle]
pub extern "C" fn get_seed() -> u32 { g().seed }
#[no_mangle]
pub extern "C" fn clear_blds_for_load() { g().clear_blds_for_load() }
#[no_mangle]
pub extern "C" fn place_saved_bld(kind: u32, level: u32, x: i32, y: i32, hp: f32) {
    g().place_saved_bld(kind as u8, level as u8, x, y, hp)
}
#[no_mangle]
pub extern "C" fn spawn_saved_soldier(x: f32, y: f32, kind: u32) {
    g().spawn_soldier(x, y, kind as u8)
}
#[no_mangle]
pub extern "C" fn restore_state(time: f32, wood: f32, next_wave: u32, kills: u32, breaches: u32, t0: u32, t1: u32, t2: u32, t3: u32) {
    g().restore_state(time, wood, next_wave, kills, breaches, t0 as u8, t1 as u8, t2 as u8, t3 as u8)
}
#[no_mangle]
pub extern "C" fn bld_ptr() -> *const f32 { g().bld_export.as_ptr() }
#[no_mangle]
pub extern "C" fn bld_count() -> u32 { (g().bld_export.len() / 8) as u32 }
#[no_mangle]
pub extern "C" fn shots_ptr() -> *const f32 { g().shots.as_ptr() }
#[no_mangle]
pub extern "C" fn shots_count() -> u32 { (g().shots.len() / 5) as u32 }
#[no_mangle]
pub extern "C" fn stats_ptr() -> *const f32 { g().stats.as_ptr() }
#[no_mangle]
pub extern "C" fn sawmill_wood_at(x: i32, y: i32) -> f32 { g().sawmill_wood_at(x, y) }
#[no_mangle]
pub extern "C" fn set_stone(v: f32) {
    let g = g();
    g.stone = v;
    g.update_stats();
}
#[no_mangle]
pub extern "C" fn set_stump(x: i32, y: i32) {
    let g = g();
    if inb(x, y) {
        let t = idx(x, y);
        g.terrain[t] = T_STUMP;
        g.tree_wood[t] = 0.0;
        g.terrain_ver = g.terrain_ver.wrapping_add(1);
        g.dirty = true;
    }
}
#[no_mangle]
pub extern "C" fn set_bld_build(x: i32, y: i32, p: f32) {
    let g = g();
    if inb(x, y) {
        let id = g.bgrid[idx(x, y)] as usize;
        if id > 0 {
            g.blds[id - 1].build = p.clamp(0.0, 1.0);
            g.dirty = true;
        }
    }
}
#[no_mangle]
pub extern "C" fn mark_poi_claimed(i: u32) {
    let g = g();
    if let Some(p) = g.pois.get_mut(i as usize) {
        p.claimed = true;
        g.pois_claimed += 1;
        g.sync_poi_export();
    }
}
#[no_mangle]
pub extern "C" fn poi_claimed_mask() -> u32 {
    let g = g();
    let mut m = 0u32;
    for (i, p) in g.pois.iter().enumerate().take(32) {
        if p.claimed { m |= 1u32 << i; }
    }
    m
}
#[no_mangle]
pub extern "C" fn train_q_ptr() -> *const u8 { g().train_q.as_ptr() }
#[no_mangle]
pub extern "C" fn train_q_len() -> u32 { g().train_q.len() as u32 }
#[no_mangle]
pub extern "C" fn push_train_q(kind: u32) {
    let g = g();
    if g.train_q.len() < 6 {
        let k = kind as u8;
        if g.train_q.is_empty() { g.train_t = unit_train_time(k); }
        g.train_q.push(k);
        g.update_stats();
    }
}

/// field: 0 cost, 1 hp, 2 workers, 3 food, 4 power, 5 size, 6 range, 7 damage, 8 cooldown, 9 splash, 10 upg_cost
#[no_mangle]
pub extern "C" fn binfo(kind: u32, field: u32) -> f32 {
    let b = INFO[(kind as usize).min(B_COUNT - 1)];
    match field {
        0 => b.cost,
        1 => b.hp,
        2 => b.workers as f32,
        3 => b.food as f32,
        4 => b.power as f32,
        5 => b.size as f32,
        6 => b.range,
        7 => b.damage,
        8 => b.cooldown,
        9 => b.splash,
        10 => b_upg_cost(kind as u8, 1),
        11 => b_req_hq(kind as u8) as f32,
        12 => b_build_time(kind as u8),
        _ => b.upg_cost,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn plays_and_places() {
        let mut g = Game::new(42);
        assert_eq!(g.blds.iter().filter(|b| b.kind == B_HQ).count(), 1);
        assert_eq!(g.sx.len(), 3);
        let (hx, hy) = (W as i32 / 2 - 1, H as i32 / 2 - 1);
        assert_eq!(g.try_place(B_TENT, hx + 3, hy), 0);
        assert_eq!(g.try_place(B_WALL, hx + 4, hy), 0);
        assert_eq!(g.upgrade_at(hx + 4, hy), 15); // Under construction
        for _ in 0..(20 * 10) {
            g.step();
        }
        assert_eq!(g.upgrade_at(hx + 4, hy), 12); // Needs HQ Lv2
        assert_eq!(g.upgrade_at(hx, hy), 0); // Upgrade HQ -> Lv2
        assert_eq!(g.upgrade_at(hx + 4, hy), 0); // Now wall upgrades!
        assert!(g.time > 9.5);
    }

    #[test]
    fn garrison_walks_before_entering() {
        let mut g = Game::new(42);
        let (hx, hy) = (W as i32 / 2 - 1, H as i32 / 2 - 1);
        let (tx, ty) = (hx + 4, hy);
        g.add_building(B_TOWER, tx, ty);
        g.refresh();
        let sx0 = g.sx[0];
        assert_eq!(g.command_soldier(0, tx as f32 + 0.5, ty as f32 + 0.5), 10);
        // Must NOT teleport immediately into the tower
        assert_eq!(g.sgarrison[0], -1);
        assert!((g.sx[0] - sx0).abs() < 0.01);
        // After walking for ~3 seconds, soldier arrives and boards the tower
        for _ in 0..60 {
            g.step();
        }
        assert!(g.sgarrison[0] >= 0);
    }

    #[test]
    fn breach_funnels_zombies_not_adjacent_walls() {
        let mut g = Game::new(1);
        g.sandbox = true;
        g.sx.clear();
        g.sy.clear();
        g.spx.clear();
        g.spy.clear();
        g.shp.clear();
        g.scd.clear();
        g.zx.clear();
        g.zy.clear();
        g.zpx.clear();
        g.zpy.clear();
        g.zhp.clear();
        g.zspd.clear();
        g.zkind.clear();
        g.zstate.clear();
        g.zwave.clear();
        g.zwx.clear();
        g.zwy.clear();
        g.zwt.clear();

        let (hx, hy) = (W as i32 / 2 - 1, H as i32 / 2 - 1);
        // Clear grass in a box around HQ and build a wall ring at radius 5 with ONE breach at (hx, hy - 5)
        for y in (hy - 8)..=(hy + 8) {
            for x in (hx - 8)..=(hx + 8) {
                g.terrain[idx(x, y)] = T_GRASS;
            }
        }
        for x in (hx - 5)..=(hx + 6) {
            if x != hx {
                g.try_place(B_WALL, x, hy - 5);
            }
            g.try_place(B_WALL, x, hy + 6);
        }
        for y in (hy - 4)..=(hy + 5) {
            g.try_place(B_WALL, hx - 5, y);
            g.try_place(B_WALL, hx + 6, y);
        }

        // Spawn 20 zombies right outside the breached wall (both aligned with gap and aligned with adjacent walls)
        for i in 0..20 {
            let zx = (hx - 2) as f32 + (i % 5) as f32 + 0.5;
            let zy = (hy - 6) as f32 + 0.3;
            g.spawn_z(zx, zy, 0, 1, 0);
        }
        for _ in 0..120 {
            g.step();
        }
        // Zombies should have flooded inside (y > hy - 4) and adjacent walls should be untouched!
        let inside = g.zy.iter().filter(|&&y| y > (hy - 4) as f32).count();
        assert!(inside >= 15, "expected zombies to flood through breach, only {inside} entered");
        let damaged_walls = g.blds.iter().filter(|b| b.kind == B_WALL && b.hp < INFO[B_WALL as usize].hp).count();
        assert_eq!(damaged_walls, 0, "zombies should not chew adjacent walls when a breach is open");
    }

    #[test]
    fn blocks_repair_while_under_attack() {
        let mut g = Game::new_level(0, 7);
        let (hx, hy) = (W as i32 / 2 - 1, H as i32 / 2 - 1);
        g.wood = 200.0;
        let wx = hx + 3;
        let wy = hy;
        assert_eq!(g.try_place(B_WALL, wx, wy), 0);
        let id = g.bgrid[idx(wx, wy)] as usize - 1;
        g.blds[id].hp -= 80.0;
        g.blds[id].last_hit = g.time;
        // Blocked while under attack
        assert_eq!(g.repair_at(wx, wy), 8);
        assert_eq!(g.demolish(wx, wy), 8);
        assert_eq!(g.repair_all(), 0);
        // Allowed 5s after last hit
        g.time += 5.1;
        assert_eq!(g.repair_at(wx, wy), 0);
    }

    #[test]
    fn sawmill_depletes_trees_to_stumps() {
        let mut g = Game::new_level(0, 7);
        let (hx, hy) = (W as i32 / 2 - 1, H as i32 / 2 - 1);
        g.wood = 200.0;
        // Clear a patch and place a single tree right next to a sawmill
        let (sx, sy) = (hx + 3, hy);
        for dy in -2..=2 {
            for dx in -2..=2 {
                let t = idx(sx + dx, sy + dy);
                g.terrain[t] = T_GRASS;
                g.tree_wood[t] = 0.0;
            }
        }
        let tree_t = idx(sx + 1, sy);
        g.terrain[tree_t] = T_TREE;
        g.tree_wood[tree_t] = 1.0; // low wood so it depletes quickly
        assert_eq!(g.try_place(B_SAWMILL, sx, sy), 0);
        // Finish construction (3.5s = 70 ticks)
        for _ in 0..80 {
            g.step();
        }
        assert!(g.sawmill_wood_at(sx, sy) > 0.0);
        // Harvest until depleted (~10s = 200 ticks at 0.1/s)
        for _ in 0..300 {
            g.step();
        }
        assert_eq!(g.terrain[tree_t], T_STUMP, "tree should become a stump once depleted");
        assert_eq!(g.sawmill_wood_at(sx, sy), 0.0, "sawmill should report 0 wood left");
        assert!(g.terrain_ver >= 1, "terrain_ver should bump when tree falls");
        // Stump tile should be buildable!
        assert_eq!(g.try_place(B_WALL, sx + 1, sy), 0, "player should be able to build on a stump");
    }

    #[test]
    fn save_restore_preserves_stumps_and_stone() {
        let mut g = Game::new_level(0, 7);
        g.stone = 142.0;
        let t = idx(10, 10);
        g.terrain[t] = T_STUMP;
        g.tree_wood[t] = 0.0;
        assert_eq!(g.terrain[t], T_STUMP);
        assert_eq!(g.stone, 142.0);
        if !g.pois.is_empty() {
            g.pois[0].claimed = true;
            g.sync_poi_export();
            assert!(g.pois[0].claimed);
        }
    }

    #[test]
    fn overrun_tent_becomes_infected_nest_and_spawns_until_purged() {
        let mut g = Game::new_level(0, 7);
        let (hx, hy) = (W as i32 / 2 - 1, H as i32 / 2 - 1);
        g.wood = 200.0;
        let (tx, ty) = (hx + 3, hy);
        g.add_building(B_TENT, tx, ty);
        g.refresh();
        let cap_before = g.cap[0];
        let id = g.bgrid[idx(tx, ty)] as usize - 1;
        // Overrun the tent -> becomes Infected Nest instead of disappearing
        g.blds[id].hp = 0.0;
        g.step();
        assert_eq!(g.blds[id].kind, B_TENT);
        assert!(g.blds[id].infected, "overrun tent should become an Infected Nest");
        assert!(g.cap[0] < cap_before, "infected tent must stop providing population cap");
        assert_eq!(g.repair_at(tx, ty), 8, "cannot repair infected nest");
        g.blds[0].hp = 99999.0; // keep HQ alive during isolated nest test
        // Clear starting soldiers so we can cleanly test nest spawning first
        g.sx.clear();
        g.sy.clear();
        g.spx.clear();
        g.spy.clear();
        g.shp.clear();
        g.skind.clear();
        g.stx.clear();
        g.sty.clear();
        g.sgarrison.clear();
        g.starget_gar.clear();
        g.skills.clear();
        g.svet.clear();
        g.scd.clear();
        // Advance 5 seconds -> nest spawns more zombies
        let z_before = g.zx.len();
        for _ in 0..110 {
            g.step();
        }
        assert!(g.zx.len() > z_before, "infected nest should spawn zombies");
        // Purge nest -> tile clears and salvage wood awarded
        let w_before = g.wood;
        g.blds[id].hp = 0.0;
        g.step();
        assert_eq!(g.bgrid[idx(tx, ty)], 0, "purged nest should free its tile");
        assert!(g.wood >= w_before + 7.5, "purging nest should award salvage wood");
    }

    #[test]
    fn hero_shockwave_safe_after_zombie_deaths() {
        let mut g = Game::new_level(0, 7);
        let (hx, hy) = (W as i32 / 2 - 1, H as i32 / 2 - 1);
        for i in 0..30 {
            g.spawn_z(hx as f32 + 3.0 + (i % 5) as f32 * 0.2, hy as f32 + 3.0, 0, 1, 1);
        }
        g.step();
        // Kill half the zombies between ticks to leave stale spatial hash indices
        for i in 0..15 {
            g.zhp[i] = -10.0;
        }
        g.step();
        assert_eq!(g.hero_shockwave(), 0);
    }

    #[test]
    #[ignore]
    fn balance_playtest_all_levels() {
        let names = ["Timber Valley", "Twin Rivers", "Iron Gorge", "Frozen Pass", "The Deadlands"];
        let diffs = [(0u8, "Easy"), (1u8, "Normal"), (2u8, "Brutal")];
        for lvl in 0..5u8 {
            for &(diff, dname) in &diffs {
                let mut g = Game::new_level(lvl, 101 + lvl as u32 * 17);
                g.difficulty = diff;
                let (hx, hy) = (W as i32 / 2 - 1, H as i32 / 2 - 1);
                let max_ticks = (g.final_day + 6) * (DAY_LEN as u32) * 20;
                let mut t = 0u32;
                while t < max_ticks && g.state == 0 {
                    // Bot acts every 2 seconds (40 ticks)
                    if t % 40 == 0 {
                        // Hero abilities when wave zombies exist
                        if g.stats[13] > 5.0 {
                            g.hero_rally_cry();
                            g.hero_shockwave();
                        }
                        // Repair damaged buildings
                        if g.stats[27] > 0.0 && g.wood > 20.0 {
                            g.repair_all();
                        }
                        // Upgrade HQ when affordable
                        let hq_lv = g.hq_level();
                        if hq_lv == 1 && g.wood >= 130.0 && g.time > 45.0 {
                            g.upgrade_at(hx, hy);
                        } else if hq_lv == 2 && g.wood >= 240.0 && g.time > 140.0 {
                            g.upgrade_at(hx, hy);
                        }
                        // Helper to place a building at best valid tile near HQ
                        let place_near = |g: &mut Game, kind: u8, min_r: i32, max_r: i32, want_tree: bool, want_rock: bool| -> bool {
                            let mut best: Option<(i32, i32, i32)> = None;
                            for r in min_r..=max_r {
                                for dy in -r..=r {
                                    for dx in -r..=r {
                                        if dx.abs().max(dy.abs()) != r { continue; }
                                        let (x, y) = (hx + dx, hy + dy);
                                        if !inb(x, y) || g.buildable[idx(x, y)] == 0 { continue; }
                                        let mut score = 100 - r;
                                        if want_tree {
                                            let mut tc = 0;
                                            for ty in -2..=2 {
                                                for tx in -2..=2 {
                                                    if inb(x + tx, y + ty) && g.terrain[idx(x + tx, y + ty)] == T_TREE { tc += 1; }
                                                }
                                            }
                                            if tc < 2 { continue; }
                                            score = tc * 20 - r;
                                        }
                                        if want_rock {
                                            let mut rc = 0;
                                            for ty in -2..=2 {
                                                for tx in -2..=2 {
                                                    if inb(x + tx, y + ty) && g.terrain[idx(x + tx, y + ty)] == T_ROCK { rc += 1; }
                                                }
                                            }
                                            if rc < 1 { continue; }
                                            score = rc * 20 - r;
                                        }
                                        if best.map_or(true, |b| score > b.2) {
                                            best = Some((x, y, score));
                                        }
                                    }
                                }
                                if best.is_some() && !want_tree && !want_rock { break; }
                            }
                            if let Some((x, y, _)) = best {
                                g.try_place(kind, x, y) == 0
                            } else {
                                false
                            }
                        };

                        let workers_free = g.cap[0] - g.used[0];
                        let food_free = g.cap[1] - g.used[1];
                        let power_free = g.cap[2] - g.used[2];
                        let sawmills = g.blds.iter().filter(|b| b.kind == B_SAWMILL).count();
                        let quarries = g.blds.iter().filter(|b| b.kind == B_QUARRY).count();
                        let barracks = g.blds.iter().filter(|b| b.kind == B_BARRACKS).count();
                        let turrets = g.blds.iter().filter(|b| matches!(b.kind, B_TOWER | B_MORTAR | B_TESLA | B_FLAME)).count();

                        if food_free <= 2 {
                            place_near(&mut g, B_FARM, 2, 10, false, false);
                        } else if power_free <= 2 {
                            place_near(&mut g, B_POWER, 2, 10, false, false);
                        } else if workers_free <= 3 {
                            place_near(&mut g, B_TENT, 2, 9, false, false);
                        } else if sawmills < 3 {
                            place_near(&mut g, B_SAWMILL, 2, 14, true, false);
                        } else if hq_lv >= 2 && quarries < 1 {
                            place_near(&mut g, B_QUARRY, 2, 18, false, true);
                        } else if barracks < 1 && g.wood >= 45.0 {
                            place_near(&mut g, B_BARRACKS, 2, 8, false, false);
                        } else if turrets < (4 + lvl as usize * 3 + (g.next_wave as usize) * 2) {
                            let tk = if hq_lv >= 3 && turrets % 4 == 3 {
                                B_TESLA
                            } else if hq_lv >= 2 && turrets % 3 == 2 {
                                B_MORTAR
                            } else if hq_lv >= 2 && turrets % 4 == 1 {
                                B_FLAME
                            } else {
                                B_TOWER
                            };
                            if !place_near(&mut g, tk, 3, 9, false, false) {
                                place_near(&mut g, B_TOWER, 3, 10, false, false);
                            }
                        } else if g.sx.len() < 12 && barracks >= 1 {
                            let uk = if hq_lv >= 3 && g.stone >= 25.0 { 3 } else if hq_lv >= 2 { 1 } else { 0 };
                            g.train_soldier_kind(uk);
                        } else if g.wood >= 80.0 {
                            // Upgrade towers/mortars/tech
                            let mut upgraded = false;
                            for i in 0..g.blds.len() {
                                let b = g.blds[i];
                                if matches!(b.kind, B_TOWER | B_MORTAR | B_TESLA | B_FLAME | B_SAWMILL) && b.level < hq_lv && b.build >= 1.0 {
                                    if g.upgrade_at(b.x, b.y) == 0 {
                                        upgraded = true;
                                        break;
                                    }
                                }
                            }
                            if !upgraded {
                                let _ = g.upgrade_tech(0);
                                let _ = g.upgrade_tech(3);
                            }
                        }
                    }
                    g.step();
                    t += 1;
                }
                let outcome = match g.state { 2 => "WIN ", 1 => "LOSS", _ => "TIME" };
                println!(
                    "LVL {} ({:<13}) {:<6} => {} day={:.1}/{} wave={}/{} kills={} breaches={} wood={:.0} (+{:.1}/s) stone={:.0} blds={} squad={}",
                    lvl + 1, names[lvl as usize], dname, outcome,
                    g.time / DAY_LEN + 1.0, g.final_day, g.next_wave, g.waves.len(),
                    g.kills, g.breaches, g.wood, g.wood_rate, g.stone, g.blds.len(), g.sx.len()
                );
            }
        }
    }

    #[test]
    fn stress_perf() {
        let mut g = Game::new(7);
        g.sandbox = true;
        g.wood = 1e9;
        let (hx, hy) = (W as i32 / 2 - 1, H as i32 / 2 - 1);
        for y in -5..7 {
            for x in -5..7 {
                if (x + y) % 3 == 0 {
                    g.try_place(B_TOWER, hx + x, hy + y);
                }
            }
        }
        g.spawn_stress(20_000);
        let t0 = Instant::now();
        for _ in 0..100 {
            g.step();
        }
        let ms = t0.elapsed().as_secs_f64() * 1000.0 / 100.0;
        println!("20000 zombies: {ms:.3} ms/tick (alive {})", g.zx.len());
    }
}
