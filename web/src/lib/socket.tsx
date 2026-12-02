import { useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';

const SocketContext = createContext<Socket | null>(null);

/** One socket per signed-in session. Events are "something changed" signals; data is re-fetched over REST. */
export function SocketProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const qc = useQueryClient();

  useEffect(() => {
    const s = io({ path: '/socket.io', withCredentials: true, transports: ['websocket', 'polling'] });
    s.on('notification:new', () => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    });
    s.on('access:changed', () => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.invalidateQueries({ queryKey: ['project'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    });
    setSocket(s);
    return () => {
      s.disconnect();
    };
  }, [userId, qc]);

  return <SocketContext.Provider value={socket}>{children}</SocketContext.Provider>;
}

export function useSocket() {
  return useContext(SocketContext);
}

/** Joins a project's room (re-joining after reconnects) and invalidates board data on change. */
export function useProjectRoom(projectId: string, onChange: (event: string, payload: { taskId?: string }) => void) {
  const socket = useSocket();
  const handler = useRef(onChange);
  handler.current = onChange;

  useEffect(() => {
    if (!socket) return;
    const join = () => socket.emit('project:join', projectId);
    join();
    socket.on('connect', join);
    const onBoard = (p: object) => handler.current('board:changed', p);
    const onComments = (p: object) => handler.current('comments:changed', p);
    socket.on('board:changed', onBoard);
    socket.on('comments:changed', onComments);
    return () => {
      socket.off('connect', join);
      socket.off('board:changed', onBoard);
      socket.off('comments:changed', onComments);
      socket.emit('project:leave');
    };
  }, [socket, projectId]);
}
