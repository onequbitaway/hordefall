# Hordefall

Hordefall is a colony defense real-time strategy game for web browsers.
The simulation engine runs in Rust compiled to WebAssembly.
The client renders the game with TypeScript, Vite, and PixiJS.

## Features

- **Colony economy:** Collect wood and stone. Manage population, food, and power. Deplete finite forest tiles into buildable stumps.
- **Construction and tech tiers:** Place 1x1 and 2x2 buildings with timed construction. Upgrade the Command Center to unlock tier 2 and tier 3 buildings, upgrades, and units.
- **Defense and combat:** Build walls, gates, watchtowers, mortars, flamethrowers, Tesla coils, and landmines. Set turret target modes to nearest or strongest.
- **Infected nests:** Overrun housing and economy buildings become infected nests. Each nest spawns zombies until your turrets or units destroy it.
- **Squad control:** Train Rangers, Snipers, and Heavy Titans at the Barracks. Control units individually, by unit type, or with box selection. Garrison units inside watchtowers.
- **Hero unit:** Use the Hero Commandant with two active abilities: Shockwave and Rally Cry.
- **Enemies:** Defend against Shamblers, Runners, Brutes, Spitters, Bloaters, and Behemoth Bosses.
- **Game modes:** Play a 5-level campaign, Endless Survival, Daily Challenge, or Custom Skirmish with mutators.
- **Quality of life:** Use tactical pause during construction. Save and resume runs automatically in browser storage.

## Architecture

Hordefall separates simulation logic from rendering:

- `sim/`: Rust crate (`hordefall-sim`) compiled to `wasm32-unknown-unknown`. It runs a 20 Hz fixed-timestep simulation with flow-field pathfinding, spatial hashing, and structure-of-arrays entity storage.
- `web/`: TypeScript client using PixiJS v8 and procedural Web Audio sound effects and music. It reads typed array views directly from WebAssembly memory.

## Prerequisites

Install the following tools before you build the project:

- Rust toolchain (`rustup`, `cargo`) with the `wasm32-unknown-unknown` target
- Node.js 20 or later and `npm`

Add the WebAssembly target if it is not installed:

```bash
rustup target add wasm32-unknown-unknown
```

## Build and Run

1. Open the `web` directory and install dependencies:

```bash
cd web
npm install
```

2. Start the development server:

```bash
npm run dev
```

3. Build the production bundle:

```bash
npm run build
```

4. Preview the production bundle locally:

```bash
npm run preview
```

## Testing

Run the Rust simulation unit tests from the `sim` directory:

```bash
cd sim
cargo test
```

Run the optional release-mode campaign balance matrix:

```bash
cd sim
cargo test --release -- --ignored --nocapture
```

## Project Structure

```text
hordefall/
├── sim/
│   ├── Cargo.toml
│   └── src/
│       └── lib.rs          # Core game simulation and WebAssembly exports
├── web/
│   ├── index.html
│   ├── package.json
│   ├── public/
│   │   ├── icon.svg
│   │   └── manifest.webmanifest
│   └── src/
│       ├── art.ts          # Procedural 2.5D sprites and textures
│       ├── audio.ts        # Procedural Web Audio SFX and music
│       ├── main.ts         # PixiJS renderer, HUD, and input controls
│       ├── sim.ts          # WebAssembly loader and typed memory bindings
│       └── style.css       # Interface styles and touch layout
├── LICENSE
└── README.md
```

## License

This project uses the MIT License. See `LICENSE` for details.
