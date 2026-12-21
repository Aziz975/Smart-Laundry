import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';

const session = vi.hoisted(() => ({ current: {} }));
const http = vi.hoisted(() => ({ api: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() }));
const queries = vi.hoisted(() => ({ current: {} }));
vi.mock('../src/lib/session.jsx', () => ({
  useSession: () => session.current,
  useSocketEvent: () => {},
  useQuery: (path) => {
    const key = Object.keys(queries.current).find((k) => path?.startsWith(k));
    return { data: queries.current[key] ?? null, error: null, reload: async () => {} };
  },
}));
vi.mock('../src/lib/api.js', () => http);
vi.mock('../src/components/Map.jsx', () => ({ default: ({ label }) => <div>{label}</div> })); // Leaflet needs a real layout

const { Login } = await import('../src/pages/Auth.jsx');
const { default: Job } = await import('../src/pages/rider/Job.jsx');
const { default: NewOrder } = await import('../src/pages/client/NewOrder.jsx');
const { default: ClientHome } = await import('../src/pages/client/Home.jsx');
const rider = await import('../src/pages/rider/RiderContext.jsx');

const show = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);
const config = { currency: 'INR', shopName: 'Smart Laundry', shopLat: 28.57, shopLng: 77.32, expressSurchargePct: 25 };
beforeEach(() => {
  vi.resetAllMocks();
  session.current = { user: { id: 1, name: 'Asha', role: 'client' }, config, toast: vi.fn() };
  queries.current = {};
});

test('login sends the form and shows the server message on failure', async () => {
  session.current.login = vi.fn().mockRejectedValue(new Error('Email or password is incorrect'));
  show(<Login />);
  await userEvent.type(screen.getByLabelText('Email'), 'asha@example.com');
  await userEvent.type(screen.getByLabelText('Password'), 'wrong-one');
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(session.current.login).toHaveBeenCalledWith({ email: 'asha@example.com', password: 'wrong-one' });
  expect((await screen.findByRole('alert')).textContent).toBe('Email or password is incorrect');
});

test('login puts a field error beside its field', async () => {
  session.current.login = vi.fn().mockRejectedValue(Object.assign(new Error('Some details need fixing'), { fields: { email: 'Enter a valid email address' } }));
  show(<Login />);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText('Enter a valid email address')).toBeTruthy();
  expect(screen.getByLabelText(/Email/).getAttribute('aria-invalid')).toBe('true');
});

test('a client sees active and past orders separately', () => {
  const o = { orderNo: 'LDY-000001', id: 1, status: 'processing', totalAmount: 300, urgency: 'standard' };
  queries.current = {
    '/orders?status=active': { items: [o], total: 1, page: 1, pageSize: 50 },
    '/orders?status=past': { items: [{ ...o, id: 2, orderNo: 'LDY-000002', status: 'delivered' }], total: 1, page: 1, pageSize: 20 },
  };
  show(<ClientHome />);
  expect(screen.getByText('LDY-000001')).toBeTruthy();
  expect(screen.getByText('Past orders')).toBeTruthy();
  expect(screen.getByText('LDY-000002')).toBeTruthy();
});

test('an order is priced, then placed with the chosen service, address and urgency', async () => {
  queries.current = {
    '/services': [{ id: 2, name: 'Wash and fold', description: '', unit: 'kg', price: 60 }],
    '/client/addresses': [{ id: 5, label: 'Home', line1: 'B-42', area: 'Sector 27' }],
  };
  http.post.mockImplementation(async (path) => (path === '/orders/estimate'
    ? { lines: [{ serviceId: 2, name: 'Wash and fold', quantity: 1, lineTotal: 60 }], expressFee: 15, discount: 0, total: 75, weightKg: 1 }
    : { id: 341, orderNo: 'LDY-000341' }));
  show(<NewOrder />);
  expect(screen.getByRole('button', { name: 'Place order' }).disabled).toBe(true);
  await userEvent.click(screen.getByRole('button', { name: 'More Wash and fold' }));
  await userEvent.click(screen.getByRole('radio', { name: /Express/ }));
  await screen.findByText('₹75');
  await userEvent.click(screen.getByRole('button', { name: 'Place order' }));
  await waitFor(() => expect(session.current.toast).toHaveBeenCalledWith('LDY-000341 placed'));
  const body = http.post.mock.calls.find(([p]) => p === '/orders')[1];
  expect(body).toMatchObject({ items: [{ serviceId: 2, quantity: 1 }], urgency: 'express', pickupAddressId: 5, deliveryAddressId: 5 });
  expect(new Date(body.pickupSlot.end) - new Date(body.pickupSlot.start)).toBe(2 * 3600e3);
});

const offer = { assignmentId: 77, orderId: 341, leg: 'pickup', area: 'Sector 27', city: 'Noida', weightKg: 6, etaMin: 8, pay: 40, expiresInSec: 30 };

test('a rider accepts an offer', async () => {
  const reload = vi.fn().mockResolvedValue();
  http.post.mockResolvedValue({});
  show(<rider.Offer offer={offer} reload={reload} />);
  expect(screen.getByText('Sector 27')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
  expect(http.post).toHaveBeenCalledWith('/assignments/77/accept');
  await waitFor(() => expect(reload).toHaveBeenCalled());
});

test('an offer counts down, then can no longer be answered', () => {
  vi.useFakeTimers();
  show(<rider.Offer offer={offer} reload={vi.fn()} />);
  act(() => { vi.advanceTimersByTime(10000); });
  expect(screen.getByRole('timer').textContent).toContain('20 seconds');
  act(() => { vi.advanceTimersByTime(21000); });
  expect(screen.getByRole('button', { name: 'Accept' }).disabled).toBe(true);
});

test('delivery needs the 4-digit client code and reports cash collected', async () => {
  const address = { line1: 'B-42', area: 'Sector 27', city: 'Noida', postcode: '201301', lat: 28.57, lng: 77.32 };
  queries.current = {
    '/rider/assignments': { available: true, active: [], past: [], offer: null },
    '/orders/': {
      id: 341, orderNo: 'LDY-000341', status: 'out_for_delivery', urgency: 'standard', activeJob: true, payment: null, totalAmount: 300,
      clientName: 'Asha', clientPhone: '+91 98000 00200', pickupAddress: address, deliveryAddress: address, weightKg: 6, items: [],
    },
  };
  http.patch.mockResolvedValue({});
  show(<rider.RiderProvider><Job /></rider.RiderProvider>);
  const button = screen.getByRole('button', { name: 'Confirm delivery' });
  await userEvent.type(screen.getByLabelText(/Code from the client/), '12a3');
  expect(button.disabled).toBe(true);
  await userEvent.type(screen.getByLabelText(/Code from the client/), '4');
  await userEvent.click(screen.getByLabelText(/in cash/));
  await userEvent.click(button);
  expect(http.patch).toHaveBeenCalledWith(expect.stringMatching(/^\/orders\/.*\/status$/), { status: 'delivered', otp: '1234', cashCollected: true });
});
