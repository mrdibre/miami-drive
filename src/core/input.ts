export interface DriverInput {
  throttle: number
  brake: number
  steer: number
  handbrake: boolean
  reset: boolean
}

interface PadSnapshot {
  axes: readonly number[]
  buttons: readonly { value: number; pressed: boolean }[]
}

const STEER_DEADZONE = 0.1
const PREVENT_DEFAULT_CODES: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
])

const anyPressed = (pressed: ReadonlySet<string>, ...codes: string[]) =>
  codes.some((code) => pressed.has(code))

export function keyboardToInput(pressed: ReadonlySet<string>): DriverInput {
  const left = anyPressed(pressed, 'KeyA', 'ArrowLeft')
  const right = anyPressed(pressed, 'KeyD', 'ArrowRight')
  return {
    throttle: anyPressed(pressed, 'KeyW', 'ArrowUp') ? 1 : 0,
    brake: anyPressed(pressed, 'KeyS', 'ArrowDown') ? 1 : 0,
    steer: (right ? 1 : 0) - (left ? 1 : 0),
    handbrake: pressed.has('Space'),
    reset: pressed.has('KeyR'),
  }
}

function applyDeadzone(axis: number): number {
  if (!Number.isFinite(axis)) return 0
  const magnitude = Math.abs(axis)
  if (magnitude <= STEER_DEADZONE) return 0
  return Math.sign(axis) * Math.min(1, (magnitude - STEER_DEADZONE) / (1 - STEER_DEADZONE))
}

export function gamepadToInput(pad: PadSnapshot | null): DriverInput | null {
  if (!pad) return null
  return {
    throttle: pad.buttons[7]?.value ?? 0,
    brake: pad.buttons[6]?.value ?? 0,
    steer: applyDeadzone(pad.axes[0] ?? 0),
    handbrake: pad.buttons[1]?.pressed ?? false,
    reset: pad.buttons[3]?.pressed ?? false,
  }
}

export function mergeInputs(a: DriverInput, b: DriverInput | null): DriverInput {
  if (!b) return a
  return {
    throttle: Math.max(a.throttle, b.throttle),
    brake: Math.max(a.brake, b.brake),
    steer: Math.abs(b.steer) > Math.abs(a.steer) ? b.steer : a.steer,
    handbrake: a.handbrake || b.handbrake,
    reset: a.reset || b.reset,
  }
}

export function createInputSource(target: Window): { read(): DriverInput; dispose(): void } {
  const pressed = new Set<string>()

  const onKeyDown = (event: KeyboardEvent) => {
    if (PREVENT_DEFAULT_CODES.has(event.code)) event.preventDefault()
    pressed.add(event.code)
  }
  const onKeyUp = (event: KeyboardEvent) => {
    if (PREVENT_DEFAULT_CODES.has(event.code)) event.preventDefault()
    pressed.delete(event.code)
  }
  const releaseAll = () => pressed.clear()
  const onVisibilityChange = () => {
    if (target.document.visibilityState === 'hidden') pressed.clear()
  }

  target.addEventListener('keydown', onKeyDown)
  target.addEventListener('keyup', onKeyUp)
  target.addEventListener('blur', releaseAll)
  target.document.addEventListener('visibilitychange', onVisibilityChange)

  return {
    read: () =>
      mergeInputs(keyboardToInput(pressed), gamepadToInput(target.navigator.getGamepads()[0] ?? null)),
    dispose: () => {
      target.removeEventListener('keydown', onKeyDown)
      target.removeEventListener('keyup', onKeyUp)
      target.removeEventListener('blur', releaseAll)
      target.document.removeEventListener('visibilitychange', onVisibilityChange)
    },
  }
}
