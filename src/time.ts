const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// A moment in the phone's own time zone: "9:14 am" today, "yesterday 9:14 am", "Dec 3, 9:14 am",
// with the year once it isn't this one. fullDate always writes the date, today and yesterday too.
export function stamp(time: number, now = Date.now(), fullDate = false) {
  const at = new Date(time), today = new Date(now);
  const hours = at.getHours() % 12 || 12;
  const clock = `${hours}:${String(at.getMinutes()).padStart(2, '0')} ${at.getHours() < 12 ? 'am' : 'pm'}`;
  const day = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (!fullDate && day(at) === day(today)) return clock;
  if (!fullDate && day(at) === day(yesterday)) return 'yesterday ' + clock;
  const year = at.getFullYear() === today.getFullYear() ? '' : ' ' + at.getFullYear();
  return `${MONTHS[at.getMonth()]} ${at.getDate()}${year}, ${clock}`;
}
