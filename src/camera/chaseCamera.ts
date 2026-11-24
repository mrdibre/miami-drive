import { PerspectiveCamera, Quaternion, Vector3 } from 'three/webgpu';
import { activeGamepad } from '../core/gamepad';

interface CarPose {
  position: Vector3;
  quaternion: Quaternion;
  speedMs: number;
  yawRate: number;
}

const BASE_DISTANCE = 6;
const MAX_DISTANCE = 9;
const DISTANCE_PER_MS = 0.05;
const HEIGHT = 2.2;
const LOOK_HEIGHT = 1;
const LOOK_AHEAD = 3;
const SMOOTHING_RATE = 6;
const IDLE_SECONDS = 1.5;
const RETURN_RATE = 3;
const DRAG_RADIANS_PER_PIXEL = 0.005;
const STICK_RADIANS_PER_SECOND = 2;
const STICK_DEADZONE = 0.15;
const STICK_AXIS = 2;
const TURN_LOOK_METERS_PER_RAD_S = 4;
const MAX_TURN_LOOK = 3;
const TURN_LOOK_RATE = 3;

const UP = new Vector3(0, 1, 0);

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

function chaseTarget(car: CarPose, orbitYaw: number, turnLook: number): { position: Vector3; lookAt: Vector3 } {
  const forward = new Vector3(0, 0, -1).applyQuaternion(car.quaternion);
  forward.y = 0;
  forward.normalize();

  const distance = Math.min(BASE_DISTANCE + car.speedMs * DISTANCE_PER_MS, MAX_DISTANCE);
  const offset = forward.clone().multiplyScalar(-distance).applyAxisAngle(UP, orbitYaw);
  const position = car.position.clone().add(offset);
  position.y += HEIGHT;

  const left = new Vector3().crossVectors(UP, forward);
  const lookAt = car.position
    .clone()
    .add(new Vector3(0, LOOK_HEIGHT, 0))
    .addScaledVector(forward, LOOK_AHEAD)
    .addScaledVector(left, turnLook);
  return { position, lookAt };
}

export function createChaseCamera(
  camera: PerspectiveCamera,
  dom: HTMLElement,
  minHeight: number | null,
): { update(car: CarPose, dt: number): void; snap(): void } {
  let orbitYaw = 0;
  let turnLook = 0;
  let idleSeconds = IDLE_SECONDS;
  let dragging = false;
  let initialised = false;
  const smoothedLookAt = new Vector3();

  dom.addEventListener('pointerdown', (event) => {
    dragging = true;
    dom.setPointerCapture(event.pointerId);
  });
  dom.addEventListener('pointerup', () => {
    dragging = false;
  });
  dom.addEventListener('pointercancel', () => {
    dragging = false;
  });
  dom.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    orbitYaw = wrapAngle(orbitYaw - event.movementX * DRAG_RADIANS_PER_PIXEL);
    idleSeconds = 0;
  });

  function readStick(): number {
    const axis = activeGamepad(navigator)?.axes[STICK_AXIS] ?? 0;
    return Number.isFinite(axis) && Math.abs(axis) > STICK_DEADZONE ? axis : 0;
  }

  function update(car: CarPose, dt: number): void {
    const stick = readStick();
    if (stick !== 0) {
      orbitYaw = wrapAngle(orbitYaw - stick * STICK_RADIANS_PER_SECOND * dt);
      idleSeconds = 0;
    }
    if (!dragging && stick === 0) {
      idleSeconds += dt;
      if (idleSeconds > IDLE_SECONDS) orbitYaw *= Math.exp(-RETURN_RATE * dt);
    }

    const turnLookTarget = Math.max(-MAX_TURN_LOOK, Math.min(MAX_TURN_LOOK, car.yawRate * TURN_LOOK_METERS_PER_RAD_S));
    turnLook += (turnLookTarget - turnLook) * (1 - Math.exp(-TURN_LOOK_RATE * dt));

    const target = chaseTarget(car, orbitYaw, turnLook);
    if (!initialised) {
      camera.position.copy(target.position);
      smoothedLookAt.copy(target.lookAt);
      initialised = true;
    } else {
      const factor = 1 - Math.exp(-SMOOTHING_RATE * dt);
      camera.position.lerp(target.position, factor);
      smoothedLookAt.lerp(target.lookAt, factor);
    }
    if (minHeight !== null) camera.position.y = Math.max(camera.position.y, minHeight);
    camera.lookAt(smoothedLookAt);
  }

  return {
    update,
    snap() {
      initialised = false;
    },
  };
}
