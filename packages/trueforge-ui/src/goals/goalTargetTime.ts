/**
 * Reading and writing a goal target's wall clock in the goal's own time zone.
 * The goal forms work in wall time: a date, and a time when the person gave
 * one. The goal stores an instant. These are the only conversions between
 * the two, so the create and edit forms always agree on what a target means.
 */

export type TargetWallParts = {
  /** The date as a form date field holds it, such as "2026-12-20". */
  date: string;
  /** The time as a form time field holds it, such as "17:00". */
  time: string;
};

type ZoneParts = { year: number; month: number; day: number; hour: number; minute: number };

function zoneParts(instant: Date, timezone: string): ZoneParts | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(instant);
    const read = (type: string): number => {
      const part = parts.find(entry => entry.type === type);
      return part === undefined ? Number.NaN : Number(part.value);
    };
    const values = {
      year: read('year'),
      month: read('month'),
      day: read('day'),
      hour: read('hour'),
      minute: read('minute'),
    };
    return Object.values(values).some(value => Number.isNaN(value)) ? null : values;
  } catch {
    return null;
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** The wall date and time an instant reads as in the zone, or null when the instant is not a date. */
export function targetWallParts({ iso, timezone }: { iso: string; timezone: string }): TargetWallParts | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  const parts = zoneParts(instant, timezone) ?? zoneParts(instant, 'UTC');
  if (parts === null) return null;
  return {
    date: `${String(parts.year).padStart(4, '0')}-${pad2(parts.month)}-${pad2(parts.day)}`,
    time: `${pad2(parts.hour)}:${pad2(parts.minute)}`,
  };
}

/**
 * The earliest instant whose wall reading in the zone is the wall time asked
 * for, or null when no instant near the candidate reads that way. A clock
 * that falls back repeats a stretch of wall times, so a match can have an
 * earlier twin one clock step before it. The steps a clock can fall back
 * are tried largest first, and the walk back repeats while an earlier
 * instant still reads as the wall time asked for.
 */
function earliestMatchingInstant(candidate: number, wallAsUtc: number, zone: string): number {
  let earliest = candidate;
  const fallbackSteps = [2 * 60 * 60_000, 60 * 60_000, 30 * 60_000];
  for (let round = 0; round < 4; round += 1) {
    let steppedBack = false;
    for (const step of fallbackSteps) {
      const earlier = earliest - step;
      const parts = zoneParts(new Date(earlier), zone);
      if (parts === null) continue;
      if (Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) === wallAsUtc) {
        earliest = earlier;
        steppedBack = true;
        break;
      }
    }
    if (!steppedBack) break;
  }
  return earliest;
}

/**
 * The instant a wall date and time fall at in the zone, as an ISO string. The
 * candidate is corrected by how far its own wall reading sits from the wall
 * time asked for, and that repeats until the reading matches. Two readings
 * are kept apart on purpose: a wall time the clock skips never matches, and
 * the correction then swings between the instants on either side of the
 * jump. That swing settles on the later instant, the first moment of the
 * wall time after the jump, so the date asked for is the date kept. A wall
 * time the clock repeats settles on its first occurrence: the correction
 * can reach either occurrence first depending on the zone, so a match is
 * walked back over the steps a clock can fall back until no earlier
 * instant reads the same. An unknown zone falls back to UTC.
 */
export function targetInstant({ date, time, timezone }: { date: string; time: string; timezone: string }): string {
  const [yearText, monthText, dayText] = date.split('-');
  const [hourText, minuteText] = time.split(':');
  const guess = Date.UTC(
    Number(yearText ?? '1970'),
    Number(monthText ?? '1') - 1,
    Number(dayText ?? '1'),
    Number(hourText ?? '0'),
    Number(minuteText ?? '0'),
  );
  const zone = zoneParts(new Date(guess), timezone) === null ? 'UTC' : timezone;
  let candidate = guess;
  const seen = new Set<number>();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const parts = zoneParts(new Date(candidate), zone);
    if (parts === null) return new Date(guess).toISOString();
    const wallAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
    const shift = guess - wallAsUtc;
    if (shift === 0) return new Date(earliestMatchingInstant(candidate, guess, zone)).toISOString();
    const next = candidate + shift;
    if (seen.has(next)) return new Date(Math.max(candidate, next)).toISOString();
    seen.add(candidate);
    candidate = next;
  }
  return new Date(candidate).toISOString();
}
