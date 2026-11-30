'use client';

import { useEffect, useRef, useState } from 'react';
import { getFastApiBaseUrl } from '@/lib/api/client';

export type RealtimeStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'offline';

export type RealtimeEvent = {
  type: string;
  entity_id?: string;
  group_id?: string;
  version?: number;
  timestamp?: number;
  payload?: Record<string, unknown>;
};

type EventListener = (event: RealtimeEvent) => void;
type StatusListener = (status: RealtimeStatus) => void;

export function getWebSocketUrl(): string | null {
  const configured = process.env.NEXT_PUBLIC_WS_URL || process.env.VITE_WS_URL || '';
  if (configured) {
    return `${configured.replace(/\/+$/, '')}/ws`;
  }
  const httpBase = getFastApiBaseUrl();
  if (!httpBase) return null;
  const wsBase = httpBase.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  return `${wsBase}/ws`;
}

class RealtimeClient {
  private socket: WebSocket | null = null;
  private listeners = new Set<EventListener>();
  private statusListeners = new Set<StatusListener>();
  private status: RealtimeStatus = 'disconnected';
  private activeSubscribers = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private manualClose = false;
  private onlineBound = false;
  private ticketRequest: AbortController | null = null;

  private setStatus(next: RealtimeStatus) {
    if (this.status === next) return;
    this.status = next;
    for (const listener of this.statusListeners) {
      listener(next);
    }
  }

  getStatus(): RealtimeStatus {
    return this.status;
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    this.activeSubscribers++;
    this.ensureConnected();
    return () => {
      this.listeners.delete(listener);
      this.activeSubscribers = Math.max(0, this.activeSubscribers - 1);
      if (this.activeSubscribers === 0) {
        this.disconnect();
      }
    };
  }

  subscribeStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private bindNetworkEvents() {
    if (this.onlineBound || typeof window === 'undefined') return;
    this.onlineBound = true;
    window.addEventListener('online', () => {
      if (this.activeSubscribers > 0) {
        this.reconnectAttempt = 0;
        this.clearTimers();
        this.openSocket();
      }
    });
    window.addEventListener('offline', () => {
      this.clearTimers();
      this.ticketRequest?.abort();
      this.ticketRequest = null;
      this.setStatus('offline');
      if (this.socket) {
        this.manualClose = true;
        this.socket.close();
        this.socket = null;
      }
    });
  }

  private clearTimers() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private ensureConnected() {
    if (typeof window === 'undefined') return;
    this.bindNetworkEvents();
    if (!navigator.onLine) {
      this.setStatus('offline');
      return;
    }
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.openSocket();
  }

  private async openSocket() {
    if (typeof window === 'undefined' || !navigator.onLine || this.activeSubscribers === 0 ||
        this.ticketRequest || this.socket) return;
    const wsUrl = getWebSocketUrl();
    if (!wsUrl) return;
    this.clearTimers();
    this.manualClose = false;
    this.setStatus(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

    const controller = new AbortController();
    this.ticketRequest = controller;
    let ticket: string;
    try {
      const ticketRes = await fetch('/api/auth/realtime-token?purpose=ws', {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (ticketRes.status === 401 || ticketRes.status === 403) {
        this.setStatus('disconnected');
        return;
      }
      if (!ticketRes.ok) throw new Error('Ticket unavailable');
      const data = (await ticketRes.json()) as { token?: string };
      if (!data.token) throw new Error('Ticket missing');
      ticket = data.token;
    } catch {
      if (!controller.signal.aborted) this.scheduleReconnect();
      return;
    } finally {
      if (this.ticketRequest === controller) this.ticketRequest = null;
    }

    if (controller.signal.aborted || this.activeSubscribers === 0 || !navigator.onLine) return;

    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl, ['pary-v1', `ticket.${ticket}`]);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = ws;

    ws.onopen = () => {
      this.reconnectAttempt = 0;
      this.setStatus('connected');
      this.pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25000);
    };

    ws.onmessage = (message) => {
      try {
        const parsed = JSON.parse(String(message.data)) as RealtimeEvent;
        if (parsed.type === 'pong') return;
        for (const listener of this.listeners) {
          listener(parsed);
        }
      } catch {
        // Ignore malformed non-JSON frames
      }
    };

    ws.onclose = (event) => {
      if (this.socket !== ws) return;
      this.clearTimers();
      this.socket = null;
      if (this.manualClose || this.activeSubscribers === 0) {
        this.setStatus(navigator.onLine ? 'disconnected' : 'offline');
        return;
      }
      // 4401 = Unauthorized, 4403 = Origin forbidden -> do not spin infinitely
      if (event.code === 4401 || event.code === 4403) {
        this.setStatus('disconnected');
        return;
      }
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose handles cleanup and exponential backoff
    };
  }

  private scheduleReconnect() {
    if (this.activeSubscribers === 0 || !navigator.onLine) {
      this.setStatus(navigator.onLine ? 'disconnected' : 'offline');
      return;
    }
    this.setStatus('reconnecting');
    const base = Math.min(30000, 1000 * 2 ** this.reconnectAttempt);
    const jitter = Math.floor(Math.random() * 400);
    this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 6);
    this.reconnectTimer = setTimeout(() => {
      this.openSocket();
    }, base + jitter);
  }

  disconnect() {
    this.manualClose = true;
    this.clearTimers();
    this.ticketRequest?.abort();
    this.ticketRequest = null;
    if (this.socket) {
      this.socket.close(1000, 'Client disconnect');
      this.socket = null;
    }
    this.reconnectAttempt = 0;
    this.setStatus('disconnected');
  }
}

export const realtimeClient = new RealtimeClient();

export function useRealtime(enabled: boolean, onEvent: (event: RealtimeEvent) => void): RealtimeStatus {
  const callbackRef = useRef(onEvent);
  const [status, setStatus] = useState<RealtimeStatus>(() => realtimeClient.getStatus());

  useEffect(() => {
    callbackRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    const unsubStatus = realtimeClient.subscribeStatus(setStatus);
    if (!enabled) {
      return () => {
        unsubStatus();
      };
    }
    const unsubEvents = realtimeClient.subscribe((event) => {
      callbackRef.current(event);
    });
    return () => {
      unsubEvents();
      unsubStatus();
    };
  }, [enabled]);

  return status;
}
