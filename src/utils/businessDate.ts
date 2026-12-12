/** Convert instants only. Stored YYYY-MM-DD values are already calendar dates. */
export const DEFAULT_BUSINESS_TIME_ZONE = 'Asia/Aden';

const formatters = new Map<string, Intl.DateTimeFormat>();

export function businessToday(timezone?: string, now = new Date()): string {
  const timeZone = timezone || DEFAULT_BUSINESS_TIME_ZONE;
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(now);
  return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type)!.value).join('-');
}

/** Calendar presets used by both the Arabic statement filter and ERP reports. */
export function businessDateRange(period: string, timezone?: string, now = new Date()) {
  const toDate = businessToday(timezone, now);
  switch (period) {
    case 'daily':
    case 'يومي':
      return { fromDate: toDate, toDate };
    case 'monthly':
    case 'شهري':
      return { fromDate: toDate.slice(0, 7) + '-01', toDate };
    case 'yearly':
    case 'سنوي':
      return { fromDate: toDate.slice(0, 4) + '-01-01', toDate };
    default:
      return { fromDate: '', toDate: '' };
  }
}
