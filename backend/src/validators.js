import { z } from 'zod';

const text = (max, label) => z.string({ required_error: `Enter ${label}` }).trim().min(1, `Enter ${label}`).max(max);
export const id = z.coerce.number().int().positive();
export const idParam = z.object({ id });
const date = z.string().datetime({ offset: true, message: 'Use an ISO date and time' }).transform((s) => new Date(s));
const lat = z.number({ invalid_type_error: 'Set a location' }).min(-90).max(90);
const lng = z.number({ invalid_type_error: 'Set a location' }).min(-180).max(180);
const phone = z.string({ required_error: 'Enter a phone number' }).trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number').max(20);
const email = z.string({ required_error: 'Enter your email' }).trim().toLowerCase().email('Enter a valid email address').max(190);
const password = z.string({ required_error: 'Enter a password' }).min(8, 'Use at least 8 characters')
  .refine((p) => Buffer.byteLength(p) <= 72, 'Use a shorter password');
const money = z.number().min(0).max(1000000);
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((s) => !Number.isNaN(Date.parse(s)), 'Not a real date');

// Accounts
export const register = z.object({ name: text(120, 'your name'), email, phone, password });
export const login = z.object({
  email, password: z.string({ required_error: 'Enter your password' }).min(1, 'Enter your password').max(200),
});
export const role = z.object({ role: z.enum(['client', 'rider', 'admin']) });
export const changePassword = z.object({ currentPassword: z.string().min(1, 'Enter your current password').max(200), newPassword: password });
export const profile = z.object({ name: text(120, 'your name'), phone });
export const address = z.object({
  label: text(40, 'a label such as Home'), line1: text(200, 'the street address'), area: text(100, 'the area'),
  city: text(80, 'the city'), postcode: text(12, 'the postcode'), lat, lng,
});

// Orders
const basket = {
  items: z.array(z.object({ serviceId: id, quantity: z.number().min(0.1, 'Quantity must be at least 0.1').max(500) }))
    .min(1, 'Choose at least one service').max(30),
  urgency: z.enum(['standard', 'express']).default('standard'),
  promoCode: z.string().trim().max(30).optional().transform((v) => v || undefined),
};
export const estimate = z.object(basket);
export const order = z.object({
  ...basket, clientId: id.optional(), pickupAddressId: id, deliveryAddressId: id,
  pickupSlot: z.object({ start: date, end: date }), notes: z.string().trim().max(500).optional(),
});
const STATUSES = ['placed', 'confirmed', 'rider_assigned', 'picked_up', 'processing', 'ready', 'out_for_delivery', 'delivered', 'cancelled'];
const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
const search = z.string().trim().max(100).optional();
export const orderList = paging.extend({
  status: z.enum(['active', 'past', ...STATUSES]).optional(), q: search, unassigned: z.enum(['true']).optional(),
});
export const cancel = z.object({ reason: z.string().trim().max(250).optional() });
export const advance = z.object({
  status: z.enum(['confirmed', 'picked_up', 'processing', 'ready', 'out_for_delivery', 'delivered']),
  otp: z.string().trim().max(10).optional(), cashCollected: z.boolean().optional(),
});
export const payment = z.object({ orderId: id, method: z.enum(['cash', 'upi', 'card']) });
export const review = z.object({
  rating: z.number().int().min(1, 'Choose 1 to 5 stars').max(5), comment: z.string().trim().max(500).optional(),
});
export const complaint = z.object({ subject: text(120, 'a subject'), body: text(1000, 'what went wrong') });

// Riders
export const availability = z.object({ available: z.boolean() });
export const location = z.object({ lat, lng, accuracy: z.number().min(0).nullish(), ts: z.number().optional() });
export const orderRef = z.object({ orderId: id });
export const answer = z.object({ assignmentId: id, accept: z.boolean() });
export const assign = z.object({ riderId: id });

// Admin
export const peopleList = paging.extend({ q: search });
const accountStatus = z.enum(['active', 'suspended']);
export const newClient = z.object({ name: text(120, 'a name'), email, phone, password });
export const editClient = z.object({ name: text(120, 'a name'), phone, status: accountStatus });
export const priority = z.object({ priorityId: id });
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const riderFields = {
  vehicleType: z.enum(['bicycle', 'motorbike', 'car', 'van']),
  vehicleNo: z.string().trim().max(20).nullish(),
  capacityKg: z.number().positive('Must be more than 0').max(5000),
  maxJobs: z.number().int().min(1).max(50),
  zoneIds: z.array(id).max(200),
  shifts: z.array(z.object({ weekday: z.number().int().min(0).max(6), start: time, end: time })
    .refine((s) => s.start < s.end, 'A shift must end after it starts')).max(50),
};
export const newRider = newClient.extend(riderFields);
export const editRider = editClient.extend({ ...riderFields, available: z.boolean().optional() });
export const service = z.object({
  id: id.optional(), name: text(80, 'a name'), description: z.string().trim().max(250).default(''),
  unit: z.enum(['kg', 'piece']), unitWeightKg: z.number().positive('Must be more than 0').max(200), price: money, active: z.boolean().default(true),
});
export const zone = z.object({
  name: text(80, 'a name'), centerLat: lat, centerLng: lng, radiusKm: z.number().positive('Must be more than 0').max(200), active: z.boolean().default(true),
});
export const promo = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/, 'Use 3 to 30 letters or digits'),
  type: z.enum(['percent', 'flat']), value: z.number().positive('Must be more than 0').max(100000), minOrder: money.default(0),
  maxUses: z.number().int().positive().nullish(), expiresAt: date.nullish(), active: z.boolean().default(true),
}).refine((p) => p.type !== 'percent' || p.value <= 100, { message: 'A percentage cannot be over 100', path: ['value'] });
export const complaintUpdate = z.object({
  status: z.enum(['open', 'in_progress', 'resolved']), resolution: z.string().trim().max(1000).optional(),
}).refine((c) => c.status !== 'resolved' || c.resolution, { message: 'Tell the client how this was resolved', path: ['resolution'] });
export const dateRange = z.object({ from: ymd, to: ymd })
  .refine((r) => r.from <= r.to, { message: 'Start date must be before the end date', path: ['from'] })
  .refine((r) => Date.parse(r.to) - Date.parse(r.from) <= 366 * 86400000, { message: 'Choose a range of one year or less', path: ['to'] });
