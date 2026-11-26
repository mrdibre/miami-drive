import { activeGamepad } from './gamepad';

export interface DriverInput {
  throttle: number;
  brake: number;
  steer: number;
  analogSteer: boolean;
  handbrake: boolean;
  interact: boolean;
  reset: boolean;
}

export interface FootInput {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  jump: boolean;
  interact: boolean;
  reset: boolean;
}

export const PARKED_INPUT: Readonly<DriverInput> = {
  throttle: 0,
  brake: 0,
  steer: 0,
  analogSteer: false,
  handbrake: true,
  interact: false,
  reset: false,
};

export interface InputFrame {
  driver: DriverInput;
  foot: FootInput;
}

export const NEUTRAL_INPUT: InputFrame = {
  driver: { throttle: 0, brake: 0, steer: 0, analogSteer: false, handbrake: false, interact: false, reset: false },
  foot: { moveX: 0, moveZ: 0, sprint: false, jump: false, interact: false, reset: false },
};

interface PadSnapshot {
  axes: readonly number[];
  buttons: readonly { value: number; pressed: boolean }[];
}

const STEER_DEADZONE = 0.1;
const MOVE_DEADZONE = 0.15;
const TRIGGER_DEADZONE = 0.05;
const PREVENT_DEFAULT_CODES: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);
const EDITABLE_TAGS: ReadonlySet<string> = new Set(['INPUT', 'SELECT', 'TEXTAREA']);

export const isEditableTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (EDITABLE_TAGS.has(target.tagName) || target.isContentEditable);

const anyPressed = (pressed: ReadonlySet<string>, ...codes: string[]) =>
  codes.some((code) => pressed.has(code));

const axis = (negative: boolean, positive: boolean) => (positive ? 1 : 0) - (negative ? 1 : 0);

function keyboardToInput(pressed: ReadonlySet<string>): InputFrame {
  const left = anyPressed(pressed, 'KeyA', 'ArrowLeft');
  const right = anyPressed(pressed, 'KeyD', 'ArrowRight');
  const forward = anyPressed(pressed, 'KeyW', 'ArrowUp');
  const back = anyPressed(pressed, 'KeyS', 'ArrowDown');
  const space = pressed.has('Space');
  const interact = pressed.has('KeyF');
  const reset = pressed.has('KeyR');
  return {
    driver: {
      throttle: forward ? 1 : 0,
      brake: back ? 1 : 0,
      steer: axis(left, right),
      analogSteer: false,
      handbrake: space,
      interact,
      reset,
    },
    foot: {
      moveX: axis(left, right),
      moveZ: axis(forward, back),
      sprint: anyPressed(pressed, 'ShiftLeft', 'ShiftRight'),
      jump: space,
      interact,
      reset,
    },
  };
}

function applyDeadzone(value: number, deadzone: number): number {
  if (!Number.isFinite(value)) return 0;
  const magnitude = Math.abs(value);
  if (magnitude <= deadzone) return 0;
  return Math.sign(value) * Math.min(1, (magnitude - deadzone) / (1 - deadzone));
}

const trigger = (value: number | undefined) => Math.max(0, applyDeadzone(value ?? 0, TRIGGER_DEADZONE));

const buttonPressed = (pad: PadSnapshot, index: number) => pad.buttons[index]?.pressed ?? false;

function gamepadToInput(pad: PadSnapshot | null): InputFrame | null {
  if (!pad) return null;
  const interact = buttonPressed(pad, 2);
  const reset = buttonPressed(pad, 3);
  return {
    driver: {
      throttle: trigger(pad.buttons[7]?.value),
      brake: trigger(pad.buttons[6]?.value),
      steer: applyDeadzone(pad.axes[0] ?? 0, STEER_DEADZONE),
      analogSteer: true,
      handbrake: buttonPressed(pad, 1),
      interact,
      reset,
    },
    foot: {
      moveX: applyDeadzone(pad.axes[0] ?? 0, MOVE_DEADZONE),
      moveZ: applyDeadzone(pad.axes[1] ?? 0, MOVE_DEADZONE),
      sprint: buttonPressed(pad, 4),
      jump: buttonPressed(pad, 0),
      interact,
      reset,
    },
  };
}

function mergeDriver(a: DriverInput, b: DriverInput): DriverInput {
  const padSteers = Math.abs(b.steer) > Math.abs(a.steer);
  return {
    throttle: Math.max(a.throttle, b.throttle),
    brake: Math.max(a.brake, b.brake),
    steer: padSteers ? b.steer : a.steer,
    analogSteer: padSteers,
    handbrake: a.handbrake || b.handbrake,
    interact: a.interact || b.interact,
    reset: a.reset || b.reset,
  };
}

function mergeFoot(a: FootInput, b: FootInput): FootInput {
  const padMoves = Math.hypot(b.moveX, b.moveZ) > Math.hypot(a.moveX, a.moveZ);
  return {
    moveX: padMoves ? b.moveX : a.moveX,
    moveZ: padMoves ? b.moveZ : a.moveZ,
    sprint: a.sprint || b.sprint,
    jump: a.jump || b.jump,
    interact: a.interact || b.interact,
    reset: a.reset || b.reset,
  };
}

function mergeInputs(a: InputFrame, b: InputFrame | null): InputFrame {
  if (!b) return a;
  return { driver: mergeDriver(a.driver, b.driver), foot: mergeFoot(a.foot, b.foot) };
}

export function createInputSource(target: Window): { read(): InputFrame } {
  const pressed = new Set<string>();

  const onKeyDown = (event: KeyboardEvent) => {
    if (isEditableTarget(event.target)) return;
    if (PREVENT_DEFAULT_CODES.has(event.code)) event.preventDefault();
    pressed.add(event.code);
  };
  // Releases are honoured even inside a field, otherwise a key held while clicking into the panel would stay stuck down.
  const onKeyUp = (event: KeyboardEvent) => {
    pressed.delete(event.code);
    if (!isEditableTarget(event.target) && PREVENT_DEFAULT_CODES.has(event.code)) event.preventDefault();
  };
  const onVisibilityChange = () => {
    if (target.document.visibilityState === 'hidden') pressed.clear();
  };

  target.addEventListener('keydown', onKeyDown);
  target.addEventListener('keyup', onKeyUp);
  target.addEventListener('blur', () => pressed.clear());
  target.document.addEventListener('visibilitychange', onVisibilityChange);

  return {
    read: () => mergeInputs(keyboardToInput(pressed), gamepadToInput(activeGamepad(target.navigator))),
  };
}
