import { io, type Socket } from 'socket.io-client';
import { getFreshIdToken } from './firebase.ts';

let socketInstance: Socket | null = null;
let pendingCreate: Promise<Socket> | null = null;

export async function connectPulseSocket(): Promise<Socket> {
  if (socketInstance) {
    if (!socketInstance.connected && !socketInstance.active) {
      socketInstance.connect();
    }
    return socketInstance;
  }

  if (pendingCreate) {
    return pendingCreate;
  }

  pendingCreate = (async () => {
    const token = await getFreshIdToken();

    const socket = io(window.location.origin, {
      path: '/socket.io',
      // Connect over direct WebSocket first for lowest signaling latency, with automatic polling fallback behind strict proxies
      transports: ['websocket', 'polling'],
      withCredentials: true,
      auth: (cb) => {
        getFreshIdToken()
          .then((fresh) => cb({ token: fresh }))
          .catch(() => cb({ token }));
      },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 5000,
      timeout: 12000,
    });

    socketInstance = socket;
    return socket;
  })();

  try {
    return await pendingCreate;
  } finally {
    pendingCreate = null;
  }
}

export async function ensureSocketConnected(timeoutMs = 8000): Promise<Socket> {
  const socket = await connectPulseSocket();
  if (socket.connected) {
    return socket;
  }

  return new Promise<Socket>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Real-time signaling connection timed out. Check your internet connection.'));
    }, timeoutMs);

    const onConnect = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(socket);
    };

    const onConnectError = (err: Error) => {
      if (settled) return;
      // Only fail fast on explicit auth rejection; transient network errors will keep retrying until timeout
      if (err?.message === 'Unauthorized') {
        settled = true;
        cleanup();
        reject(new Error('Session expired. Please sign in again to place calls.'));
      }
    };

    const cleanup = () => {
      window.clearTimeout(timer);
      socket.off('connect', onConnect);
      socket.off('connect_error', onConnectError);
    };

    socket.on('connect', onConnect);
    socket.on('connect_error', onConnectError);
    if (!socket.connected && !socket.active) {
      socket.connect();
    }
  });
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
