import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import { Toasts } from './components/ui.jsx';
import { useSession } from './lib/session.jsx';
import { Login, Register } from './pages/Auth.jsx';
import Profile from './pages/Profile.jsx';
import { RiderProvider } from './pages/rider/RiderContext.jsx';

const page = (load, name = 'default') => lazy(() => load().then((m) => ({ default: m[name] })));
const OrderDetail = page(() => import('./pages/OrderDetail.jsx'));
const Invoice = page(() => import('./pages/Invoice.jsx'));
const ClientHome = page(() => import('./pages/client/Home.jsx'));
const NewOrder = page(() => import('./pages/client/NewOrder.jsx'));
const Addresses = page(() => import('./pages/client/Addresses.jsx'));
const RiderHome = page(() => import('./pages/rider/Home.jsx'));
const Job = page(() => import('./pages/rider/Job.jsx'));
const Earnings = page(() => import('./pages/rider/Earnings.jsx'));
const AdminHome = page(() => import('./pages/admin/Home.jsx'));
const Orders = page(() => import('./pages/admin/Orders.jsx'));
const LiveMap = page(() => import('./pages/admin/LiveMap.jsx'));
const Clients = page(() => import('./pages/admin/Clients.jsx'));
const Riders = page(() => import('./pages/admin/Riders.jsx'));
const Pricing = page(() => import('./pages/admin/Pricing.jsx'));
const Zones = page(() => import('./pages/admin/Zones.jsx'));
const Feedback = page(() => import('./pages/admin/Feedback.jsx'));
const Analytics = page(() => import('./pages/admin/Analytics.jsx'));
const Audit = page(() => import('./pages/admin/Audit.jsx'));
const Settings = page(() => import('./pages/admin/Settings.jsx'));

const NAV = {
  client: [['/', 'My orders'], ['/new', 'New order'], ['/addresses', 'Addresses'], ['/profile', 'Profile']],
  rider: [['/', 'Jobs'], ['/earnings', 'Earnings'], ['/profile', 'Profile']],
  admin: [['/', 'Dashboard'], ['/orders', 'Orders'], ['/map', 'Live map'], ['/clients', 'Clients'], ['/riders', 'Riders'],
    ['/pricing', 'Pricing'], ['/zones', 'Zones'], ['/feedback', 'Feedback'], ['/analytics', 'Analytics'],
    ['/audit', 'Audit log'], ['/settings', 'Settings'], ['/profile', 'Profile']],
};
const ROUTES = {
  client: [['/', ClientHome], ['/new', NewOrder], ['/addresses', Addresses], ['/orders/:id', OrderDetail], ['/orders/:id/invoice', Invoice]],
  rider: [['/', RiderHome], ['/orders/:id', Job], ['/earnings', Earnings]],
  admin: [['/', AdminHome], ['/orders', Orders], ['/orders/new', NewOrder], ['/orders/:id', OrderDetail], ['/orders/:id/invoice', Invoice],
    ['/map', LiveMap], ['/clients', Clients], ['/riders', Riders], ['/pricing', Pricing], ['/zones', Zones], ['/feedback', Feedback],
    ['/analytics', Analytics], ['/audit', Audit], ['/settings', Settings]],
};

export default function App() {
  const { user } = useSession();
  if (user === undefined) return <p className="empty" role="status">Loading…</p>;
  if (!user) {
    return (
      <>
        <Routes>
          <Route path="/register" element={<Register />} />
          <Route path="*" element={<Login />} />
        </Routes>
        <Toasts />
      </>
    );
  }
  const content = (
    <Layout nav={NAV[user.role]}>
      <Suspense fallback={<p className="empty" role="status">Loading…</p>}>
        <Routes>
          {ROUTES[user.role].map(([path, Page]) => <Route key={path} path={path} element={<Page />} />)}
          <Route path="/profile" element={<Profile />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </Layout>
  );
  return (
    <>
      {user.role === 'rider' ? <RiderProvider key={user.id}>{content}</RiderProvider> : content}
      <Toasts />
    </>
  );
}
