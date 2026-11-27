// Return every real instant for a selected clock reading, in chronological order.
// Offsets before and after the local day handle both skipped and repeated hours.
const athensClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Athens",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZoneName: "longOffset",
});
export function clockChoices(date: string, time: string) {
  const wall = date + "T" + time;
  const probe = Date.parse(wall + ":00Z");
  if (!Number.isFinite(probe)) return [];
  const offsets = new Set(
    [-86400000, 86400000].map(
      (delta) =>
        athensClock
          .formatToParts(probe + delta)
          .find((part) => part.type === "timeZoneName")!
          .value.replace("GMT", "") || "+00:00",
    ),
  );
  return [...offsets]
    .map((offset) => ({ offset, at: wall + offset }))
    .filter(({ at }) => {
      const p = Object.fromEntries(
        athensClock
          .formatToParts(new Date(at))
          .map((part) => [part.type, part.value]),
      );
      return (
        p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute ===
        wall
      );
    })
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
export function departureTime(s: {
  date: string;
  time: string;
  fold?: number;
}) {
  const choices = clockChoices(s.date, s.time);
  return (
    choices[Math.min(s.fold ?? 0, choices.length - 1)]?.at ??
    s.date + "T" + s.time
  );
}
