export const money = (n, currency = 'INR') => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency, minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2,
}).format(n ?? 0);

const fmt = (options) => (d) => (d ? new Intl.DateTimeFormat('en-IN', options).format(new Date(d)) : '');
export const dateTime = fmt({ day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const day = fmt({ day: 'numeric', month: 'short', year: 'numeric' });
export const time = fmt({ hour: 'numeric', minute: '2-digit' });
const weekday = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
export const slot = (a, b) => (a ? `${weekday(a)}, ${time(a)} to ${time(b)}` : '');

export const STATUS = {
  placed: 'Placed', confirmed: 'Confirmed', rider_assigned: 'Rider assigned', picked_up: 'Picked up', processing: 'Cleaning',
  ready: 'Ready', out_for_delivery: 'Out for delivery', delivered: 'Delivered', cancelled: 'Cancelled',
};
export const FLOW = Object.keys(STATUS).filter((s) => s !== 'cancelled');
export const DISPATCH = { queued: 'Finding a rider', offered: 'Waiting for rider to accept', escalated: 'Needs a rider', assigned: 'Rider assigned' };
export const sentence = (s) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : '');
/** Local calendar date as YYYY-MM-DD. */
export const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
