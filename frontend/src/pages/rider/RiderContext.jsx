import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorNote, Modal, useAction } from '../../components/ui.jsx';
import { patch, post } from '../../lib/api.js';
import { money, slot } from '../../lib/format.js';
import { devicePosition, stepTowards } from '../../lib/gps.js';
import { useQuery, useSession, useSocketEvent } from '../../lib/session.jsx';

const Ctx = createContext(null);
export const useRider = () => useContext(Ctx);

const SIM_ALLOWED = import.meta.env.VITE_ENABLE_GPS_SIMULATOR === 'true';
const SIM_KEY = 'laundry.simulateGps';
const SIM_STEP_KM = 0.12;

export function RiderProvider({ children }) {
  const { socket, config } = useSession();
  const jobs = useQuery('/rider/assignments');
  const [sim, setSim] = useState(() => SIM_ALLOWED && localStorage.getItem(SIM_KEY) === '1');
  const [position, setPosition] = useState(null);
  const [gpsError, setGpsError] = useState(null);
  useSocketEvent(['assignment:offered', 'assignment:closed', 'order:status'], jobs.reload);

  const { data } = jobs;
  const available = data?.available ?? false;
  const active = data?.active ?? [];
  const target = active[0]?.destination ?? null;
  const live = useRef({});
  useEffect(() => { live.current = { target, position, start: data?.lastPosition, shop: config && { lat: config.shopLat, lng: config.shopLng } }; });

  const locate = useCallback(async () => {
    if (!sim) return devicePosition();
    const { position: at, target: to, start, shop } = live.current;
    const from = at ?? start ?? shop;
    if (!from) throw new Error('Still loading. Try again in a moment.');
    return to && at ? stepTowards(from, to, SIM_STEP_KM) : from;
  }, [sim]);

  // Location is shared only while on duty or on a job (SRS chapter 12).
  const tracking = available || active.length > 0;
  const every = active.length ? (sim ? 3000 : 7000) : (sim ? 15000 : 30000);
  useEffect(() => {
    if (!tracking || !socket) return undefined;
    let on = true;
    let busy = false;
    const send = async () => {
      if (busy) return;
      busy = true;
      try {
        const p = await locate();
        if (!on) return;
        setPosition(p);
        setGpsError(null);
        socket.volatile.emit('rider:location', { ...p, ts: Date.now() });
      } catch (err) {
        if (on) setGpsError(err);
      } finally {
        busy = false;
      }
    };
    send();
    const t = setInterval(send, every);
    return () => { on = false; clearInterval(t); };
  }, [tracking, socket, locate, every]);

  const setDuty = async (on) => {
    if (on) setPosition(await locate()); // asks for permission first: no location, no jobs
    await patch('/rider/availability', { available: on });
    setGpsError(null);
    await jobs.reload();
  };
  const toggleSim = () => {
    localStorage.setItem(SIM_KEY, sim ? '0' : '1');
    setPosition(null);
    setGpsError(null);
    setSim(!sim);
  };

  return (
    <Ctx.Provider value={{ jobs, available, active, position, gpsError, setDuty, sim, toggleSim, simAllowed: SIM_ALLOWED }}>
      {children}
      {data?.offer && <Offer key={data.offer.assignmentId} offer={data.offer} reload={jobs.reload} />}
    </Ctx.Provider>
  );
}

export function Offer({ offer, reload }) {
  const { config, toast } = useSession();
  const navigate = useNavigate();
  const [deadline] = useState(() => Date.now() + offer.expiresInSec * 1000);
  const [total] = useState(offer.expiresInSec || 1);
  const [left, setLeft] = useState(offer.expiresInSec);
  const act = useAction();
  useEffect(() => { navigator.vibrate?.([200, 100, 200]); }, []);
  useEffect(() => {
    const t = setInterval(() => {
      const s = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) { clearInterval(t); setTimeout(reload, 1200); }
    }, 250);
    return () => clearInterval(t);
  }, [deadline, reload]);
  const answer = (accept) => act.run(async () => {
    try {
      await post(`/assignments/${offer.assignmentId}/${accept ? 'accept' : 'reject'}`);
      if (accept) navigate(`/orders/${offer.orderId}`);
    } catch (err) {
      if (err.status !== 409) throw err;
      toast(err.message, 'bad');
    }
    await reload();
  });
  return (
    <Modal title={offer.leg === 'pickup' ? 'New pickup' : 'New delivery'} dismissable={false} onClose={() => {}}>
      <div className="countdown"><i style={{ width: `${(left / total) * 100}%` }} /></div>
      <p role="timer"><b className="num">{left}</b> seconds to answer</p>
      <dl className="sum">
        <dt>Area</dt><dd><b>{offer.area}</b>, {offer.city}</dd>
        {offer.leg === 'pickup' && <><dt>Pickup slot</dt><dd>{slot(offer.slotStart, offer.slotEnd)}</dd></>}
        <dt>Weight</dt><dd>{offer.weightKg} kg</dd>
        {offer.etaMin != null && <><dt>Travel time</dt><dd>about {offer.etaMin} min</dd></>}
        {offer.urgency === 'express' && <><dt>Priority</dt><dd>Express</dd></>}
        <dt className="total">You earn</dt><dd className="total">{money(offer.pay, config?.currency)}</dd>
      </dl>
      <ErrorNote error={act.error} />
      <div className="half">
        <button type="button" className="btn big" disabled={act.busy || !left} onClick={() => answer(false)}>Reject</button>
        <button type="button" className="btn primary big" disabled={act.busy || !left} onClick={() => answer(true)}>Accept</button>
      </div>
    </Modal>
  );
}
