import type { Car } from '../../traffic';

export type PlayerMode = 'foot' | 'entering' | 'car';

export interface Control {
  readonly mode: PlayerMode;
  readonly current: Car;
  beginEntering(car: Car): void;
  enterCar(): void;
  exitCar(): void;
  releaseCar(): void;
}
