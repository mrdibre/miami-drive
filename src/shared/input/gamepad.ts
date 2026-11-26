export function activeGamepad(navigator: Navigator): Gamepad | null {
  const pads = navigator.getGamepads().filter((pad): pad is Gamepad => pad !== null && pad.connected);
  return pads.find((pad) => pad.mapping === 'standard') ?? pads[0] ?? null;
}
