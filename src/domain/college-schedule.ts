export type WeekType = 'upper' | 'lower';
export type BellTime = { slot: number; startMinute: number; endMinute: number };
export type BellSchedule = { weekdays: BellTime[]; saturday: BellTime[] };
export type PdfImportOptions = { weekType: WeekType; bellTimes: BellSchedule };

// СПО, приказ от 11.03.2026: a pair includes both teaching hours and their break.
export const SPO_BELL_TIMES: BellSchedule = {
  weekdays: [
    { slot: 1, startMinute: 540, endMinute: 635 },
    { slot: 2, startMinute: 645, endMinute: 740 },
    { slot: 3, startMinute: 750, endMinute: 845 },
    { slot: 4, startMinute: 880, endMinute: 975 },
    { slot: 5, startMinute: 980, endMinute: 1075 },
    { slot: 6, startMinute: 1080, endMinute: 1175 },
    { slot: 7, startMinute: 1180, endMinute: 1275 },
  ],
  saturday: [
    { slot: 1, startMinute: 540, endMinute: 635 },
    { slot: 2, startMinute: 645, endMinute: 740 },
    { slot: 3, startMinute: 750, endMinute: 845 },
    { slot: 4, startMinute: 855, endMinute: 950 },
    { slot: 5, startMinute: 955, endMinute: 1050 },
    { slot: 6, startMinute: 1055, endMinute: 1150 },
    { slot: 7, startMinute: 1155, endMinute: 1250 },
  ],
};

export const MAX_PDF_BYTES = 4 * 1024 * 1024;

// Calendar supplied by the college for the 2026–2027 academic year.
export function collegeWeekType(date: string): WeekType | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '2026-08-31' || date > '2027-09-05') return null;
  const timestamp = Date.parse(date + 'T12:00:00Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) return null;
  const weeks = Math.floor((timestamp - Date.parse('2026-08-31T12:00:00Z')) / (7 * 86400_000));
  return weeks % 2 === 0 ? 'upper' : 'lower';
}

export function minuteClock(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}
