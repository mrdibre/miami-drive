import RAPIER from '@dimforge/rapier3d-compat';
import type { DriverInput } from '../core/input';
import { absBrakeTorque, stabilityBrake, tractionControlFactor } from './assists';
import { wheelGeometry, type CarConfig, type WheelGeometry } from './carConfig';
import {
  autoShift,
  clutchOpen,
  driveTorqueAtWheels,
  engineRpm,
  engineTorque,
  resolvePedals,
  splitLsd,
  type DrivetrainState,
} from './drivetrain';
import { maxSteerAngle, smoothSteer } from './steering';
import { antiRollForces, integrateWheelSpin, springForce } from './suspension';
import { slipAngle, slipRatio, tireForces } from './tire';

export interface WheelState {
  compression: number;
  omega: number;
  spinAngle: number;
  steerAngle: number;
  grounded: boolean;
  slipRatio: number;
  slipAngle: number;
  load: number;
}

export interface Vehicle {
  body: RAPIER.RigidBody;
  wheels: WheelState[];
  drivetrain: DrivetrainState;
  cfg: CarConfig;
  step(input: DriverInput, dt: number): void;
  reset(): void;
  speedMs(): number;
  forwardSpeedMs(): number;
  lateralAccel(): number;
  yawRate(): number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const GRAVITY = 9.81;
const HOLD_SPEED = 0.5;
const HOLD_DAMPING = 0.5;
const RESET_PROBE_HEIGHT = 50;
const RESET_CLEARANCE = 1;
// The tire's slip stiffness makes explicit wheel-spin integration diverge at the 60 Hz physics rate, so each step is split.
const WHEEL_SUBSTEPS = 50;

const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const normalize = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a.x, a.y, a.z) || 1));

function rotate(q: RAPIER.Rotation, v: Vec3): Vec3 {
  const u = { x: q.x, y: q.y, z: q.z };
  const t = scale(cross(u, v), 2);
  return add(add(v, scale(t, q.w)), cross(u, t));
}

function yawQuaternion(yaw: number): RAPIER.Rotation {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

function restingOriginHeight(cfg: CarConfig): number {
  const stiffness = (cfg.suspension.stiffness.front + cfg.suspension.stiffness.rear) / 2;
  const staticCompression = (cfg.chassis.mass * GRAVITY) / 4 / stiffness;
  return cfg.suspension.restLength + cfg.wheels.radius - staticCompression - cfg.wheels.mountHeight;
}

export function createVehicle(
  world: RAPIER.World,
  cfg: CarConfig,
  spawn: { position: { x: number; y: number; z: number }; yaw: number },
): Vehicle {
  const { chassis } = cfg;
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawn.position.x, spawn.position.y, spawn.position.z)
      .setRotation(yawQuaternion(spawn.yaw))
      .setAdditionalMassProperties(
        chassis.mass,
        { x: 0, y: chassis.centerOfMassHeight - restingOriginHeight(cfg), z: 0 },
        chassis.inertia,
        { x: 0, y: 0, z: 0, w: 1 },
      ),
  );
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(chassis.halfExtents.x, chassis.halfExtents.y, chassis.halfExtents.z).setDensity(0),
    body,
  );

  const wheels: WheelState[] = wheelGeometry(cfg.wheels).map(() => ({
    compression: 0,
    omega: 0,
    spinAngle: 0,
    steerAngle: 0,
    grounded: false,
    slipRatio: 0,
    slipAngle: 0,
    load: 0,
  }));
  const drivetrain: DrivetrainState = { gear: 1, rpm: cfg.engine.idleRpm };
  let smoothedSteer = 0;
  let velocityBeforeStep: Vec3 = { x: 0, y: 0, z: 0 };
  let lastDt = 1 / 60;

  const axis = (local: Vec3) => rotate(body.rotation(), local);
  const forward = () => axis({ x: 0, y: 0, z: -1 });
  const speedMs = () => {
    const v = body.linvel();
    return Math.hypot(v.x, v.y, v.z);
  };
  const forwardSpeedMs = () => dot(body.linvel(), forward());
  const yawRate = () => dot(body.angvel(), axis({ x: 0, y: 1, z: 0 }));
  const lateralAccelFromVelocityChange = () => {
    const v = body.linvel();
    const dv = { x: v.x - velocityBeforeStep.x, y: v.y - velocityBeforeStep.y, z: v.z - velocityBeforeStep.z };
    return dot(scale(dv, 1 / lastDt), axis({ x: 1, y: 0, z: 0 }));
  };

  function step(input: DriverInput, dt: number): void {
    // Rapier keeps user forces and torques across steps; addForceAtPoint feeds both, so both must be cleared.
    body.resetForces(true);
    body.resetTorques(true);
    velocityBeforeStep = { ...body.linvel() };
    lastDt = dt;

    const geometry = wheelGeometry(cfg.wheels);
    const pedals = resolvePedals(input, forwardSpeedMs(), drivetrain.gear);
    drivetrain.gear = pedals.gear;
    const speed = speedMs();
    smoothedSteer = smoothSteer(smoothedSteer, input.steer, dt, cfg.steering);
    const steerAngle = -smoothedSteer * maxSteerAngle(speed, cfg.steering);

    const position = body.translation();
    const rotation = body.rotation();
    const down = axis({ x: 0, y: -1, z: 0 });
    const contacts = geometry.map((g, i) => {
      const wheel = wheels[i];
      wheel.steerAngle = g.steered ? steerAngle : 0;
      const origin = add(position, rotate(rotation, { x: g.x, y: cfg.wheels.mountHeight, z: g.z }));
      const reach = cfg.suspension.restLength + cfg.wheels.radius;
      const hit = world.castRayAndGetNormal(new RAPIER.Ray(origin, down), reach, true, undefined, undefined, undefined, body);
      const previousCompression = wheel.compression;
      if (!hit) {
        wheel.grounded = false;
        wheel.compression = 0;
        return null;
      }
      wheel.grounded = true;
      wheel.compression = Math.min(cfg.suspension.travel, reach - hit.timeOfImpact);
      return {
        point: add(origin, scale(down, hit.timeOfImpact)),
        normal: hit.normal,
        compressionVelocity: (wheel.compression - previousCompression) / dt,
      };
    });

    const loads = geometry.map((g, i) => {
      const contact = contacts[i];
      if (!contact) return 0;
      const front = g.steered;
      return springForce(wheels[i].compression, contact.compressionVelocity, {
        stiffness: front ? cfg.suspension.stiffness.front : cfg.suspension.stiffness.rear,
        damping: front ? cfg.suspension.damping.front : cfg.suspension.damping.rear,
      });
    });
    const frontRoll = antiRollForces(wheels[0].compression, wheels[1].compression, cfg.suspension.antiRoll.front);
    const rearRoll = antiRollForces(wheels[2].compression, wheels[3].compression, cfg.suspension.antiRoll.rear);
    const rollForces = [frontRoll.left, frontRoll.right, rearRoll.left, rearRoll.right];
    geometry.forEach((_, i) => {
      const contact = contacts[i];
      wheels[i].load = contact ? Math.max(0, loads[i] + rollForces[i]) : 0;
      if (contact) body.addForceAtPoint(scale(contact.normal, wheels[i].load), contact.point, true);
    });

    const frames = geometry.map((_, i) => {
      const contact = contacts[i];
      if (!contact) return null;
      const n = contact.normal;
      const steered = rotate(rotation, { x: -Math.sin(wheels[i].steerAngle), y: 0, z: -Math.cos(wheels[i].steerAngle) });
      const wheelForward = normalize(add(steered, scale(n, -dot(steered, n))));
      const wheelRight = cross(wheelForward, n);
      const v = body.velocityAtPoint(contact.point);
      return { wheelForward, wheelRight, vLong: dot(v, wheelForward), vLat: dot(v, wheelRight) };
    });

    const holding = speed < HOLD_SPEED && pedals.throttle === 0;
    const rearOmega = (wheels[2].omega + wheels[3].omega) / 2;
    drivetrain.rpm = engineRpm(rearOmega, drivetrain.gear, pedals.throttle, cfg);
    const direction = drivetrain.gear === -1 ? -1 : 1;
    const drivenSlip = Math.max(wheels[2].slipRatio * direction, wheels[3].slipRatio * direction);
    const engineNm = clutchOpen(rearOmega, drivetrain.gear, pedals.throttle, cfg)
      ? 0
      : engineTorque(drivetrain.rpm, pedals.throttle, cfg.engine) * tractionControlFactor(drivenSlip, cfg.assists);
    const totalDrive = holding ? 0 : driveTorqueAtWheels(engineNm, drivetrain.gear, cfg.gearbox);
    const split = splitLsd(totalDrive, wheels[2].omega, wheels[3].omega, cfg.differential);
    const driveTorques = [0, 0, split.left, split.right];

    const esc = stabilityBrake(
      { speedMs: speed, steerAngle, yawRate: yawRate(), wheelbase: cfg.wheels.wheelbase, mu: cfg.tire.mu },
      cfg.assists,
    );
    const baseBrakes = geometry.map((g) => brakeTorque(g, pedals.brake, input.handbrake, esc));

    const subDt = dt / WHEEL_SUBSTEPS;
    const forceSums = geometry.map(() => ({ fx: 0, fy: 0 }));
    for (let s = 0; s < WHEEL_SUBSTEPS; s++) {
      geometry.forEach((_, i) => {
        const wheel = wheels[i];
        const frame = frames[i];
        let fx = 0;
        if (frame) {
          wheel.slipRatio = slipRatio(wheel.omega * cfg.wheels.radius, frame.vLong, cfg.tire.lowSpeed);
          wheel.slipAngle = slipAngle(frame.vLong, frame.vLat, cfg.tire.lowSpeed);
          const force = tireForces({ slipRatio: wheel.slipRatio, slipAngle: wheel.slipAngle, load: wheel.load }, cfg.tire);
          fx = force.fx;
          forceSums[i].fx += force.fx;
          forceSums[i].fy += force.fy;
        }
        const travelSlip = !frame ? 0 : frame.vLong < 0 ? -wheel.slipRatio : wheel.slipRatio;
        wheel.omega = integrateWheelSpin(wheel.omega, {
          driveTorque: driveTorques[i],
          brakeTorque: absBrakeTorque(baseBrakes[i], travelSlip, cfg.assists),
          tireFx: fx,
          radius: cfg.wheels.radius,
          inertia: cfg.wheels.inertia,
          dt: subDt,
        });
      });
    }

    geometry.forEach((_, i) => {
      const contact = contacts[i];
      const frame = frames[i];
      const wheel = wheels[i];
      if (contact && frame) {
        let fx = forceSums[i].fx / WHEEL_SUBSTEPS;
        let fy = forceSums[i].fy / WHEEL_SUBSTEPS;
        if (holding) {
          const damping = (cfg.chassis.mass / 4 / dt) * HOLD_DAMPING;
          wheel.omega = frame.vLong / cfg.wheels.radius;
          // With ω locked to ground speed the tire has no longitudinal slip, so without this a parked car rolls on forever.
          fx -= frame.vLong * damping;
          fy -= frame.vLat * damping;
        }
        body.addForceAtPoint(add(scale(frame.wheelForward, fx), scale(frame.wheelRight, fy)), contact.point, true);
      }
      wheel.spinAngle = (wheel.spinAngle + wheel.omega * dt) % (2 * Math.PI);
    });

    drivetrain.gear = autoShift(drivetrain, cfg.gearbox);
  }

  function brakeTorque(
    g: WheelGeometry,
    brake: number,
    handbrake: boolean,
    esc: ReturnType<typeof stabilityBrake>,
  ): number {
    const pedal = brake * (g.steered ? cfg.brakes.maxTorque.front : cfg.brakes.maxTorque.rear);
    const stability = esc.wheel === g.id ? esc.torque : 0;
    const hand = handbrake && !g.steered ? cfg.brakes.handbrakeTorque : 0;
    return pedal + stability + hand;
  }

  function reset(): void {
    const { x, y, z } = body.translation();
    const hit = world.castRay(
      new RAPIER.Ray({ x, y: y + RESET_PROBE_HEIGHT, z }, { x: 0, y: -1, z: 0 }),
      Number.POSITIVE_INFINITY,
      true,
      undefined,
      undefined,
      undefined,
      body,
    );
    const groundY = hit ? y + RESET_PROBE_HEIGHT - hit.timeOfImpact : y;
    const f = forward();
    body.setTranslation({ x, y: groundY + RESET_CLEARANCE, z }, true);
    body.setRotation(yawQuaternion(Math.atan2(-f.x, -f.z)), true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    velocityBeforeStep = { x: 0, y: 0, z: 0 };
    for (const wheel of wheels) {
      wheel.omega = 0;
      wheel.compression = 0;
    }
  }

  reset();

  return {
    body,
    wheels,
    drivetrain,
    cfg,
    step,
    reset,
    speedMs,
    forwardSpeedMs,
    lateralAccel: lateralAccelFromVelocityChange,
    yawRate,
  };
}
