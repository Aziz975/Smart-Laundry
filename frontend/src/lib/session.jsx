import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import * as http from './api.js';

const Ctx = createContext(null);
export const useSession = () => useContext(Ctx);

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL ?? 'http://localhost:5000';

export function SessionProvider({ children }) {
  const [user, setUser] = useState(undefined); // undefined = still checking, null = signed out
  const [config, setConfig] = useState(null);
  const [socket, setSocket] = useState(null);
  const [online, setOnline] = useState(true);
  const [toasts, setToasts] = useState([]);

  const toast = useCallback((text, tone = 'info') => {
    const id = Math.random();
    setToasts((list) => [...list.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 5000);
  }, []);

  useEffect(() => {
    http.setSignedOutHandler(() => setUser(null));
    http.refreshSession().then(setUser, () => setUser(null));
  }, []);

  const userId = user?.id;
  useEffect(() => {
    if (!userId) return undefined;
    let live = true;
    http.api('/config').then((c) => live && setConfig(c), () => {});
    const s = io(SOCKET_URL, {
      auth: (cb) => { http.freshToken().then((token) => cb({ token }), () => cb({})); },
    });
    let retry;
    // The server ends a connection when its token runs out. Socket.IO leaves reconnecting to us then.
    const reconnect = () => { retry = setTimeout(() => s.connect(), 2000); };
    s.on('connect', () => setOnline(true));
    s.on('disconnect', (reason) => {
      if (reason === 'io client disconnect') return;
      if (reason === 'io server disconnect') reconnect();
      else setOnline(false);
    });
    s.on('connect_error', () => {
      setOnline(false);
      if (!s.active) reconnect();
    });
    setSocket(s);
    return () => {
      live = false;
      clearTimeout(retry);
      s.disconnect();
      setSocket(null);
    };
  }, [userId]);

  const value = useMemo(() => ({
    user, config, socket, online, toast, toasts,
    async login(body) { setUser(await http.login(body)); },
    async register(body) { setUser(await http.register(body)); },
    async logout() { await http.logout(); setUser(null); },
    setUser,
  }), [user, config, socket, online, toast, toasts]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Runs handler for each named socket event while the component is mounted. */
export function useSocketEvent(events, handler) {
  const { socket } = useSession();
  const ref = useRef(handler);
  useEffect(() => { ref.current = handler; });
  const names = [].concat(events).join(' ');
  useEffect(() => {
    if (!socket) return undefined;
    const pairs = names.split(' ').map((name) => [name, (p) => ref.current(p, name)]);
    pairs.forEach(([n, f]) => socket.on(n, f));
    return () => pairs.forEach(([n, f]) => socket.off(n, f));
  }, [socket, names]);
}

const base = (path) => path?.split('?')[0];

/** Loads a GET endpoint. Keeps data on screen while filters or pages change, and reloads after a reconnect. */
export function useQuery(path) {
  const [state, setState] = useState({ path: null, data: null, error: null });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    latest.current += 1;
    const mine = latest.current;
    try {
      const data = await http.api(path);
      if (mine === latest.current) setState({ path, data, error: null });
    } catch (error) {
      if (mine === latest.current) setState((s) => ({ path, data: base(s.path) === base(path) ? s.data : null, error }));
    }
  }, [path]);
  useEffect(() => {
    reload();
    return () => { latest.current += 1; };
  }, [reload]);
  useSocketEvent('connect', reload);
  const same = base(state.path) === base(path); // never show one order's data on another's page
  return { data: same ? state.data : null, error: same ? state.error : null, loading: state.path !== path && Boolean(path), reload };
}
