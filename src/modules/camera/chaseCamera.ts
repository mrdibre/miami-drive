import { PerspectiveCamera, Quaternion, Vector3 } from 'three/webgpu';
import { activeGamepad } from '../../shared/input/gamepad';
import type { ViewObstruction } from './viewObstruction';

type CameraMode = 'car' | 'foot';

interface TargetPose {
  position: Vector3;
  quaternion: Quaternion;
  speedMs: number;
  yawRate: number;
}

interface Framing {
  distance: number;
  height: number;
  lookHeight: number;
  lookAhead: number;
}

const BASE_DISTANCE = 6;
const MAX_DISTANCE = 9;
const DISTANCE_PER_MS = 0.05;
const CAR_FRAMING = { height: 2.2, lookHeight: 1, lookAhead: 3 };
const FOOT_FRAMING: Framing = { distance: 4, height: 1.8, lookHeight: 1.5, lookAhead: 0 };
const MODE_BLEND_SECONDS = 0.5;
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
// How far in front of a wall the camera stops, so the near plane never clips into it, and how close it may come.
const WALL_CLEARANCE = 0.3;
const MIN_VIEW_DISTANCE = 0.8;

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function createChaseCamera(
  camera: PerspectiveCamera,
  dom: HTMLElement,
  minHeight: number | null,
  obstruction: ViewObstruction | null,
): { update(target: TargetPose, dt: number): void; snap(): void; setMode(mode: CameraMode): void; yaw(): number } {
  let mode: CameraMode = 'car';
  let modeChanged = false;
  let blend = 0;
  let orbitYaw = 0;
  let footYaw = 0;
  let viewYaw = 0;
  let turnLook = 0;
  let idleSeconds = IDLE_SECONDS;
  let dragging = false;
  let initialised = false;
  const smoothedLookAt = new Vector3();
  const forward = new Vector3();
  const targetPosition = new Vector3();
  const targetLookAt = new Vector3();
  const pivot = new Vector3();
  const toCamera = new Vector3();

  const rotateView = (radians: number) => {
    if (mode === 'car') orbitYaw = wrapAngle(orbitYaw + radians);
    else footYaw = wrapAngle(footYaw + radians);
    idleSeconds = 0;
  };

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
    if (dragging) rotateView(-event.movementX * DRAG_RADIANS_PER_PIXEL);
  });

  function readStick(): number {
    const axis = activeGamepad(navigator)?.axes[STICK_AXIS] ?? 0;
    return Number.isFinite(axis) && Math.abs(axis) > STICK_DEADZONE ? axis : 0;
  }

  function update(target: TargetPose, dt: number): void {
    forward.set(0, 0, -1).applyQuaternion(target.quaternion);
    forward.y = 0;
    forward.normalize();
    const heading = Math.atan2(-forward.x, -forward.z);
    if (!initialised) {
      blend = mode === 'foot' ? 1 : 0;
      if (mode === 'foot') footYaw = heading;
      modeChanged = false;
    }
    if (modeChanged) {
      if (mode === 'car') orbitYaw = wrapAngle(viewYaw - heading);
      else footYaw = viewYaw;
      modeChanged = false;
    }

    const stick = readStick();
    if (stick !== 0) rotateView(-stick * STICK_RADIANS_PER_SECOND * dt);
    if (!dragging && stick === 0) {
      idleSeconds += dt;
      if (idleSeconds > IDLE_SECONDS && mode === 'car') orbitYaw *= Math.exp(-RETURN_RATE * dt);
    }

    const blendStep = dt / MODE_BLEND_SECONDS;
    blend = mode === 'foot' ? Math.min(1, blend + blendStep) : Math.max(0, blend - blendStep);
    viewYaw = mode === 'car' ? wrapAngle(heading + orbitYaw) : footYaw;

    const turnLookTarget = Math.max(-MAX_TURN_LOOK, Math.min(MAX_TURN_LOOK, target.yawRate * TURN_LOOK_METERS_PER_RAD_S));
    turnLook += (turnLookTarget - turnLook) * (1 - Math.exp(-TURN_LOOK_RATE * dt));

    const carDistance = Math.min(BASE_DISTANCE + target.speedMs * DISTANCE_PER_MS, MAX_DISTANCE);
    const distance = lerp(carDistance, FOOT_FRAMING.distance, blend);
    const lookAhead = lerp(CAR_FRAMING.lookAhead, FOOT_FRAMING.lookAhead, blend);
    const sideLook = turnLook * (1 - blend);
    targetPosition.set(
      target.position.x + Math.sin(viewYaw) * distance,
      target.position.y + lerp(CAR_FRAMING.height, FOOT_FRAMING.height, blend),
      target.position.z + Math.cos(viewYaw) * distance,
    );
    targetLookAt.set(
      target.position.x + forward.x * lookAhead + forward.z * sideLook,
      target.position.y + lerp(CAR_FRAMING.lookHeight, FOOT_FRAMING.lookHeight, blend),
      target.position.z + forward.z * lookAhead - forward.x * sideLook,
    );

    if (!initialised) {
      camera.position.copy(targetPosition);
      smoothedLookAt.copy(targetLookAt);
      initialised = true;
    } else {
      const factor = 1 - Math.exp(-SMOOTHING_RATE * dt);
      camera.position.lerp(targetPosition, factor);
      smoothedLookAt.lerp(targetLookAt, factor);
    }
    if (minHeight !== null) camera.position.y = Math.max(camera.position.y, minHeight);
    if (obstruction) keepInView(target, blend);
    camera.lookAt(smoothedLookAt);
  }

  // A wall between the target and the camera pulls the camera in front of it at once; the smoothing above then eases
  // it back out once the wall is gone, because next frame starts from the pulled-in position.
  function keepInView(target: TargetPose, modeBlend: number): void {
    pivot.copy(target.position);
    pivot.y += lerp(CAR_FRAMING.lookHeight, FOOT_FRAMING.lookHeight, modeBlend);
    toCamera.subVectors(camera.position, pivot);
    const length = toCamera.length();
    if (length <= MIN_VIEW_DISTANCE) return;
    toCamera.divideScalar(length);
    const hit = obstruction!(pivot, toCamera, length + WALL_CLEARANCE);
    if (hit === null) return;
    camera.position.copy(pivot).addScaledVector(toCamera, Math.max(MIN_VIEW_DISTANCE, hit - WALL_CLEARANCE));
  }

  return {
    update,
    snap() {
      initialised = false;
    },
    setMode(next) {
      if (next === mode) return;
      mode = next;
      modeChanged = true;
    },
    yaw() {
      return Math.atan2(camera.position.x - smoothedLookAt.x, camera.position.z - smoothedLookAt.z);
    },
  };
}
