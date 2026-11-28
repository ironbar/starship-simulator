import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  atmosphere, createFlight, dot, earth, gravity, groundVelocity, norm, siteFrame, skipCountdown,
  start, stepFlight, stepSeconds, telemetry, vehicle, type State,
} from '../src/physics'

function run(flight: State, seconds: number, dt = stepSeconds) {
  for (let step = 0; step < Math.round(seconds / dt); step++) stepFlight(flight, dt)
}
const newFlight = (mode: State['config']['mode'] = 'Autopilot') => createFlight({ mode, target: 200 })
const ignitionFlight = (mode: State['config']['mode'] = 'Autopilot') => {
  const flight = newFlight(mode)
  start(flight)
  skipCountdown(flight)
  return flight
}

test('Starbase basis is orthonormal and rotates with the atmosphere', () => {
  const t = 600
  const frame = siteFrame(t)
  assert.ok(Math.abs(dot(frame.up, frame.east)) < 1e-12)
  assert.ok(Math.abs(dot(frame.north, frame.east)) < 1e-12)
  assert.ok(Math.abs(dot(frame.north, frame.up)) < 1e-12)
  assert.ok(Math.abs(norm(frame.up) - 1) < 1e-12)
  const v = groundVelocity(frame.pad)
  assert.ok(Math.abs(dot(v, frame.east) - norm(v)) < 1e-12)
  assert.ok(norm(v) > 400 && norm(v) < 450)
  assert.equal(telemetry(newFlight()).speed, 0)
})

test('gravity is central and atmosphere thins with altitude', () => {
  const p = siteFrame(0).pad
  const g = gravity(p)
  assert.ok(dot(g, p) < 0)
  assert.ok(Math.abs(norm(g) - earth.mu / norm(p) ** 2) < 1e-12)
  assert.ok(atmosphere(20000) < atmosphere(10000))
})

test('countdown keeps the stack fixed at the pad, without propellant use', () => {
  const state = newFlight()
  start(state)
  run(state, 4)
  assert.equal(state.status, 'countdown')
  assert.ok(Math.abs(state.countdown - 6) < 1e-9)
  assert.equal(state.fuel, vehicle.booster.propellant)
  assert.equal(state.flightTime, 0)
  assert.ok(telemetry(state).altitude < 1e-6)
})

test('skipping preparation enters ignition and thrust must exceed weight to lift off', () => {
  const state = ignitionFlight()
  stepFlight(state)
  assert.equal(state.status, 'ignition')
  run(state, .5)
  assert.equal(state.status, 'ignition')
  assert.ok(telemetry(state).altitude < 1e-6)
  run(state, 5)
  assert.equal(state.status, 'flight')
  assert.equal(state.engineCount, 33)
  assert.ok(telemetry(state).altitude > 10)
})

test('ignition and ascent consume exactly the integrated propellant flow', () => {
  const state = ignitionFlight()
  let used = 0
  for (let i=0;i<600;i++) {
    stepFlight(state)
    used += state.flow * stepSeconds
  }
  assert.ok(Math.abs((vehicle.booster.propellant - state.fuel) - used) < 1e-6)
  assert.ok(telemetry(state).speed > 30)
})

test('throttle below the required thrust holds the stack on the launch mount', () => {
  const state = ignitionFlight('Manual')
  state.command.throttle = .45
  run(state, 15)
  assert.equal(state.status, 'ignition')
  assert.equal(state.flightTime, 0)
  assert.ok(telemetry(state).altitude < 1e-6)
  state.command.throttle = 0
  run(state, 1)
  assert.equal(state.engineCount, 0)
  assert.equal(state.flow, 0)
})

test('manual commands steer, roll, shut down, and reignite the stack', () => {
  const state = ignitionFlight('Manual')
  run(state, 8)
  state.command.pitch = 1
  state.command.roll = 1
  run(state, 1)
  assert.ok(telemetry(state).pitch < 82)
  assert.ok(state.roll > .2)
  state.command.pitch = state.command.roll = 0
  state.command.throttle = 0
  run(state, 1)
  assert.equal(state.engineCount, 0)
  state.command.throttle = .9
  run(state, 1)
  assert.equal(state.engineCount, 33)
  assert.equal(state.throttle, .9)
})

test('nominal autopilot measures Max Q and coasts after fuel depletion', () => {
  const state = ignitionFlight()
  run(state, 110)
  assert.ok(telemetry(state).altitude > 10_000)
  assert.ok(state.maxQ)
  assert.ok(state.q < state.peakQ)
  run(state, 90)
  assert.equal(state.status, 'cutoff')
  assert.equal(state.fuel, 0)
  assert.equal(state.engineCount, 0)
  assert.ok(telemetry(state).altitude > 40_000)
})

test('halving the integrator step converges during powered flight', () => {
  const normal = ignitionFlight()
  const fine = ignitionFlight()
  run(normal, 65)
  run(fine, 65, stepSeconds / 2)
  assert.ok(Math.abs(telemetry(normal).altitude / telemetry(fine).altitude - 1) < .002)
  assert.ok(Math.abs(telemetry(normal).speed / telemetry(fine).speed - 1) < .002)
  assert.ok(Math.abs(normal.fuel / fine.fuel - 1) < .002)
})

test('an early cutoff can lead to surface contact and never falls below terrain', () => {
  const state = ignitionFlight('Manual')
  run(state, 8)
  state.command.throttle = 0
  run(state, 90)
  assert.equal(state.status, 'impact')
  assert.ok(Math.abs(norm(state.position) - earth.radius) < 1e-7)
  assert.ok(telemetry(state).speed < 1e-7)
})
