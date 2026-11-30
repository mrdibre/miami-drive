import RAPIER from '@dimforge/rapier3d-compat';
import type { DriverInput } from '../../../shared/input/input';
import { CAR_COLLISION_GROUPS, GROUP_CAR, GROUP_WORLD, queryGroups } from '../../../shared/physics/collisionGroups';
import { PHYSICS_STEP_SECONDS } from '../../../shared/physics/physicsWorld';
import { absBrakeTorque, stabilityBrake, tractionControlFactor } from './assists';
import { createBuoyancy } from './buoyancy';
import { createDamageState, powerScale, repairDamage, type DamageState } from './damage';
import { wheelGeometry, type CarConfig, type WheelGeometry, type WheelId } from '../config';
import {
  autoShift,
  clutchTorque,
  driveTorqueAtWheels,
  engineRpm,
  resolvePedals,
  splitLsd,
  wantsDirectionChange,
  type DrivetrainState,
} from './drivetrain';
import { maxSteerAngle, smoothSteer } from './steering';
import { antiRollForces, integrateWheelSpin, springForce } from './suspension';
import { slipAngle, slipRatio, tireForces } from './tire';
import { add, cross, dot, normalize, rotate, scale, type Vec3 } from '../../../shared/physics/vec3';

interface WheelState {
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
  damage: DamageState;
  step(input: DriverInput, dt: number): void;
  reset(): void;
  repair(): void;
  placeAt(x: number, z: number, yaw: number): void;
  setEnabled(on: boolean): void;
  heading(): number;
  applyMassProperties(): void;
  speedMs(): number;
  lateralAccel(): number;
  yawRate(): number;
}

const GRAVITY = 9.81;
const HOLD_SPEED = 0.5;
const HOLD_DAMPING = 0.5;
const NO_STABILITY_BRAKE = { wheel: null, torque: 0 };
const RESET_PROBE_HEIGHT = 50;
const RESET_CLEARANCE = 1;
const RESET_FALLBACK_HEIGHT = 1;
const ROLLING_FADE_SPEED = 0.3;
// The tire's slip stiffness makes explicit wheel-spin integration diverge at the 60 Hz physics rate, so each step is split.
const WHEEL_SUBSTEPS = 50;
const GROUND_QUERY_GROUPS = queryGroups(GROUP_WORLD | GROUP_CAR);

const isFrontAxle = (g: WheelGeometry) => g.z < 0;

function axlePairs(geometry: readonly WheelGeometry[]) {
  const pair = (front: boolean) => {
    const [left, right] = geometry
      .map((g, i) => ({ g, i }))
      .filter(({ g }) => isFrontAxle(g) === front)
      .sort((a, b) => a.g.x - b.g.x)
      .map(({ i }) => i);
    return { left, right };
  };
  return { front: pair(true), rear: pair(false) };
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
  waterLevel: number | null = null,
): Vehicle {
  const { halfExtents } = cfg.chassis;
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawn.position.x, spawn.position.y, spawn.position.z)
      .setRotation(yawQuaternion(spawn.yaw)),
  );
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z).setDensity(0).setCollisionGroups(CAR_COLLISION_GROUPS),
    body,
  );

  function applyMassProperties(): void {
    const { chassis } = cfg;
    body.setAdditionalMassProperties(
      chassis.mass,
      { x: 0, y: chassis.centerOfMassHeight - restingOriginHeight(cfg), z: 0 },
      chassis.inertia,
      { x: 0, y: 0, z: 0, w: 1 },
      true,
    );
  }
  applyMassProperties();
  const buoyancy = waterLevel === null ? null : createBuoyancy(body, cfg, waterLevel);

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
  const damage = createDamageState();
  const misfireGap = () => cfg.damage.misfireGap.min + Math.random() * (cfg.damage.misfireGap.max - cfg.damage.misfireGap.min);
  let misfireCountdown = misfireGap();
  let smoothedSteer = 0;
  let directionChangeSeconds = 0;
  let velocityBeforeStep: Vec3 = { x: 0, y: 0, z: 0 };
  let lastDt = PHYSICS_STEP_SECONDS;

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

  function toeOf(id: WheelId): number {
    if (id === 'FL') return damage.toe.left;
    if (id === 'FR') return damage.toe.right;
    return 0;
  }

  function drivePower(dt: number): number {
    const { minPower, misfireBelow, misfireSeconds } = cfg.damage;
    const power = powerScale(damage, minPower);
    if (damage.misfireSeconds > 0) {
      damage.misfireSeconds = Math.max(0, damage.misfireSeconds - dt);
    } else if (power > 0 && damage.condition < misfireBelow) {
      misfireCountdown -= dt;
      if (misfireCountdown <= 0) {
        damage.misfireSeconds = misfireSeconds;
        misfireCountdown = misfireGap();
      }
    }
    return damage.misfireSeconds > 0 ? 0 : power;
  }

  function step(input: DriverInput, dt: number): void {
    // Rapier keeps user forces and torques across steps; addForceAtPoint feeds both, so both must be cleared.
    body.resetForces(true);
    body.resetTorques(true);
    velocityBeforeStep = { ...body.linvel() };
    lastDt = dt;

    const geometry = wheelGeometry(cfg.wheels);
    const startSpeed = forwardSpeedMs();
    directionChangeSeconds = wantsDirectionChange(input, startSpeed, drivetrain.gear) ? directionChangeSeconds + dt : 0;
    const pedals = resolvePedals(input, startSpeed, drivetrain.gear, directionChangeSeconds >= cfg.gearbox.standstillShiftDelay);
    drivetrain.gear = pedals.gear;
    const speed = speedMs();
    smoothedSteer = input.analogSteer ? input.steer : smoothSteer(smoothedSteer, input.steer, dt, cfg.steering);
    const steerAngle = -smoothedSteer * maxSteerAngle(speed, cfg.steering);

    const position = body.translation();
    const rotation = body.rotation();
    const down = axis({ x: 0, y: -1, z: 0 });
    const contacts = geometry.map((g, i) => {
      const wheel = wheels[i];
      wheel.steerAngle = g.steered ? steerAngle + toeOf(g.id) : 0;
      const origin = add(position, rotate(rotation, { x: g.x, y: cfg.wheels.mountHeight, z: g.z }));
      const reach = cfg.suspension.restLength + cfg.wheels.radius;
      const hit = world.castRayAndGetNormal(
        new RAPIER.Ray(origin, down),
        reach,
        true,
        undefined,
        GROUND_QUERY_GROUPS,
        undefined,
        body,
      );
      const previousCompression = wheel.compression;
      if (!hit) {
        wheel.grounded = false;
        wheel.compression = 0;
        wheel.slipRatio = 0;
        wheel.slipAngle = 0;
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
      const front = isFrontAxle(g);
      return springForce(wheels[i].compression, contact.compressionVelocity, {
        stiffness: front ? cfg.suspension.stiffness.front : cfg.suspension.stiffness.rear,
        damping: front ? cfg.suspension.damping.front : cfg.suspension.damping.rear,
      });
    });
    const axles = axlePairs(geometry);
    const rollForces = geometry.map(() => 0);
    for (const [pair, stiffness] of [
      [axles.front, cfg.suspension.antiRoll.front],
      [axles.rear, cfg.suspension.antiRoll.rear],
    ] as const) {
      const roll = antiRollForces(wheels[pair.left].compression, wheels[pair.right].compression, stiffness);
      rollForces[pair.left] = roll.left;
      rollForces[pair.right] = roll.right;
    }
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
    const driven = wheels.filter((_, i) => geometry[i].driven);
    const drivenOmega = driven.reduce((sum, w) => sum + w.omega, 0) / Math.max(driven.length, 1);
    drivetrain.rpm = engineRpm(drivenOmega, drivetrain.gear, pedals.throttle, cfg);
    const direction = drivetrain.gear === -1 ? -1 : 1;
    const drivenSlip = Math.max(0, ...driven.map((w) => w.slipRatio * direction));
    const engineNm =
      clutchTorque(drivenOmega, drivetrain.gear, drivetrain.rpm, pedals.throttle, cfg) *
      tractionControlFactor(drivenSlip, cfg.assists);
    const power = drivePower(dt);
    const totalDrive = holding ? 0 : driveTorqueAtWheels(engineNm * power, drivetrain.gear, cfg.gearbox);
    const drivenAxles = [axles.front, axles.rear].filter((pair) => geometry[pair.left].driven && geometry[pair.right].driven);
    const driveTorques = geometry.map(() => 0);
    for (const pair of drivenAxles) {
      const split = splitLsd(totalDrive / drivenAxles.length, wheels[pair.left].omega, wheels[pair.right].omega, cfg.differential);
      driveTorques[pair.left] = split.left;
      driveTorques[pair.right] = split.right;
    }

    const forwardSpeed = forwardSpeedMs();
    const esc =
      forwardSpeed > 0 && drivetrain.gear !== -1 && !input.handbrake
        ? stabilityBrake(
            { speedMs: forwardSpeed, steerAngle, yawRate: yawRate(), wheelbase: cfg.wheels.wheelbase, mu: cfg.tire.mu },
            cfg.assists,
          )
        : NO_STABILITY_BRAKE;
    const serviceBrakes = geometry.map((g) => serviceBrakeTorque(g, pedals.brake, esc));
    // The handbrake is a cable on the rear wheels, outside ABS, so it can lock them.
    const handBrakes = geometry.map((g) => (input.handbrake && !isFrontAxle(g) ? cfg.brakes.handbrakeTorque : 0));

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
          brakeTorque: absBrakeTorque(serviceBrakes[i], travelSlip, cfg.assists) + handBrakes[i],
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
          // Near standstill the regularized tire force is too stiff to integrate explicitly and chatters sideways
          // whenever the car isn't axis-aligned, so the hold replaces it rather than adding to it.
          fx = -frame.vLong * damping;
          fy = -frame.vLat * damping;
        }
        fx -= rollingResistance(frame.vLong, wheel.load);
        body.addForceAtPoint(add(scale(frame.wheelForward, fx), scale(frame.wheelRight, fy)), contact.point, true);
      }
      wheel.spinAngle = (wheel.spinAngle + wheel.omega * dt) % (2 * Math.PI);
    });
    body.addForce(aeroDrag(), true);
    buoyancy?.step(dt);

    drivetrain.gear = autoShift(drivetrain, cfg.gearbox);
  }

  function rollingResistance(vLong: number, load: number): number {
    const fade = Math.max(-1, Math.min(1, vLong / ROLLING_FADE_SPEED));
    return fade * cfg.resistance.rollingCoeff * load;
  }

  function aeroDrag(): Vec3 {
    const v = body.linvel();
    const { airDensity, dragArea } = cfg.resistance;
    return scale(v, -0.5 * airDensity * dragArea * Math.hypot(v.x, v.y, v.z));
  }

  function serviceBrakeTorque(g: WheelGeometry, brake: number, esc: { wheel: WheelId | null; torque: number }): number {
    const pedal = brake * (isFrontAxle(g) ? cfg.brakes.maxTorque.front : cfg.brakes.maxTorque.rear);
    return pedal + (esc.wheel === g.id ? esc.torque : 0);
  }

  function placeAt(x: number, z: number, yaw: number): void {
    const probeY = body.translation().y + RESET_PROBE_HEIGHT;
    const hit = world.castRay(
      new RAPIER.Ray({ x, y: probeY, z }, { x: 0, y: -1, z: 0 }),
      Number.POSITIVE_INFINITY,
      true,
      undefined,
      GROUND_QUERY_GROUPS,
      undefined,
      body,
    );
    const y = hit ? probeY - hit.timeOfImpact + RESET_CLEARANCE : RESET_FALLBACK_HEIGHT;
    body.setTranslation({ x, y, z }, true);
    body.setRotation(yawQuaternion(yaw), true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    velocityBeforeStep = { x: 0, y: 0, z: 0 };
    drivetrain.gear = 1;
    smoothedSteer = 0;
    directionChangeSeconds = 0;
    buoyancy?.reset();
    for (const wheel of wheels) {
      wheel.omega = 0;
      wheel.compression = 0;
      wheel.grounded = false;
      wheel.slipRatio = 0;
      wheel.slipAngle = 0;
      wheel.load = 0;
    }
  }

  function heading(): number {
    const f = forward();
    return Math.atan2(-f.x, -f.z);
  }

  function reset(): void {
    const { x, z } = body.translation();
    placeAt(x, z, heading());
  }

  return {
    body,
    wheels,
    drivetrain,
    cfg,
    damage,
    step,
    reset,
    repair() {
      repairDamage(damage);
      misfireCountdown = misfireGap();
    },
    placeAt,
    setEnabled: (on) => body.setEnabled(on),
    heading,
    applyMassProperties,
    speedMs,
    lateralAccel: lateralAccelFromVelocityChange,
    yawRate,
  };
}
