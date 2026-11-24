import { activeGamepad } from './gamepad';

export interface DriverInput {
  throttle: number;
  brake: number;
  steer: number;
  analogSteer: boolean;
  handbrake: boolean;
  reset: boolean;
}

interface PadSnapshot {
  axes: readonly number[];
  buttons: readonly { value: number; pressed: boolean }[];
}

const STEER_DEADZONE = 0.1;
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

function keyboardToInput(pressed: ReadonlySet<string>): DriverInput {
  const left = anyPressed(pressed, 'KeyA', 'ArrowLeft');
  const right = anyPressed(pressed, 'KeyD', 'ArrowRight');
  return {
    throttle: anyPressed(pressed, 'KeyW', 'ArrowUp') ? 1 : 0,
    brake: anyPressed(pressed, 'KeyS', 'ArrowDown') ? 1 : 0,
    steer: (right ? 1 : 0) - (left ? 1 : 0),
    analogSteer: false,
    handbrake: pressed.has('Space'),
    reset: pressed.has('KeyR'),
  };
}

function applyDeadzone(value: number, deadzone: number): number {
  if (!Number.isFinite(value)) return 0;
  const magnitude = Math.abs(value);
  if (magnitude <= deadzone) return 0;
  return Math.sign(value) * Math.min(1, (magnitude - deadzone) / (1 - deadzone));
}

const trigger = (value: number | undefined) => Math.max(0, applyDeadzone(value ?? 0, TRIGGER_DEADZONE));

function gamepadToInput(pad: PadSnapshot | null): DriverInput | null {
  if (!pad) return null;
  return {
    throttle: trigger(pad.buttons[7]?.value),
    brake: trigger(pad.buttons[6]?.value),
    steer: applyDeadzone(pad.axes[0] ?? 0, STEER_DEADZONE),
    analogSteer: true,
    handbrake: pad.buttons[1]?.pressed ?? false,
    reset: pad.buttons[3]?.pressed ?? false,
  };
}

function mergeInputs(a: DriverInput, b: DriverInput | null): DriverInput {
  if (!b) return a;
  const padSteers = Math.abs(b.steer) > Math.abs(a.steer);
  return {
    throttle: Math.max(a.throttle, b.throttle),
    brake: Math.max(a.brake, b.brake),
    steer: padSteers ? b.steer : a.steer,
    analogSteer: padSteers,
    handbrake: a.handbrake || b.handbrake,
    reset: a.reset || b.reset,
  };
}

export function createInputSource(target: Window): { read(): DriverInput } {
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
