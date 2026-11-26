const KMH_PER_MS = 3.6;
const MINUTES_PER_HOUR = 60;

export const formatSpeedKmh = (speedMs: number): string => String(Math.round(Math.abs(speedMs) * KMH_PER_MS));

export function formatClock(hour: number): string {
  const totalMinutes = Math.floor(hour * MINUTES_PER_HOUR);
  const hh = Math.floor(totalMinutes / MINUTES_PER_HOUR);
  const mm = totalMinutes % MINUTES_PER_HOUR;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function gearLabel(gear: number | null): string {
  if (gear === null) return '—';
  if (gear === -1) return 'R';
  return String(gear);
}
