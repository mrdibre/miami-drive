import { PerspectiveCamera, Quaternion, Vector3 } from 'three/webgpu';

interface CarPose {
  position: Vector3;
  quaternion: Quaternion;
  speedMs: number;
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

const UP = new Vector3(0, 1, 0);

export function chaseTarget(car: CarPose, orbitYaw: number): { position: Vector3; lookAt: Vector3 } {
  const forward = new Vector3(0, 0, -1).applyQuaternion(car.quaternion);
  forward.y = 0;
  forward.normalize();

  const distance = Math.min(BASE_DISTANCE + car.speedMs * DISTANCE_PER_MS, MAX_DISTANCE);
  const offset = forward.clone().multiplyScalar(-distance).applyAxisAngle(UP, orbitYaw);
  const position = car.position.clone().add(offset);
  position.y += HEIGHT;

  const lookAt = car.position.clone().add(new Vector3(0, LOOK_HEIGHT, 0)).addScaledVector(forward, LOOK_AHEAD);
  return { position, lookAt };
}

export function createChaseCamera(
  camera: PerspectiveCamera,
  dom: HTMLElement,
): { update(car: CarPose, dt: number): void } {
  let orbitYaw = 0;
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
    orbitYaw -= event.movementX * DRAG_RADIANS_PER_PIXEL;
    idleSeconds = 0;
  });

  function readStick(): number {
    const axis = navigator.getGamepads()[0]?.axes[STICK_AXIS] ?? 0;
    return Number.isFinite(axis) && Math.abs(axis) > STICK_DEADZONE ? axis : 0;
  }

  function update(car: CarPose, dt: number): void {
    const stick = readStick();
    if (stick !== 0) {
      orbitYaw -= stick * STICK_RADIANS_PER_SECOND * dt;
      idleSeconds = 0;
    }
    if (!dragging && stick === 0) {
      idleSeconds += dt;
      if (idleSeconds > IDLE_SECONDS) orbitYaw *= Math.exp(-RETURN_RATE * dt);
    }

    const target = chaseTarget(car, orbitYaw);
    if (!initialised) {
      camera.position.copy(target.position);
      smoothedLookAt.copy(target.lookAt);
      initialised = true;
    } else {
      const factor = 1 - Math.exp(-SMOOTHING_RATE * dt);
      camera.position.lerp(target.position, factor);
      smoothedLookAt.lerp(target.lookAt, factor);
    }
    camera.lookAt(smoothedLookAt);
  }

  return { update };
}
