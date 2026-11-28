# Starship Simulator

**Game Design and Technical Specification**  
Version 0.2 | Implementation brief for Codex

## 1. Vision and design principles

Starship Simulator is a browser-based, three-dimensional spaceflight simulator in which the player controls SpaceX's Starship and Super Heavy, from the launch pad at Starbase to Earth orbit, orbital refueling, reentry, and journeys to the Moon and other bodies in the Solar System.

The main inspirations are:

- **Spaceflight Simulator:** an accessible sandbox for learning spaceflight and orbital mechanics, extended here into three dimensions.
- **Kerbal Space Program:** physically meaningful orbital flight, maneuver planning, rendezvous, and docking.
- **SpaceX Starship launch broadcasts:** realistic vehicles, onboard and ground cameras, live telemetry, engine diagrams, mission milestones, and dramatic views of launch, staging, and recovery.

The game must combine three complementary experiences:

1. **Piloting a spacecraft:** control attitude, propulsion, staging, atmospheric flight, and landing or recovery.
2. **Planning and executing space missions:** reach a target orbit, design maneuvers, rendezvous with other spacecraft, refuel in orbit, and travel to new destinations.
3. **Experiencing a Starship mission:** watch realistic launches and landings with cinematic cameras and a broadcast-inspired telemetry overlay, optionally letting the autopilot fly the entire mission.

### 1.1 Core principles

- **Realistic physics, accessible gameplay.** Use real physical units, plausible vehicle performance, and meaningful orbital mechanics. Make the game approachable through guidance and autopilot rather than by removing physical constraints.
- **A continuous simulation.** Launch, staging, recovery, orbit, docking, and landing must be consequences of the simulated state, not disconnected prerecorded animations.
- **Player freedom.** Reaching the selected orbit is not the end of the game. The player can choose new objectives and launch additional spacecraft into the same active simulation.
- **Educational value.** The player should be able to understand why maneuvers work, why fuel matters, and how orbital refueling enables more ambitious missions.
- **Cinematic presentation.** The game should evoke the experience of watching a real Starship launch, while all cameras and telemetry reflect the actual simulation.
- **Reuse before rebuilding.** Prefer suitable existing open-source code, models, textures, and scientific datasets over recreating them from scratch, subject to licensing, quality, and performance requirements.
- **Web-first.** Run entirely in a modern browser on desktop, tablet, and mobile. No installation, account, backend, database, or mandatory paid service.
- **Incremental development.** Deliver working, testable milestones. Prioritize a correct simulation architecture before expanding graphics or adding every destination.

### 1.2 Confirmed scope decisions

| Topic | Decision |
| --- | --- |
| Game format | 3D browser game |
| Initial launch site | Starbase, Boca Chica, Texas, USA |
| Vehicle variants | One consistent Starship/Super Heavy configuration initially; support additional configurations later |
| Physics | Realistic, with assistance and autopilot available |
| Gameplay | Continuous sandbox, with optional training scenarios |
| Engine failures | Do not implement random or intentional engine failures in the initial version; assume nominal hardware operation |
| Recovery | Super Heavy returns to Starbase and is caught by the launch tower |
| Orbital refueling | Core gameplay feature, including launching additional Starships, rendezvous, docking, and propellant transfer |
| Deployment | Static web application hosted for free on GitHub Pages |
| Persistence | Active session state in memory; no persistent saves, accounts, or cloud storage required initially |

A separate optional unlimited-propellant sandbox may be provided for unrestricted exploration. It must be clearly distinguished from normal fuel-constrained gameplay. Orbital refueling must be useful and necessary for appropriate missions in the normal mode.

## 2. Gameplay loop and mission lifecycle

The primary gameplay loop is:

```text
Configure mission
       |
Prepare Starship at Starbase
       |
Countdown and launch
       |
Ascent and hot staging
       |
       +-------------------------+
       |                         |
   Super Heavy                Starship
   Boostback                   Continued ascent
   Return to Starbase          Orbital insertion
   Tower catch                      |
                                    |
                          Persistent in-session orbit
                                    |
                      Choose the next mission objective
                                    |
          +-------------+-----------+------------+
          |             |                        |
     Change orbit   Launch tanker         Select destination
                        |                        |
                    Rendezvous              Earth landing,
                    Docking                 lunar mission,
                    Refueling               interplanetary flight
                        |
                Continue exploration
```

A successful orbital insertion does not terminate the active game session. The player can remain in orbit, change the orbit, launch a tanker, select a landing destination, or plan a transfer to another celestial body.

The simulation must support multiple active spacecraft. Once Super Heavy and Starship separate, their trajectories evolve independently. Additional launches must coexist with spacecraft already in flight or in orbit. The player must be able to switch the active vehicle and leave other vehicles on autopilot, coasting, or maintaining their current assigned control mode.

The game should continue after a vehicle is lost, provided other useful vehicles remain. For example, a failed booster recovery must not automatically end the upper-stage mission. Although engine failures are out of scope, a player can still crash a vehicle, run out of propellant, exceed modeled safety limits, or fail to achieve a target orbit through incorrect flight decisions.

## 3. Mission configuration and main menu

The initial screen lets the player configure a mission before entering the launch scene.

### 3.1 Mission setup

| Parameter | Initial options |
| --- | --- |
| Launch site | Starbase, Boca Chica only |
| Vehicle | Starship mounted on Super Heavy |
| Mission role | Standard Starship or orbital tanker |
| Target orbit | Low Earth orbit, medium Earth orbit, geostationary orbit, or custom orbit |
| Orbit parameters | Target altitude or apoapsis/periapsis and inclination; sensible defaults provided |
| Starship control | Manual, assisted, or autopilot |
| Super Heavy control | Manual, assisted, or autopilot |
| Launch epoch | Current date by default, optionally configurable |
| Propellant mode | Normal fuel-constrained mode; optional unlimited-propellant sandbox |
| Graphics quality | Auto, low, medium, high |

Present simple presets first and reveal advanced orbit settings only when requested. A useful default mission is a circular low Earth orbit at approximately 200 km altitude; this is a gameplay preset, not a claim about a particular real Starship flight profile.

Check target feasibility using the selected launch site, vehicle configuration, available propellant, and recovery reserves. Account for launch latitude, attainable orbital inclination, Earth rotation, and the cost of plane changes. Warn the player about unreachable or expensive targets rather than silently granting impossible performance.

Geostationary and other demanding targets may require additional maneuvers or refueling. The interface should explain these requirements rather than promise direct access from the launch pad.

### 3.2 Training scenarios

Provide optional scenarios that start directly at a useful point in the simulation. These can be introduced progressively:

- Launch from Starbase.
- Practice hot staging.
- Recover Super Heavy and catch it with the tower.
- Insert Starship into orbit.
- Execute a planned orbital maneuver.
- Rendezvous and dock with an orbiting Starship.
- Perform orbital refueling.
- Reenter and land Starship.
- Transfer to or land on the Moon.

Training scenarios should use the same physics, controls, and guidance systems as normal missions, with predefined initial conditions.

## 4. Launch, staging, and recovery

### 4.1 Launch experience

The first flight scene shows the complete Starship/Super Heavy stack standing vertically on the orbital launch mount, next to the launch tower at Starbase. Use realistic geometry, lighting, terrain, and engine visual effects where available.

The player can start, pause, or skip the countdown. Skipping the countdown advances the preparation state; it must not skip the physical flight itself. Engines ignite, thrust builds, and the stack lifts off when the physical conditions permit it.

### 4.2 Mission phases

| Phase | Behavior |
| --- | --- |
| Countdown | Mission clock and launch preparation |
| Engine ignition | Configured engines ignite and thrust builds |
| Liftoff | Vehicle leaves the launch mount |
| Ascent | Climb and gradually pitch toward the desired orbital trajectory |
| Max Q | Maximum dynamic pressure during ascent, derived from flight telemetry |
| Main engine cutoff / staging preparation | Shut down the appropriate booster engines for the chosen vehicle configuration |
| Hot staging | Upper-stage ignition and separation following the modeled staging procedure |
| Booster boostback burn | Redirect Super Heavy toward Starbase |
| Booster descent | Return through the atmosphere using thrust and grid-fin control |
| Booster landing burn | Reduce velocity and align with the catch tower |
| Booster catch | Tower chopsticks capture Super Heavy within modeled position, attitude, and velocity tolerances |
| Ship ascent | Starship continues powered flight independently |
| Ship engine cutoff | Shut down Starship engines when the target conditions are reached |
| Orbital insertion | Complete any required circularization or orbit adjustment |
| On-orbit operations | Maneuvering, coasting, rendezvous, docking, refueling, and destination selection |
| Reentry and landing | Guided atmospheric entry, deceleration, final descent, and landing or other supported recovery |

The actual sequence of events must depend on the simulation and the selected mission profile. After staging, booster recovery and upper-stage ascent are parallel timelines; neither should wait for the other. The HUD must reflect this.

The initial hardware configuration should be a single documented Starship generation. Parameterize masses, engine count, engine geometry, thrust, throttle limits, propellant capacity, staging rules, and aerodynamic surfaces. Avoid mixing data from incompatible Starship generations. Select and document the specific configuration during implementation, distinguishing publicly supported values from estimates.

### 4.3 Super Heavy catch

Model the booster return, approach, and final landing burn. The launch tower must have movable catch arms (chopsticks) and a physically meaningful capture envelope. Use collision detection and appropriate relative position, attitude, and velocity criteria before registering a successful catch.

The capture must not teleport a badly positioned booster onto the tower. Once a valid catch has occurred, a simplified constraint can attach the booster to the tower. Full structural contact mechanics are not required initially.

Manual, assisted, and automatic recovery must be available. The upper stage can continue on autopilot while the player manually controls the booster, or vice versa.

### 4.4 Subsequent launches

The player must be able to return to the mission setup screen and launch a new stack without resetting the existing Solar System or deleting orbiting vehicles. For simplicity, a new nominal launch stack may become available at the pad after a successful recovery or after the launch site is cleared. Detailed vehicle refurbishment, manufacturing, pad turnaround, and ground logistics are out of scope initially.

## 5. Flight HUD and broadcast-style telemetry

The main view is the live 3D scene, with a compact telemetry overlay at the bottom of the screen inspired by SpaceX's Starship broadcasts. Create an original implementation that evokes the presentation rather than relying on copied broadcast footage, graphics, or branding assets.

The primary overlay should include:

- Mission elapsed time (T-minus during countdown, T-plus after launch).
- Separate engine diagrams for Super Heavy and Starship, reflecting the actual engine arrangement of the selected vehicle version.
- Individual engine ignition status and, where useful, throttle level. Engines are assumed healthy in the initial version.
- Current speed and altitude of each stage, independently after separation.
- Attitude/orientation, heading, and direction of travel, using a clear attitude indicator and/or vehicle silhouette.
- Remaining propellant and consumption rate for the selected vehicle.
- A timeline of key mission milestones with completed, current, and upcoming phases. Show the booster and ship's independent progress after separation.
- Current control mode, selected vehicle, and time acceleration factor.

Provide optional advanced instrumentation:

- Apoapsis, periapsis, inclination, orbital period, and other relevant orbital elements.
- Vertical and horizontal velocity, flight-path angle, and local heading.
- Surface-relative and inertial/orbital velocity, labeled so they are not confused.
- Dynamic pressure, estimated heating during reentry, and acceleration/g-load.
- Remaining delta-v estimates, target orbit errors, and planned maneuver data.
- Target range, relative velocity, docking alignment, and propellant transfer status during rendezvous/refueling.

All telemetry must come from the physical simulation. Do not use hardcoded counters or prerecorded mission progress. Provide a minimal cinematic mode that hides advanced controls while retaining the characteristic broadcast telemetry, and allow the player to hide the HUD entirely.

The layout must be readable on mobile screens without covering the entire scene. Use responsive layouts, touch-friendly controls, and expandable advanced information panels.

## 6. Controls, assistance, and autopilot

Support three control modes, selectable independently for each controlled vehicle and changeable during flight.

| Control | Manual | Assisted | Autopilot |
| --- | --- | --- | --- |
| Attitude | Player controls pitch, yaw, and roll | Player controls attitude with stabilization and guidance | Guidance controller tracks target attitude |
| Throttle | Player controls thrust | Player controls thrust with recommendations | Controller regulates thrust |
| Staging | Player commands separation | Player receives a staging cue | Automatic sequence |
| Orbit insertion | Player flies the maneuver | Visual target vector and burn cues | Automatic insertion |
| Booster recovery / ship landing | Player flies | Descent and alignment guidance | Automatic recovery or landing |
| Rendezvous and docking | Player flies the approach | Relative navigation and alignment cues | Automatic rendezvous and docking when feasible |

The assisted mode should be the default for new players. Show where the spacecraft should point, when to ignite or shut down engines, whether to increase or decrease throttle, and how far the current trajectory is from the intended trajectory. Provide explicit feedback when a maneuver is not physically feasible.

The autopilot must be able to perform an entire nominal mission without requiring the player to pilot manually. It must use the same commands, engine limits, propellant budget, and simulated physics as the manual player. No teleportation, arbitrary velocity changes, or bypassing fuel constraints.

Implement a consistent vehicle command interface (attitude or angular-rate targets, throttle, engine commands, staging, docking and transfer commands). Human controls, assistance, and autopilot should use this interface rather than modifying the physical state directly.

### 6.1 Input devices

- Desktop: keyboard for vehicle controls and throttle; mouse for orbiting, panning, and zooming the camera; shortcuts for staging, switching vehicles, camera presets, and time controls.
- Mobile/tablet: touch joystick or equivalent pitch/yaw controls, roll controls, throttle slider, and clearly labeled action buttons; drag/pinch gestures for cameras.
- Include an accessible controls/help screen. Distinguish camera gestures from flight commands.

Choose and document default key bindings during implementation. They should be easy to change without redesigning the simulation.

### 6.2 Time controls

Allow pausing, normal real-time flight, and progressively faster time acceleration for coasting and long-distance travel. A lunar transfer should take a few minutes or less of player time when fast-forwarded, not several days of real time.

Limit time acceleration during atmospheric flight, powered burns, staging, close rendezvous, docking, landing, and catch operations. Automatically reduce acceleration before critical events. All spacecraft and celestial bodies share the same simulation clock; time acceleration must never desynchronize active missions.

## 7. Camera system and cinematic presentation

Support a freely controlled third-person camera and several mission-specific cameras inspired by actual Starship broadcasts.

| Camera | Behavior |
| --- | --- |
| Free / chase | Orbit around the selected vehicle, zoom, and change viewing angle |
| Drone | Cinematic aerial view of the launch stack and tower |
| Ground tracking | Camera positioned on the ground that follows the ascending vehicle |
| Engine / aft | Camera near the vehicle's engines, with safe visibility and suitable framing |
| Starship flap | Onboard camera mounted near a forward or aft flap |
| Booster grid fin | Onboard view of Super Heavy's grid fins and descent |
| Staging | Frame both stages during hot staging and separation |
| Tower | View of the catch arms and booster during recovery |
| Nose / forward | View along the spacecraft's forward direction |
| Cinematic / broadcast | Automatically choose suitable live camera angles according to the mission phase |

Cameras must be rendered from the current 3D simulation, not prerecorded video. Mount onboard cameras in vehicle-local coordinates so they move and rotate correctly with each vehicle.

Allow the player to switch cameras independently of the selected control mode. In autopilot, the game should be enjoyable as a simulated SpaceX broadcast. After separation, the automatic director may alternate between booster and upper-stage views while both vehicles continue to be simulated.

As a later enhancement, consider picture-in-picture for simultaneous booster and ship views, provided it does not compromise browser performance.

## 8. Orbital mechanics and mission planning

An interactive 3D map view is a core component, not merely a visual decoration. The player can switch between the flight view and the orbital planning view at any time.

### 8.1 Orbital map

Display the relevant celestial body, spacecraft, target objects, current and predicted trajectories, maneuver nodes, orbital intersections, and estimated encounter points. Show apoapsis, periapsis, inclination, time until a maneuver, and the required delta-v. Enable zooming from a local orbital view to the Solar System view and selecting another body or spacecraft.

The map should distinguish actual current trajectories from planned trajectories. Use clearly visible curves and labels. Scale markers or visual symbols when needed for readability without changing physical distances or masses in the simulation.

### 8.2 Automatic planning

The player chooses a destination or target state. The planner calculates feasible maneuvers, including:

- When and where to perform each burn.
- The required thrust direction and delta-v vector.
- Estimated burn duration and propellant consumption.
- Resulting orbit, encounter, or arrival trajectory.
- Arrival time, remaining fuel, and relevant constraints.
- Subsequent capture, rendezvous, or deorbit burns when applicable.

Use physically meaningful solutions. Start with standard orbital transfers, plane changes, and phased rendezvous. Expand to Lambert-based or other suitable transfer solvers as interplanetary missions are introduced. Account for finite burn duration during actual execution even if planning begins with an impulsive approximation.

When a target is impossible with available fuel or outside a practical mission window, explain why. Suggest orbital refueling, a different launch or transfer time, an intermediate orbit, or another viable destination where applicable.

### 8.3 Manual maneuver planning

Allow the player to place a maneuver node along an existing orbit and adjust prograde/retrograde, radial in/out, and normal/antinormal delta-v components. Display the predicted post-burn trajectory as these values change.

The player should be able to execute a maneuver manually, with guidance, or through the autopilot. Show burn countdown, desired direction, remaining delta-v, and deviation from the plan.

### 8.4 Supported destinations

The target selection interface should eventually support:

- Another orbit around Earth or the current body.
- A specific spacecraft for rendezvous and docking.
- A latitude/longitude or named location on Earth's surface.
- Lunar orbit or a lunar landing site.
- Mars and other planets or moons as the simulation expands.

Take launch windows, gravitational influence transitions, arrival velocity, capture burns, propellant requirements, and landing reserves into account. A transfer trajectory alone does not guarantee a safe landing.

## 9. Orbital refueling and multi-vehicle missions

Orbital refueling is a major gameplay mechanic. It should make lunar and more ambitious missions possible under normal fuel constraints, and give the player a reason to launch several Starship missions during a single game session.

### 9.1 Refueling mission workflow

1. Launch a standard Starship and place it in a stable Earth orbit.
2. Keep the first Starship in the active simulation. It may coast while the player configures a new mission.
3. Select an orbital tanker mission and choose the existing Starship as the rendezvous target.
4. Launch a second Starship/Super Heavy stack from Starbase.
5. Recover the new Super Heavy and guide the tanker to the target orbit.
6. Perform orbital phasing, plane matching, and rendezvous maneuvers as needed.
7. Approach the target ship with sufficiently low relative velocity and compatible docking alignment.
8. Dock the two spacecraft and transfer propellant from the tanker to the receiving ship.
9. Undock. The tanker may remain in orbit or execute a return mission if it has enough fuel.
10. Repeat tanker flights as necessary. Select the refueled Starship and plan a lunar or other deep-space mission.

The player must be able to switch between all relevant vehicles during this process. Each launch has its own mission clock and timeline, while all objects share a global simulation epoch.

### 9.2 Tanker configuration

Initially reuse the selected Starship model and underlying vehicle physics for the tanker. Represent its mission role, cargo/propellant allocation, and transfer capability through configuration rather than requiring a separately modeled tanker exterior. Document that this is a gameplay abstraction of future Starship refueling operations.

The tanker must consume real propellant on launch and rendezvous. Only remaining usable propellant may be transferred, and the receiving ship may never exceed its tank capacities. A tanker may reserve enough propellant for its own later maneuver or return mission. Multiple tanker launches must be possible without artificially increasing the receiving ship's tank capacity.

### 9.3 Rendezvous and docking

Rendezvous is more than reaching the same altitude. The two vehicles must approach compatible orbital positions, velocities, and orientations at the same time.

Provide guidance for:

- Matching orbital planes and adjusting orbital phase.
- Planning intercept and braking burns.
- Relative position and velocity in a target-centered frame.
- Closing range, aligning docking interfaces, and reducing relative velocity.
- Holding position, final approach, and aborting an unsafe docking attempt.

Docking should be physically meaningful but forgiving with assistance enabled. Require position, orientation, and relative-velocity tolerances; once valid contact is achieved, constrain the docked spacecraft together. No full docking mechanism or propellant fluid simulation is required initially.

Model the docking and transfer interfaces as configurable attachment points. The actual flight hardware layout and orbital propellant-transfer procedure are not assumed to be established by this specification. Use a documented simplified design until sufficiently reliable public information is available.

### 9.4 Propellant transfer

When docked, show each vessel's available propellant, tank capacities, reserves, and predicted delta-v. Allow the player to select a transfer amount or fill the receiving spacecraft as much as possible.

Transfer propellant over simulated time at a configurable rate. Conserve mass: the amount gained by the receiver must equal the amount removed from the donor, subject only to any explicitly modeled losses. Update both vehicles' mass and performance throughout the transfer.

Prefer separate methane and liquid oxygen inventories, respecting the receiving tank limits and mixture requirements. A simpler equivalent-propellant model is acceptable as a temporary development step if the architecture supports both components later. Do not create propellant from nothing in the normal gameplay mode.

Account for the docked system's combined mass and center of mass. Undocking must leave both vehicles with consistent states and velocities. Automated transfers and user-selected transfers should obey the same rules.

Detailed cryogenic fluid dynamics, boil-off, ullage, and real-world transfer plumbing are not required for the initial implementation. These may be added later if useful.

## 10. Solar System simulation

Represent a physically scaled, three-dimensional Solar System based on real astronomical data.

| Element | Characteristics |
| --- | --- |
| Sun | Gravity, position, and illumination |
| Planets | All eight planets, with realistic radii, masses, rotations, and orbital positions |
| Moons | Earth's Moon and selected major moons, including Phobos, Deimos, Io, Europa, Ganymede, Callisto, and Titan; expand progressively |
| Atmospheres | Body-specific approximate density profiles, drag, and visual effects where applicable |
| Surfaces | Real textures and terrain elevation where usable datasets are available |
| Lighting | Sun-dependent lighting, day/night cycles, and shadows where practical |

Preserve physical scales and distances in the physics layer. For orbital maps, use screen-space markers or optional exaggerated visualization to make distant bodies selectable.

Use a documented celestial ephemeris approach. Astronomy Engine is a candidate JavaScript/TypeScript library for astronomical positions. Verify coverage and coordinate/time conventions, particularly for moons not directly supported; use documented orbital elements or other suitable data for missing bodies. It is not a replacement for the spacecraft dynamics solver.

Initially focus on the Earth-Moon system and expand to the full Solar System once Earth orbit, refueling, and lunar missions work. Planets without solid surfaces must not be presented as ordinary landing targets.

## 11. Earth rendering, terrain, and landing destinations

Earth should look recognizable both from space and during descent. The player should be able to select a real location, fly toward it, and recognize major geographic features from the air. When close to the surface, terrain should have plausible elevation and local detail.

Use hierarchical levels of detail (LOD), streaming, and spatial tiling rather than loading the entire Earth at high resolution. The following altitude ranges are illustrative and should be tuned based on screen-space error, camera distance, and device performance.

| Approximate altitude | Rendering approach |
| --- | --- |
| Above 1,000 km | Global textured globe |
| 100–1,000 km | Continents, atmosphere, clouds, and optional night lights |
| 10–100 km | Higher-resolution satellite imagery streamed as tiles |
| 1–10 km | Terrain meshes with elevation data and more detailed imagery |
| Below 1 km | Local terrain detail and optional procedural vegetation or structures |
| Starbase | Dedicated launch site with accurate positioning and recognizable local infrastructure |

Provide a global fallback texture and coarse terrain so that flight remains functional when a remote tile service is unavailable. High-resolution global terrain and imagery can be loaded on demand, subject to provider terms and availability. Avoid mandatory API keys or services requiring payment; never embed private credentials in client-side code.

Use a consistent geodetic model to convert between latitude/longitude/elevation and simulation/render coordinates. Terrain used for landing collision detection must agree with the visible terrain. The game must not assume that a missing tile means the player can fly through a planet.

High-resolution imagery may be sufficient to recognize coastlines, cities, and mountain ranges without reproducing individual buildings. Do not attempt to model every building on Earth in the first version. An example use case is selecting Pamplona, Spain, as a destination and recognizing the surrounding geography during descent.

The player must be able to choose a landing site on the globe. The planner should estimate deorbit timing, atmospheric entry, approach direction, and landing requirements, taking Earth's rotation into account. In the initial sandbox, allow hypothetical Starship landings at suitable terrain locations without implying that real-world Starship operations are authorized or possible at those sites. Use guidance or autopilot for reentry, controlled descent, flip/landing maneuver, and touchdown.

### 11.1 Candidate geographic and astronomical resources

These are candidates for reuse, not verified or approved production dependencies. Check their licenses, attribution, CORS/browser support, coverage, permitted caching/redistribution, service quotas, and performance before adoption.

| Resource | Potential use |
| --- | --- |
| [NASA Blue Marble](https://science.nasa.gov/earth/earth-observatory/the-blue-marble-true-color-global-imagery-at-1km-resolution/) | Global Earth textures |
| [NASA GIBS](https://nasa-gibs.github.io/gibs-api-docs/) | Tiled satellite imagery |
| [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) | Global terrain elevation tiles |
| [Solar System Scope textures](https://www.solarsystemscope.com/textures/) | Planet, moon, and ring textures; verify asset-specific CC BY attribution |
| [USGS Astrogeology](https://astrogeology.usgs.gov/) | Planetary surface imagery and elevation data |
| [Cesium World Terrain](https://cesium.com/platform/cesium-ion/content/cesium-world-terrain/) | Alternative global terrain service; evaluate account, token, quota, and licensing requirements before considering it |
| [Astronomy Engine](https://github.com/cosinekitty/astronomy) | Celestial ephemerides |

Prefer sources that allow static-browser deployment and do not require a paid subscription. Do not proxy data through a backend merely to work around provider restrictions.

## 12. Reusing spacecraft models, launch infrastructure, and existing code

### 12.1 Starship Catch Simulator (priority investigation)

Investigate the existing Starship Catch Simulator project before building the recovery simulation from scratch:

- Demo: https://dionismuzenitov.github.io/starship-catch-sim/
- Repository: https://github.com/DionisMuzenitov/starship-catch-sim
- Technical documentation: https://dionismuzenitov.github.io/starship-catch-sim/docs/

The project was identified as a particularly promising candidate because it reportedly implements Super Heavy recovery and capture, six-degree-of-freedom flight dynamics, thrust vectoring, manual controls, autopilot, and multiple cameras with a TypeScript/Three.js/React Three Fiber/Vite stack and GitHub Pages deployment.

Inspect the actual implementation, license, third-party asset licenses, and dependencies before selecting anything for reuse. Determine whether its models, aerodynamic/propulsion calculations, flight controllers, camera logic, and capture mechanics can be adapted into the new architecture. Its local recovery dynamics may need to be adapted to a larger Earth-centered or inertial simulation rather than reused unchanged.

Do not make any optional Python service or machine-learning inference backend a requirement. A conventional guidance/controller approach that runs locally in the browser is acceptable and preferable for the initial static deployment. If the project's reported advanced controller is unsuitable, reuse only compatible components.

### 12.2 Other model candidates

- [Super Heavy V3 by Ijsz23 on Sketchfab](https://sketchfab.com/3d-models/spacex-starship-superheavy-v3-12c91924d743465aac22f29ad8ba2e45): candidate detailed model. Verify the license and whether it is downloadable and redistributable. Its reported high polygon count makes optimization essential. Use only if compatible with the selected vehicle generation.
- [Mechazilla / launch tower by MikeNotBrick on Thingiverse](https://www.thingiverse.com/thing:5908857): candidate geometry originally designed for 3D printing. Verify license and suitability for conversion to a lightweight real-time model with independently movable catch arms.

Also search for appropriately licensed Starship, Raptor, launch mount, tank farm, and Starbase infrastructure models before creating original geometry. A simple original placeholder is better than using an asset with an unclear license.

### 12.3 Asset pipeline

Use GLB/glTF for final 3D assets, with multiple levels of detail and compressed geometry/textures where appropriate. Separate movable parts, such as engines, flaps, grid fins, and tower arms, into named nodes. Align local axes, units, origins, and attachment points with vehicle definitions. Keep rendering meshes separate from simplified collision geometry.

Create `ASSETS.md` to record each external asset's source, author, license, required attribution, modifications, and local path. Include required notices in the application and repository. Do not assume that a repository's code license automatically covers its models, textures, sounds, or other third-party assets.

## 13. Physics and simulation architecture

Three.js is the rendering engine, not the authoritative physics engine. The simulation should be an independent TypeScript module, callable without React or WebGL and testable in isolation.

### 13.1 Physical systems

| System | Required behavior |
| --- | --- |
| Gravity | Gravitational acceleration from the relevant celestial body/bodies; consistent gravity model across flight phases |
| Propulsion | Engine-specific thrust, throttle limits, thrust direction, ignition/shutdown, and propellant consumption |
| Mass and inertia | Vehicle mass changes with propellant use and transfer; appropriate changes to center of mass and inertia |
| Attitude dynamics | Pitch, yaw, roll, angular velocity, torque, and quaternion-based orientation |
| Atmospheric density | Approximate body-specific density as a function of altitude |
| Aerodynamics | Forces relative to the rotating atmosphere, including drag, grid fins, and Starship flaps where relevant |
| Orbital mechanics | Predict and propagate trajectories, orbital elements, maneuvers, and encounters |
| Reentry | Approximate heating, dynamic pressure, deceleration, attitude control, and flight limits |
| Collisions | Terrain, structures, and spacecraft using suitable simplified colliders |
| Staging | Create independent upper-stage and booster states, conserving momentum consistently with modeled separation impulses |
| Recovery | Physically meaningful landing and catch constraints |
| Docking and transfer | Relative navigation, docking constraints, combined mass, conserved propellant inventories |

Use SI units internally: meters, seconds, kilograms, newtons, radians, and consistent time and reference-frame conventions. Convert to user-facing km, km/h, m/s, degrees, and other units only for display. Store physical parameters in versioned vehicle and celestial body configurations, with source references and documented estimates.

The desired fidelity is an educational engineering simulator, not a certified flight dynamics system. Simplify unknown aerodynamic coefficients, structural loads, heating models, and hardware behavior where necessary, but document those simplifications and avoid replacing important gameplay constraints with arbitrary scripted outcomes.

### 13.2 Propagation and time stepping

Use a fixed or bounded simulation timestep independent of rendering frame rate for powered flight, atmospheric flight, and close-proximity operations. Use a suitable numerical integrator and verify convergence and stability. Implement deterministic behavior for identical initial conditions and control inputs within reasonable numerical tolerances.

For long unpowered orbital coasts, use efficient analytical Keplerian propagation and patched-conic approximations or another justified equivalent. Transition consistently between propagation modes and preserve state at the boundaries. More detailed multi-body gravitational effects may be added later if needed.

Use event detection to avoid skipping periapsis, burns, atmospheric entry, encounters, staging, collision, or docking thresholds at high time acceleration. Run expensive trajectory searches asynchronously in Web Workers when appropriate, without depending on network services.

### 13.3 Coordinate precision and reference frames

A realistic game spans a vehicle about a hundred meters long and interplanetary distances of millions of kilometers. Naively putting everything into a single WebGL coordinate system will cause severe precision and depth-buffer issues.

- Maintain authoritative simulation positions and velocities in double-precision JavaScript numbers, with explicitly defined inertial and body-fixed frames.
- Use suitable local frames for launch, ground contact, rendezvous, and docking operations. Avoid subtracting enormous global coordinates when a more stable relative representation is available.
- Render using camera-relative coordinates/floating origins and appropriate local and planetary rendering scales or passes.
- Separate physical coordinates from graphics coordinates. Rendering origin shifts must not change the simulation state.
- Account for planetary rotation, moving celestial bodies, and transformations of velocities as well as positions.

### 13.4 Multi-vehicle state

The simulation must have a global clock, a registry of celestial bodies, spacecraft and relevant ground structures, and a registry of current missions. Vehicles need stable IDs and independent flight state, propellant, configuration, commands, assigned autopilot, and mission history. A staged vehicle, newly launched tanker, or docked assembly must be represented explicitly.

Changing the selected vehicle, camera, or screen must not restart the simulation. UI components should observe snapshots of authoritative state rather than owning separate physics states. Pause and time acceleration apply consistently to all vehicles.

## 14. Sound and immersion

Add spatially appropriate sound effects for Raptor ignition, liftoff, throttle changes, staging, sonic booms, landing burns, and tower capture. Use suitably licensed recordings or original synthesized sounds.

Sound volume and character should depend on distance, camera, propulsion state, and the surrounding medium. External cameras in vacuum should not reproduce ordinary atmospheric engine noise; onboard cameras may use plausible transmitted vibration or an optional cinematic audio mix.

Include volume and mute controls, and respect browser audio autoplay restrictions. Engine flames, exhaust, smoke, atmospheric glow, shock effects, and reentry plasma should be driven by the underlying physical state, with quality settings for lower-powered devices.

## 15. Technical stack and deployment

The following stack is the proposed default for implementation. It may be adjusted if the initial repository inspection reveals a better compatible solution, but the static-browser, performance, and maintainability requirements are mandatory.

| Technology | Purpose |
| --- | --- |
| TypeScript | Main language and strongly typed simulation interfaces |
| Three.js | Real-time 3D rendering |
| React | Menus, HUD, and other user interfaces |
| React Three Fiber | Three.js integration with React |
| Vite | Development server and production build |
| Astronomy Engine or equivalent | Celestial positions and time calculations |
| Web Workers | Expensive trajectory planning and optional computational workloads |
| GLB/glTF | Runtime 3D assets |
| Vitest | Unit and numerical regression tests |
| Playwright | Browser interaction and end-to-end tests |
| GitHub Actions | Continuous integration and deployment |
| GitHub Pages | Free static hosting |

Suggested repository structure:

```text
starship-simulator/
  src/
    physics/            # Integration, forces, dynamics, reference frames
    spacecraft/         # Vehicle configurations, engines, staging, docking
    solar-system/       # Bodies, ephemerides, rotations
    terrain/            # Imagery, elevation, LOD, local terrain
    orbital-mechanics/  # Orbital elements, trajectory prediction, maneuver planning
    autopilot/          # Guidance, navigation and control
    mission/            # Session state, launch workflows, mission phases
    rendering/          # Scene management, models, effects, origin handling
    cameras/            # Camera presets and broadcast director
    controls/           # Keyboard, mouse and touch input
    audio/              # Sound effects and spatial audio
    ui/                 # Menus, telemetry, orbital map, refueling interface
  public/
    models/
    textures/
    sounds/
  tests/
  SPEC.md
  ASSETS.md
  README.md
```

### 15.1 Static deployment requirements

- The production build must be a static website deployable to GitHub Pages, including project sites hosted under a repository subpath.
- No backend application, server-side physics, database, account system, or server-side persistence.
- Run all mission and physics computation on the user's device.
- Remote public terrain/imagery downloads are optional client-side resources, not a backend dependency. Provide usable fallbacks and avoid hardcoded private keys.
- Keep active game state in memory. Reloading the page may reset the session; make that behavior clear. Support multiple missions in one session without persistent storage.
- Document local development and production build commands in `README.md`. Configure appropriate base paths for the deployed site and ensure assets load correctly there.
- Use automated CI to run tests, build, and deploy. Verify actual GitHub Pages deployment requirements and current platform quotas before release.

### 15.2 Performance goals

These are initial engineering targets, not guarantees:

- Initial compressed download of less than approximately 20 MB to reach a playable launch experience; defer high-resolution and nonessential content.
- Aim for 60 FPS on reasonably capable desktop hardware and at least 30 FPS on supported mobile devices, measured in representative launch and recovery scenes.
- Progressive asset loading, adaptive quality, compressed assets, limited draw calls, appropriate LOD, and GPU memory management.
- Avoid blocking the main thread with trajectory planning or excessively frequent React state updates.
- Test real browsers and lower-powered mobile devices. Gracefully lower visual fidelity without changing core physics or mission behavior.

## 16. Development roadmap

Develop the game incrementally, with playable builds and explicit acceptance tests at every milestone. The full specification is the target product; do not try to implement every feature in a single coding pass.

### Milestone 0 — Technical foundation and asset investigation

- Inspect the Starship Catch Simulator repository, available assets, and their licenses.
- Select and document one vehicle generation, initial physical parameters, coordinate conventions, and architecture.
- Establish Vite/TypeScript/React/Three.js project, independent simulation module, initial tests, and static build pipeline.
- Create an initial 3D scene with placeholder geometry if licensed final assets are not ready.
- Document decisions and known limitations.

**Acceptance:** The app builds and runs locally, the static build works under the intended GitHub Pages base path, basic simulation tests pass, and the 3D scene is visible.

### Milestone 1 — Starbase and launch

- Dedicated Starbase scene, launch tower, launch mount, and complete Starship/Super Heavy stack.
- Mission setup with a default LEO target, countdown, ignition, and controlled liftoff.
- Basic physical dynamics, gravity, thrust, propellant depletion, manual and assisted controls.
- Broadcast-style HUD, accurate engine state diagrams for the chosen configuration, attitude, speed, altitude, mission time, and basic cameras.
- Automatic guidance for a nominal launch; responsive desktop/mobile controls.

**Acceptance:** The player can start a launch, steer and throttle the stack, watch a ground-tracking or free camera, and observe physically consistent changes in telemetry. No scripted altitude or velocity progression.

### Milestone 2 — Orbital ascent and hot staging

- Atmosphere and drag, attitude control, pitch guidance, and target orbit calculations.
- Hot staging and independent simulation of both stages.
- Upper-stage ascent and automatic/manual orbital insertion.
- Earth rendering, basic orbital map, orbit elements, spacecraft switching, and safe time acceleration.

**Acceptance:** Autopilot can achieve the default stable LEO target within documented tolerances using the normal propellant model. The player can independently select each stage after separation, and the inactive stage continues evolving.

### Milestone 3 — Super Heavy return and catch

- Boostback, descent, aerodynamic controls, landing burn, and catch-tower geometry/animation.
- Physically meaningful capture tolerances, manual/assisted/automatic recovery, and recovery-specific cameras.
- Independent booster and ship mission timelines.
- Restore launch-site availability for subsequent launches without resetting the active simulation.

**Acceptance:** A nominal autopilot mission reaches Earth orbit and catches Super Heavy in the same game session. An unsuccessful catch does not delete the orbiting ship or invalidate a successful upper-stage mission.

### Milestone 4 — Orbital maneuvers, rendezvous, and refueling

- Manual maneuver nodes, automatic maneuver planning, coast propagation, and burn execution.
- Multiple in-session launches, spacecraft registry, tanker role, and target selection.
- Rendezvous, docking guidance and autopilot, docking constraints, mass-conserving propellant transfer, and undocking.
- Refueling UI, capacity and reserve checks, repeated tanker missions, and delta-v estimates.

**Acceptance:** Launch a first Starship to Earth orbit, launch a second mission while it remains in orbit, rendezvous, dock, transfer propellant, undock, and repeat if needed. The receiver's fuel and delta-v increase without violating capacity or mass conservation, and both vehicles remain in the session.

### Milestone 5 — Earth exploration, reentry, and landing

- Global texture/terrain LOD, selected high-resolution imagery and elevation sources, and fallback terrain.
- Surface destination selection, deorbit planning, atmospheric reentry, visual heating, Starship attitude/flip control, and powered landing.
- Additional cinematic cameras and audio.

**Acceptance:** Select a recognizable terrestrial destination, execute a plausible deorbit and landing using guidance or autopilot, and transition smoothly from planetary imagery to local terrain. Missing remote imagery does not break the simulation.

### Milestone 6 — Lunar missions

- Earth-Moon ephemerides, transfers, lunar encounters, orbital capture, surface landing, and appropriate time acceleration.
- Automatic and manual maneuver planning across gravitational influence regions.
- Mission planning that takes fuel and landing reserves into account, recommending refueling when needed.

**Acceptance:** Complete an end-to-end mission from Starbase to Earth orbit, launch tanker missions as required, refuel the original Starship, transfer it to the Moon, and achieve a lunar orbit or a successful lunar landing under the modeled fuel constraints. The actual number of tankers must follow the configured vehicle performance and mission budget, not be hardcoded.

### Milestone 7 — Solar System expansion and polish

- Remaining planets, selected major moons, suitable atmospheric and terrain models, interplanetary transfers, and launch window calculations.
- Further performance optimization, additional training scenarios, polished UI, sound, and cinematic presentation.
- Additional launch sites and vehicle variants only after the core experience is stable; these are post-initial-scope extensions.

**Acceptance:** Plan and execute supported interplanetary missions with meaningful transfer timing and fuel budgets, and maintain an enjoyable experience on both desktop and mobile browsers.

## 17. Verification and quality requirements

Maintain automated tests as the simulation grows. At minimum, cover:

- Unit conversions, reference-frame transformations, and orientation math.
- Gravitational acceleration, thrust, propellant consumption, and changing vehicle mass.
- Circular and elliptical orbit propagation against analytic expectations; conservation of orbital energy and angular momentum for isolated unpowered two-body cases within documented tolerances.
- Numerical convergence across time steps and consistent transitions between integration/propagation modes.
- Staging state creation and independent trajectories.
- Orbital element calculations and maneuver predictions versus executed burns.
- Terrain collision, landing/catch eligibility, and docking eligibility, including rejected unsafe approaches.
- Fuel transfer conservation, nonnegative inventories, capacity limits, reserve handling, and mass changes.
- Multiple active missions, spacecraft selection, shared clock, and time acceleration around critical events.
- Autopilot success for nominal launch, insertion, recovery, rendezvous, and docking scenarios, with documented tolerances and deterministic test conditions.
- Browser workflow: mission setup, launch, HUD updates, camera switching, orbit view, new launch without session reset, and refueling controls as they become available.
- Static production asset paths, responsive layouts, and fallback behavior when optional network resources fail.

Avoid testing only the visual appearance of a mission. Verify the underlying state and physical invariants so the simulation cannot appear successful while the actual mechanics are wrong.

## 18. Initial implementation instructions for Codex

Treat this document as the product and engineering specification. If an existing repository is present, inspect its structure, dependencies, and instructions before modifying it. Preserve useful existing code.

1. Start with Milestone 0 and then implement Milestone 1 as a working vertical slice. Do not attempt to finish every milestone at once.
2. Investigate reuse candidates before generating elaborate custom assets or duplicating a suitable existing flight controller. Do not add code or assets whose licensing is unresolved.
3. Establish explicit simulation state, units, reference frames, time stepping, vehicle configuration, and command interfaces early. Future staging, docking, refueling, and multi-body flight must fit this architecture.
4. Make the first scene genuinely interactive and simulated. Placeholder graphics are acceptable temporarily; hardcoded flight trajectories, fake telemetry, or an autopilot that bypasses the physics are not.
5. Keep the implementation runnable locally and deployable to GitHub Pages after every milestone. Add tests alongside features and document how to launch the project.
6. Record assumptions, approximations, asset sources, and unresolved decisions in repository documentation. Use sensible configurable defaults when necessary rather than blocking on nonessential implementation details.
7. Report completed functionality, how to run and test it, known limitations, and the next recommended milestone after each implementation pass.

### Explicitly out of scope for the initial version

Random or intentional engine/hardware failures; multiplayer; account systems; cloud saves or persistent game storage; vehicle manufacturing and refurbishment logistics; full structural mechanics; detailed cryogenic fluid simulation; multiple Starship hardware generations; additional launch sites; full-resolution buildings worldwide; and mandatory paid APIs or server-side services.

The complete Solar System and interplanetary travel are part of the target game, but are intentionally deferred until the initial Earth-Moon experience is working. Orbital refueling is not an optional post-release feature: it is part of the core mission progression.

### Notes and open implementation decisions

- The exact Starship generation and numerical vehicle model are not yet selected. Research and document one consistent configuration; use transparent estimates for unavailable parameters.
- Candidate external code, model licenses, asset availability, and terrain endpoints have not been independently tested or audited as part of this specification. Validate them before integration.
- The chosen transfer solver, default control bindings, docking attachment geometry, capture tolerances, and detailed performance thresholds are implementation decisions. Keep them configurable and document the rationale.
- Starship Simulator is the working title. An unrelated game already uses this name; investigate naming and branding before a wide public release. The initial prototype can retain the working title.

