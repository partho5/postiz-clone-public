// Billing screens: how a server number is written. The numbers are the server's; these only choose the
// writing (the person's locale, never a language of ours).

// A price in cents as the currency writes it.
export const formatPrice = (cents: number, currency: string) =>
  (cents / 100).toLocaleString(undefined, { style: 'currency', currency });

// A day the server gives as `YYYY-MM-DD` (UTC) or a full timestamp, written in the person's locale; the date
// part is read as it stands, so no time zone moves the day.
export const dayText = (
  value: string,
  options?: Intl.DateTimeFormatOptions
) => {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, options);
};

// A moment (a full timestamp) in the person's own time zone and locale.
export const timeText = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

// Videos the way the server counts them, with their exact decimal (0.7, 0.8): the decimal shows only when there is one.
export const videosText = (videos: number) =>
  videos.toLocaleString(undefined, { maximumFractionDigits: 2 });
