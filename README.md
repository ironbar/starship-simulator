# Starship Simulator

A continuous browser sandbox for Starship Block 1 and Super Heavy. Fly from Starbase to Earth orbit, catch the booster, launch tankers, and use the propellant you transfer to explore further. The same simulation runs in the background while you switch spacecraft, cameras, or maps.

https://ironbar.github.io/starship-simulator/

## Start a mission

1. Select **Start countdown** with **Autopilot** enabled by default to watch a nominal mission. **Broadcast** is the default camera. It follows actual Super Heavy ignition events during recovery. **Aft** shows the active nozzle cluster, and **Sun** and **Moon** point at the simulated sky objects when they are above the limb. The maximum time setting automatically slows near critical events.
2. Open **Orbit Map** after insertion. Use **Show current and planned trajectory** in the Maneuver panel to display the current orbit and planned burn. The same toggle is available in the flight camera controls. The orange dashed line is the predicted orbit.
3. With your Earth-orbiting Starship selected, choose **New launch**. The new tanker targets that ship automatically. Start the countdown and use **Warp to window** to wait for the orbital plane to align. The tanker flies to orbit, phases to the target, and docks in Autopilot when the docking envelope is satisfied.
4. Select the receiving Starship and open **Mission planning → Rendezvous → Fill tanks**. Wait for the transfer, undock, and repeat as your fuel budget requires. **Destinations** plans a transfer or a powered landing.
5. **Practice a flight phase** starts an isolated exercise with explicit initial fuel and position. Try **Orbital refueling**, **Return to Starbase**, **Earth landing**, **Lunar expedition**, **Interplanetary transfer**, **Lunar orbit**, or **Mars orbit** to reach those phases immediately. Return to your suspended mission in Settings.

Use **Settings → Sandbox cheats → Refill propellant** to fill the selected vehicle instantly.

Use **Replay flight** beside the camera controls to scrub through the recorded session, step back ten seconds, or jump to a flight event. **Return live** restores the live state and its previous pause setting. The recording stays in the browser tab and is cleared when you reload.

| Input | Action |
| --- | --- |
| W / S and A / D | Pitch down / up and yaw left / right |
| Q / E | Roll left / right |
| Shift / Ctrl | Increase / decrease throttle |
| Z / X | Full throttle / engine cutoff |
| J / V | Command hot staging / switch spacecraft |
| C / H / M | Cycle cameras / cycle HUD / switch flight and map |
| Space | Start countdown or pause/resume when focus is outside an interactive control |
| Drag and scroll or pinch | Orbit and zoom the camera |
| Touch | Flight panel steering buttons and throttle slider |

Assisted mode aligns the vehicle with guidance when you release the controls. Throttle, staging, and burn execution remain under your control. Default liftoff uses all 33 booster engines, followed by the three center engines during hot staging. The inner 13 relight for boostback and landing, and the center three complete final approach. Active nozzle diagrams reflect which engines are commanded. The orbit setup offers LEO, MEO, geostationary altitude, and custom targets. Demanding targets start in parking orbit and require separate orbit-raising maneuvers and possibly more fuel. A geostationary orbit also requires an inclination change.

## Develop and deploy

Use Node.js 24 LTS and npm.

```sh
npm ci
npm run dev
npm run check
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Use `npm run preview` to serve `dist/`. For GitHub Pages, put the source in a GitHub repository with a `main` branch and choose **GitHub Actions** under **Settings → Pages → Build and deployment**. The workflow verifies pull requests and deploys verified builds from `main`. Vite uses relative asset paths. The browser test fixture serves the built site under a nested path. [GitHub Pages workflow documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site#publishing-with-a-custom-github-actions-workflow)

The sandbox runs entirely in the browser. Reloading resets the live session. WebGL 2 is preferred and a software 3D path keeps the same rocket, tower, and simulation usable when a GPU context is unavailable.

## Flight model and verification

| Area | Initial implementation |
| --- | --- |
| Hardware | Block 1 geometry, 20 fixed and 13 gimbaled booster Raptors, 3 ship sea-level and 3 vacuum engines. The HUD and rendered bells use the same layout. Published baseline and model approximations appear below. |
| Flight dynamics | SI units and double-precision coordinates. Each spacecraft has a stable ID and a state relative to its current primary body. Central gravity, rotating air, exponential density, drag, changing mass, limited thrust, and a bounded attitude controller drive flight. Launch uses a 1/60 s timestep. Unpowered elliptic coast uses Kepler propagation. Other phases use bounded numerical steps and restricted time acceleration. |
| Staging and recovery | Ship engines begin firing before release. Separation impulses conserve momentum, both vehicles evolve independently, and the tower accepts capture within 1.8 m horizontally and within 1 m above the catch support, within the speed and tilt envelope. A capture locks the booster to the rotating tower. |
| Rendezvous and transfer | Launch windows align the parking planes. Phasing or Lambert intercepts feed terminal guidance. Docking checks attachment position, relative speed, and attitude. Transfer conserves equivalent propellant mass at up to 450 kg/s, with a 15 t donor reserve. |
| Spaceflight | Finite burns, manual maneuver nodes, two-burn orbit changes, apsides, inclination, and fuel-aware transfer planning. The Sun, eight planets, Earth's Moon, and selected major moons are selectable in the map. Patched conics switch reference frames at modeled spheres of influence. |
| Landing | Lambert deorbit planning with numerical entry prediction, drag and heating feedback, and powered terminal descent. Named destinations include Starbase, Cape Canaveral, Pamplona, the Apollo 11 site, and Jezero Crater. A suitable orbit plane and fuel reserve matter. |
| Presentation | Scrolling broadcast telemetry, ground and onboard cameras, automatic director, two rendering paths, and procedural launch effects. The Earth limb and altitude-bounded cloud layers are rendered from the camera position. Nested Earth imagery covers the launch pad, tidal flats, and Gulf coast. The flight view and map use global Moon and Mars imagery. Cloud depth, launch water, steam, and transonic condensation are simulated. Mapzen terrain details selected regions. |

The numerical tests cover flight forces, integration convergence, orbital propagation, cutoff, independent staging, recovery, manual maneuvers, docking, conservative transfers, and powered landings. They run an entire normal-propellant mission through successive tanker launches to lunar orbit. They also exercise a Mars arrival from the interplanetary training orbit. Desktop and touch-mode browser tests cover the launch controls, map, and refueling walkthrough.

## Model approximations

- SpaceX's [vehicle summary](https://www.nationalacademies.org/cdn/materials/a1f3af75-9ea8-40f0-a966-3ae70c7112e0) gives 71 m booster and 50.3 m upper-stage heights, approximately 7,100 tf of liftoff thrust, and 3,250 t and 1,200 t of propellant. SpaceX's [Starship overview](https://new.spacex.com/vehicles/starship) gives the 20 fixed / 13 inner booster breakdown and the three sea-level / three vacuum ship engines. Bell spacing, dry masses, effective specific impulse, throttle schedules, drag, and landing guidance are modeled estimates. High-altitude and terminal engine groups use effective aggregate thrust.
- Attitude uses a limited slew rate, with independent roll for visualization. Detailed structural contact, engine failure modes, separate propellant species, and operational cryogenic hardware remain outside this model.
- The map uses approximate circular ephemerides and a model epoch. The lunar orbital plane uses the initial parking plane for an accessible first transfer. This does not model real launch windows or planetary perturbations. A destination in the map can exceed the vehicle's fuel or plane-change capability, and gas giants offer no surface landing.
- Global Earth imagery and selected geographic regions are bundled and refine as the spacecraft descends. The detailed Starbase, Cape Canaveral, and Pamplona terrain uses sampled elevation grids for both rendering and collision. Locations outside those regions use a spherical fallback and procedural surface detail. No network tile service or surveyed building models are required. See [ASSETS.md](ASSETS.md) for data sources and notices.

- The booster recovery sequence uses Flight 5 as a reference, with a short boostback, an unpowered grid-fin descent and a terminal burn. The modeled timing varies with the trajectory. Starship returns from a player-selected orbit and target, so it computes its own deorbit and landing profile. The refueled Starbase exercise provides a verified starting orbit and fuel reserve.
