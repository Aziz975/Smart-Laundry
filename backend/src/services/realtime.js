// Thin wrapper so services can emit without knowing about the server. No-op until attached.
let io = null;

export const attachIo = (server) => { io = server; };
export const emitTo = (rooms, event, payload) => { io?.to(rooms).emit(event, payload); };
export const disconnectUser = (userId) => { io?.in(`user:${userId}`).disconnectSockets(true); };
