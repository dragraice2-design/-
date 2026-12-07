/* Физическая модель спирального перехода (плоская двухтельная задача, RK4).
   Не зависит от DOM: можно запускать и в браузере, и в Node.js. */
(function (global) {
  "use strict";

  const MU = 3.986004418e14;
  const EARTH_RADIUS = 6_371_000;
  const G0 = 9.80665;

  /* ================= Физика ================= */
  function orbitalElements(state) {
    const [x, y, vx, vy] = state;
    const radius = Math.hypot(x, y);
    const speed2 = vx * vx + vy * vy;
    const energy = speed2 / 2 - MU / radius;
    const radialVelocity = x * vx + y * vy;
    const ex = ((speed2 - MU / radius) * x - radialVelocity * vx) / MU;
    const ey = ((speed2 - MU / radius) * y - radialVelocity * vy) / MU;
    const eccentricity = Math.hypot(ex, ey);
    const semiMajor = energy < 0 ? -MU / (2 * energy) : Infinity;
    return {
      altitudeKm: (radius - EARTH_RADIUS) / 1000,
      meanAltitudeKm: Number.isFinite(semiMajor) ? (semiMajor - EARTH_RADIUS) / 1000 : Infinity,
      speedKms: Math.sqrt(speed2) / 1000,
      eccentricity,
      periapsisKm: Number.isFinite(semiMajor) ? (semiMajor * (1 - eccentricity) - EARTH_RADIUS) / 1000 : -Infinity,
      apoapsisKm: Number.isFinite(semiMajor) ? (semiMajor * (1 + eccentricity) - EARTH_RADIUS) / 1000 : Infinity
    };
  }

  function derivative(state, mass, thrustN, angle, thrustFactor) {
    const [x, y, vx, vy] = state;
    const radius = Math.hypot(x, y);
    const gravity = -MU / (radius * radius * radius);
    const radialX = x / radius, radialY = y / radius;
    const tangentialX = -radialY, tangentialY = radialX;
    const a = thrustFactor * thrustN / mass;
    const dx = Math.cos(angle) * tangentialX + Math.sin(angle) * radialX;
    const dy = Math.cos(angle) * tangentialY + Math.sin(angle) * radialY;
    return [vx, vy, gravity * x + a * dx, gravity * y + a * dy];
  }

  function rk4Step(state, dt, mass, thrustN, angle, thrustFactor) {
    const add = (base, delta, factor) => base.map((v, i) => v + delta[i] * factor);
    const k1 = derivative(state, mass, thrustN, angle, thrustFactor);
    const k2 = derivative(add(state, k1, dt / 2), mass, thrustN, angle, thrustFactor);
    const k3 = derivative(add(state, k2, dt / 2), mass, thrustN, angle, thrustFactor);
    const k4 = derivative(add(state, k3, dt), mass, thrustN, angle, thrustFactor);
    return state.map((v, i) => v + dt * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]) / 6);
  }

  function simulateMission(config) {
    const initialRadius = EARTH_RADIUS + config.initialAltitude * 1000;
    let state = [initialRadius, 0, 0, Math.sqrt(MU / initialRadius)];
    let fuel = config.propellant;
    let time = 0;
    let reason = "time";
    let targetCrossed = false;
    let targetTime = null;
    let fuelAtTarget = null;
    const thrustN = config.thrust / 1000;
    const angle = config.thrustAngle * Math.PI / 180;
    const massFlow = thrustN / (config.isp * G0);
    const totalTime = config.durationDays * 86400;
    const steps = Math.min(120000, Math.max(2500, Math.ceil(totalTime / 10)));
    const dt = totalTime / steps;
    const captureEvery = Math.max(1, Math.floor(steps / 5000));
    const records = [];

    function capture(elements) {
      const radius = Math.hypot(state[0], state[1]);
      const radialX = state[0] / radius, radialY = state[1] / radius;
      records.push({
        t: time, x: state[0], y: state[1], fuel,
        directionX: Math.cos(angle) * -radialY + Math.sin(angle) * radialX,
        directionY: Math.cos(angle) * radialX + Math.sin(angle) * radialY,
        ...elements
      });
    }

    capture(orbitalElements(state));
    for (let step = 1; step <= steps; step += 1) {
      const requestedFuel = massFlow * dt;
      const burned = Math.min(fuel, requestedFuel);
      const thrustFactor = requestedFuel > 0 ? burned / requestedFuel : 0;
      const averageMass = config.dryMass + fuel - burned / 2;
      state = rk4Step(state, dt, averageMass, thrustN, angle, thrustFactor);
      fuel = Math.max(0, fuel - burned);
      time += dt;
      const elements = orbitalElements(state);

      if (!targetCrossed && elements.meanAltitudeKm >= config.targetAltitude) {
        targetCrossed = true; targetTime = time; fuelAtTarget = fuel;
      }
      if (elements.altitudeKm < 80) { reason = "reentry"; capture(elements); break; }
      if (!Number.isFinite(elements.meanAltitudeKm) || Math.hypot(state[0], state[1]) > 1.2e8) { reason = "escape"; capture(elements); break; }
      if (config.autoStop && targetCrossed) { reason = "target"; capture(elements); break; }
      if (step % captureEvery === 0 || step === steps) capture(elements);
    }

    const finalElements = orbitalElements(state);
    if (records[records.length - 1].t !== time) capture(finalElements);
    const toleranceKm = Math.max(10, Math.abs(config.targetAltitude - config.initialAltitude) * 0.03);
    const criteria = {
      target: Math.abs(finalElements.meanAltitudeKm - config.targetAltitude) <= toleranceKm,
      circular: finalElements.eccentricity <= 0.05,
      safe: finalElements.periapsisKm >= 120,
      fuel: fuel > 0.01
    };
    return {
      config, records, reason, targetCrossed, targetTime, fuelAtTarget, final: records[records.length - 1],
      toleranceKm, consumed: config.propellant - fuel, criteria,
      success: Object.values(criteria).every(Boolean)
    };
  }

  const api = { simulateMission, orbitalElements, constants: { MU, EARTH_RADIUS, G0 } };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.SpiralSim = api;
})(typeof window !== "undefined" ? window : globalThis);
