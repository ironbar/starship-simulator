/** SI units. Earth-centered inertial coordinates, with +Z at the north pole. */
export type Vector = [number, number, number]
export const plus = (a: Vector, b: Vector): Vector => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const scale = (a: Vector, k: number): Vector => [a[0] * k, a[1] * k, a[2] * k]
export const minus = (a: Vector, b: Vector) => plus(a, scale(b, -1))
export const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vector, b: Vector): Vector =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const norm = (a: Vector) => Math.hypot(...a)
export const unit = (a: Vector) => scale(a, 1 / (norm(a) || 1))
export const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))
export const rad = (degrees: number) => degrees * Math.PI / 180

export const earth = { radius: 6_371_000, mu: 3.986004418e14, rotation: 7.292115e-5 }
export const starbase = { latitude: rad(25.997), longitude: rad(-97.156) }

export const vehicle = {
  name: 'Starship Block 1',
  diameter: 9,
  booster: { height: 71, engines: 33, dry: 215_000, propellant: 3_250_000, engineThrust: 2_109_916, isp: 327 },
  ship: { height: 50.3, engines: 6, dry: 120_000, propellant: 1_200_000, engineThrust: 2_043_052, isp: 365 },
  minThrottle: .4,
  dragArea: 64,
}

export const hotStageShipEngines = Array.from({length: vehicle.ship.engines}, (_, index) => index)

export function hotStageShipThrottle(flight: State) {
  if (flight.hotStage === undefined || flight.shipFuel === 0) return 0
  return clamp((flight.shipIgnition ?? 0) / .28, 0, 1)
}

export const stepSeconds = 1 / 60
export const launchMount = 16
const launchRadius = earth.radius + launchMount
const spin: Vector = [0, 0, earth.rotation]
const stackDryMass = vehicle.booster.dry + vehicle.ship.dry + vehicle.ship.propellant
export const standardGravity = 9.80665
const attitudeRate = rad(12)

export function siteFrame(t: number) {
  const longitude = starbase.longitude + earth.rotation * t
  const up: Vector = [Math.cos(starbase.latitude) * Math.cos(longitude), Math.cos(starbase.latitude) * Math.sin(longitude), Math.sin(starbase.latitude)]
  const east: Vector = [-Math.sin(longitude), Math.cos(longitude), 0]
  return { up, east, north: cross(up, east), pad: scale(up, launchRadius) }
}

export const gravity = (p: Vector) => scale(p, -earth.mu / norm(p) ** 3)
export const atmosphere = (altitude: number) => 1.225 * Math.exp(-Math.max(0, altitude) / 8_500)
export const groundVelocity = (p: Vector) => cross(spin, p)

export type Mode = 'Assisted' | 'Autopilot' | 'Manual'
export type Status = 'ready' | 'countdown' | 'ignition' | 'flight' | 'cutoff' | 'impact' | 'orbit' | 'caught' | 'landed'
export type Command = { pitch: number; yaw: number; roll: number; throttle: number }
export type ShipVariant = 'standard' | 'lunar'
export type EarthDestination = 'Pamplona' | 'Cape Canaveral' | 'Indian Ocean' | 'Coordinates'
export type EarthCoordinates = {latitude:number;longitude:number}
export type Config = { mode: Mode; target: number; boosterMode?: Mode; role?: "ship" | "tanker"; inclination?: number; variant?: ShipVariant; earthDestination?: EarthDestination; earthCoordinates?: EarthCoordinates; southbound?:boolean }
export type State = {
  id?: number; kind?: 'stack' | 'booster' | 'ship'; primary?: string; secondary?: number; related?: number
  phase?: string; events?: Record<string,number>; mecoAt?:number; hotStage?: number; shipIgnition?: number; shipFuel?: number; stagedAt?: number; activeEngines?: number[]; dockedTo?: number; objective?: string
  elapsed: number; countdown: number; flightTime: number; ignitionTime: number
  status: Status; position: Vector; velocity: Vector; forward: Vector; roll: number
  manualEngines?: number
  fuel: number; throttle: number; engineCount: number; flow: number; q: number; peakQ: number
  maxQ: boolean; gLoad: number; config: Config; command: Command; guidance: Vector; recommended: number
}

export function createFlight(config: Config): State {
  const frame = siteFrame(0)
  return {
    elapsed: 0, countdown: 10, flightTime: 0, ignitionTime: 0, status: 'ready',
    position: frame.pad, velocity: groundVelocity(frame.pad), forward: frame.up, roll: 0,
    fuel: vehicle.booster.propellant, throttle: 0, engineCount: 0, flow: 0, q: 0, peakQ: 0, maxQ: false,
    gLoad: 1, config: { ...config }, command: { pitch: 0, yaw: 0, roll: 0, throttle: 1 },
    guidance: frame.up, recommended: 1,
  }
}

export function start(flight: State) {
  if (flight.status === 'ready') flight.status = 'countdown'
}

export function skipCountdown(flight: State) {
  if (flight.status === 'countdown') flight.countdown = 0
}

export function turnTowards(from: Vector, to: Vector, maxAngle: number) {
  const angle = Math.acos(clamp(dot(from, to), -1, 1))
  if (angle <= maxAngle) return to
  const delta = minus(to, scale(from, dot(from, to)))
  const tangent = norm(delta)>1e-9 ? unit(delta) : unit(cross(Math.abs(from[2])>.9?[0,1,0]:[0,0,1],from))
  return unit(plus(scale(from, Math.cos(maxAngle)), scale(tangent, Math.sin(maxAngle))))
}

export function setFlightMode(flight:State,mode:Mode){
  if(mode===flight.config.mode)return
  if(flight.config.mode==='Autopilot'&&mode!=='Autopilot' && flight.status!=='ready' && flight.status!=='countdown'){
    const ramp=flight.kind==='stack'?clamp(flight.ignitionTime/2.4,.001,1):1
    flight.command.throttle=clamp(flight.throttle/ramp,0,1)
    flight.manualEngines=flight.engineCount||undefined
  }
  flight.config.mode=mode
}

export function stepFlight(flight: State, dt = stepSeconds) {
  if (flight.status === 'ready' || flight.status === 'impact') return
  flight.elapsed += dt
  const frame = siteFrame(flight.elapsed)

  if (flight.status === 'countdown') {
    flight.position = frame.pad
    flight.velocity = groundVelocity(flight.position)
    flight.forward = frame.up
    flight.guidance = frame.up
    flight.countdown = Math.max(0, flight.countdown - dt)
    if (flight.countdown <= 1e-8) flight.status = 'ignition'
    return
  }

  const onMount = flight.status === 'ignition'
  flight.ignitionTime += dt
  if (onMount) {
    flight.position = frame.pad
    flight.velocity = groundVelocity(frame.pad)
  } else {
    flight.flightTime += dt
  }

  const altitude = norm(flight.position) - earth.radius
  const localUp = unit(flight.position)
  const localEast = unit(cross([0, 0, 1], localUp))
  const localNorth = cross(localUp, localEast)
  const airRelative = minus(flight.velocity, groundVelocity(flight.position))
  const speed = norm(airRelative)
  flight.q = .5 * atmosphere(altitude) * speed ** 2
  flight.peakQ = Math.max(flight.q, flight.peakQ)
  if (!flight.maxQ && flight.peakQ > 2_000 && flight.q < flight.peakQ * .98) {
    flight.maxQ=true
    if(flight.events)flight.events['Max Q']=flight.flightTime
  }

  const oceanAutopilot=flight.config.earthDestination==='Indian Ocean'&&flight.config.mode==='Autopilot'
  const pitchProgress=clamp((flight.flightTime-60)/65,0,1)
  const extraTilt=flight.config.mode==='Autopilot'?34*pitchProgress*pitchProgress*(3-2*pitchProgress):0
  const tilt=rad(clamp((altitude-320)/1700+extraTilt,0,flight.config.mode==='Autopilot'?78:66))
  const eastHeading = flight.config.inclination === undefined ? 1 : clamp(Math.cos(rad(flight.config.inclination)) / Math.cos(starbase.latitude), -.99999, 1)
  const bearing=plus(scale(localEast,eastHeading),scale(localNorth,(flight.config.southbound?-1:1)*Math.sqrt(Math.max(0,1-eastHeading**2))))
  flight.guidance = plus(scale(localUp, Math.cos(tilt)), scale(bearing, Math.sin(tilt)))
  flight.recommended = clamp(1 - (flight.q - 19_000) / 33_000, .60, 1)
  const { pitch, yaw, roll, throttle } = flight.command
  if (onMount) {
    flight.forward = frame.up
  } else if (flight.config.mode === 'Autopilot') {
    flight.forward = turnTowards(flight.forward, flight.guidance, attitudeRate * dt)
    flight.roll *= Math.exp(-dt * 2)
  } else {
    const tilted = plus(scale(localEast, pitch), scale(localNorth, yaw))
    const correction = minus(tilted, scale(flight.forward, dot(tilted, flight.forward)))
    flight.forward = unit(plus(flight.forward, scale(correction, attitudeRate * dt)))
    flight.roll += roll * attitudeRate * dt
    if (flight.config.mode === 'Assisted' && !pitch && !yaw) {
      flight.forward = turnTowards(flight.forward, flight.guidance, attitudeRate * .28 * dt)
    }
  }

  const requested = flight.hotStage ? .7 : flight.config.mode === 'Autopilot' ? flight.recommended : throttle
  const nominal = requested > 0 && flight.fuel > 0 ? clamp(requested, vehicle.minThrottle, 1) : 0
  const ramp = clamp(flight.ignitionTime / 2.4, 0, 1)
  const upperFuel = flight.shipFuel ?? vehicle.ship.propellant
  const upperExhaustSpeed = vehicle.ship.isp * standardGravity
  const upperThrust = Math.min(vehicle.ship.engineThrust * vehicle.ship.engines * hotStageShipThrottle(flight),
    upperFuel * upperExhaustSpeed / dt)
  const mass = flight.fuel + stackDryMass - (vehicle.ship.propellant-upperFuel)

  let boosterEngines=flight.hotStage?3:vehicle.booster.engines
  let requestedThrust=boosterEngines*vehicle.booster.engineThrust*nominal*ramp
  if(flight.config.mode==='Autopilot'&&(flight.hotStage!==undefined||oceanAutopilot&&flight.flightTime>55)){
    const along=unit(airRelative)
    const projection=Math.max(.2,dot(flight.forward,along))
    const loss=-dot(gravity(flight.position),along)
    const drag=flight.q*vehicle.dragArea
    if(flight.hotStage===undefined){
      // Hold a steady ascent acceleration as the booster burns off mass.
      requestedThrust=Math.min(requestedThrust,(mass*(13+loss)+drag)/projection)
    }else{
      // Blend out the intermediate engine ring as Starship builds thrust.
      const need=mass*(.35+loss)+drag
      requestedThrust=clamp(need/projection-upperThrust,requestedThrust,13*vehicle.booster.engineThrust)
      boosterEngines=requestedThrust>3*vehicle.booster.engineThrust?13:3
    }
  }
  const thrust = Math.min(requestedThrust,flight.fuel * vehicle.booster.isp * standardGravity / dt)
  flight.shipFuel = Math.max(0, upperFuel - upperThrust * dt / upperExhaustSpeed)
  flight.throttle = thrust/(boosterEngines*vehicle.booster.engineThrust)
  flight.flow = thrust / (vehicle.booster.isp * standardGravity)
  flight.engineCount = thrust > 0 ? boosterEngines : 0
  flight.activeEngines=flight.hotStage&&thrust>0?Array.from({length:boosterEngines},(_,i)=>vehicle.booster.engines-boosterEngines+i):undefined
  flight.fuel = Math.max(0, flight.fuel - flight.flow * dt)

  const drag = scale(unit(airRelative), -flight.q * vehicle.dragArea)
  const specificForce = scale(plus(scale(flight.forward, thrust+upperThrust), drag), 1 / mass)
  flight.gLoad = norm(specificForce) / standardGravity
  const acceleration = plus(gravity(flight.position), specificForce)

  if (onMount && dot(acceleration, localUp) <= 0) return
  flight.velocity = plus(flight.velocity, scale(acceleration, dt))
  if(onMount){
    flight.position=plus(frame.pad,scale(localUp,dot(acceleration,localUp)*dt*dt))
    if(flight.events)flight.events.Liftoff=0
  }else flight.position = plus(flight.position, scale(flight.velocity, dt))
  flight.status = flight.fuel <= 0 ? 'cutoff' : 'flight'

  if (norm(flight.position) < earth.radius) {
    flight.position = scale(unit(flight.position), earth.radius)
    flight.velocity = groundVelocity(flight.position)
    flight.status = 'impact'
    flight.throttle = flight.flow = flight.engineCount = 0
  }
}

export function telemetry(flight: State, body = earth) {
  const up = unit(flight.position)
  const east = unit(cross([0, 0, 1], up))
  const north = cross(up, east)
  const velocity = minus(flight.velocity, cross([0, 0, body.rotation], flight.position))
  const vertical = dot(velocity, up)
  return {
    altitude: Math.max(0, norm(flight.position) - body.radius - (flight.kind === 'stack' || !flight.kind ? launchMount : 0)),
    speed: norm(velocity),
    inertial: norm(flight.velocity),
    vertical,
    horizontal: norm(minus(velocity, scale(up, vertical))),
    pitch: 90 - Math.acos(clamp(dot(flight.forward, up), -1, 1)) * 180 / Math.PI,
    heading: (Math.atan2(dot(flight.forward, east), dot(flight.forward, north)) * 180 / Math.PI + 360) % 360,
    targetPitch: 90 - Math.acos(clamp(dot(flight.guidance, up), -1, 1)) * 180 / Math.PI,
    guidanceError: Math.acos(clamp(dot(flight.forward, flight.guidance), -1, 1)) * 180 / Math.PI,
  }
}
