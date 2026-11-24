type Vector3Like = { x: number; y: number; z: number };

export interface SunPosition {
  elevationDeg: number;
  azimuthDeg: number;
  direction: Vector3Like;
}

const MIAMI_LATITUDE_DEG = 25.78;
const MIAMI_LONGITUDE_DEG = -80.13;
const DAYS_PER_YEAR = 365;
const DST_START_DAY = 67;
const DST_END_DAY = 305;

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
const toDegrees = (radians: number) => (radians * 180) / Math.PI;

function utcOffsetHours(dayOfYear: number): number {
  return dayOfYear >= DST_START_DAY && dayOfYear < DST_END_DAY ? -4 : -5;
}

export function sunPosition(dayOfYear: number, localHour: number): SunPosition {
  const fractionalYear = ((2 * Math.PI) / DAYS_PER_YEAR) * (dayOfYear - 1 + (localHour - 12) / 24);
  const equationOfTimeMinutes =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(fractionalYear) -
      0.032077 * Math.sin(fractionalYear) -
      0.014615 * Math.cos(2 * fractionalYear) -
      0.040849 * Math.sin(2 * fractionalYear));
  const declination =
    0.006918 -
    0.399912 * Math.cos(fractionalYear) +
    0.070257 * Math.sin(fractionalYear) -
    0.006758 * Math.cos(2 * fractionalYear) +
    0.000907 * Math.sin(2 * fractionalYear) -
    0.002697 * Math.cos(3 * fractionalYear) +
    0.00148 * Math.sin(3 * fractionalYear);

  const trueSolarMinutes =
    localHour * 60 + equationOfTimeMinutes + 4 * MIAMI_LONGITUDE_DEG - 60 * utcOffsetHours(dayOfYear);
  const hourAngle = toRadians(trueSolarMinutes / 4 - 180);
  const latitude = toRadians(MIAMI_LATITUDE_DEG);

  const up = Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle);
  const east = -Math.cos(declination) * Math.sin(hourAngle);
  const north = Math.sin(declination) * Math.cos(latitude) - Math.cos(declination) * Math.sin(latitude) * Math.cos(hourAngle);

  return {
    elevationDeg: toDegrees(Math.asin(Math.max(-1, Math.min(1, up)))),
    azimuthDeg: (toDegrees(Math.atan2(east, north)) + 360) % 360,
    direction: { x: east, y: up, z: -north },
  };
}
