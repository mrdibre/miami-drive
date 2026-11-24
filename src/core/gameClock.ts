const HOURS_PER_DAY = 24;

export interface GameClock {
  hour: number;
  timeScale: number;
  advance(realSeconds: number): void;
  setHour(hour: number): void;
}

export interface GameClockOptions {
  startHour?: number;
  realMinutesPerDay?: number;
}

function wrapHour(hour: number): number {
  return ((hour % HOURS_PER_DAY) + HOURS_PER_DAY) % HOURS_PER_DAY;
}

export function createGameClock({ startHour = 19, realMinutesPerDay = 48 }: GameClockOptions = {}): GameClock {
  const gameHoursPerRealSecond = HOURS_PER_DAY / (realMinutesPerDay * 60);

  const clock: GameClock = {
    hour: wrapHour(startHour),
    timeScale: 1,
    advance(realSeconds) {
      clock.hour = wrapHour(clock.hour + realSeconds * gameHoursPerRealSecond * clock.timeScale);
    },
    setHour(hour) {
      clock.hour = wrapHour(hour);
    },
  };
  return clock;
}
