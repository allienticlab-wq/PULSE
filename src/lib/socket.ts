import { io, type Socket } from 'socket.io-client';
import { getFreshIdToken } from './firebase.ts';

let socketInstance: Socket | null = null;

export async function connectPulseSocket(): Promise<Socket> {
  if (socketInstance?.connected) {
    return socketInstance;
  }

  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }

  const token = await getFreshIdToken();

  const socket = io(window.location.origin, {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
    auth: (cb) => {
      getFreshIdToken()
        .then((fresh) => cb({ token: fresh }))
        .catch(() => cb({ token }));
    },
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 600,
    reconnectionDelayMax: 5000,
  });

  socketInstance = socket;
  return socket;
}

export function getPulseSocket(): Socket | null {
  return socketInstance;
}

export function disconnectPulseSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}
