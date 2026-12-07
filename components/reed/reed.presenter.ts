
/** Calendar separators use the profile timezone, including midnight and DST boundaries. */
function messageDayKey(at: number, timeZone?: string) {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const value = (type: string) => parts.find(part => part.type === type)!.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function formatMessageDate(createdAt: number, timeZone?: string, now = Date.now()) {
  const today = messageDayKey(now, timeZone);
  const day = messageDayKey(createdAt, timeZone);
  if (day === today) return 'Today';
  const yesterday = new Date(`${today}T12:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  if (day === yesterday.toISOString().slice(0, 10)) return 'Yesterday';
  return new Date(createdAt).toLocaleDateString([], {
    timeZone, day: 'numeric', month: 'short', year: day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  });
}

export function isSameMessageDay(left: number, right: number, timeZone?: string) {
  return messageDayKey(left, timeZone) === messageDayKey(right, timeZone);
}
