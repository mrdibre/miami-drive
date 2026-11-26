const HOURS_PER_DAY = 24;

export interface GameClock {
  hour: number;
  dayOfYear: number;
  timeScale: number;
  advance(realSeconds: number): void;
  setHour(hour: number): void;
}

interface GameClockOptions {
  startHour?: number;
  dayOfYear?: number;
  realMinutesPerDay?: number;
}

function wrapHour(hour: number): number {
  return ((hour % HOURS_PER_DAY) + HOURS_PER_DAY) % HOURS_PER_DAY;
}

export function createGameClock({ startHour = 19, dayOfYear = 105, realMinutesPerDay = 48 }: GameClockOptions = {}): GameClock {
  const gameHoursPerRealSecond = HOURS_PER_DAY / (realMinutesPerDay * 60);

  const clock: GameClock = {
    hour: wrapHour(startHour),
    dayOfYear,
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
