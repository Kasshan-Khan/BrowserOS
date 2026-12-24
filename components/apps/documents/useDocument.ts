'use client';

import { useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import type { Socket } from 'socket.io-client';

// Keeps a document in step with the server and everyone else who has it open.
// Edits go out in small batches. Whatever could not be sent (no connection, a
// server restart) is sent when the document is joined again: both sides then
// compare what they have, so nothing is lost or applied twice.

export type Access = 'OWNER' | 'EDITOR' | 'VIEWER';

export interface Peer {
  peerId: string;
  userId: string;
  name: string;
}

export type SaveState = 'saved' | 'saving' | 'offline';

type Bytes = ArrayBuffer | Uint8Array;
type JoinResponse =
  | { ok: true; state: Bytes; access: Access; name: string; peers: Peer[] }
  | { ok: false; gone?: boolean; error?: string };

const REMOTE = 'remote';
const SEND_ALONE_MS = 800;
const SEND_TOGETHER_MS = 150;

const toBytes = (data: Bytes) => (data instanceof Uint8Array ? data : new Uint8Array(data));

function hasChanges(update: Uint8Array): boolean {
  const { structs, ds } = Y.decodeUpdate(update);
  return structs.length > 0 || ds.clients.size > 0;
}

export function useDocument(socket: Socket | null, nodeId: string) {
  const [doc, setDoc] = useState<Y.Doc | null>(null); // set once it is loaded
  const [access, setAccess] = useState<Access>('VIEWER');
  const [name, setName] = useState('');
  const [peers, setPeers] = useState<Peer[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [gone, setGone] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [restart, setRestart] = useState(0);
  const unsent = useRef(false);

  useEffect(() => {
    if (!socket) return;
    const doc = new Y.Doc();
    let disposed = false;
    let joined = false;
    let canEdit = false;
    let together = false;
    let outgoing: Uint8Array[] = [];
    let inFlight = 0;
    let sendTimer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const showState = () => {
      const waiting = outgoing.length > 0 || inFlight > 0;
      unsent.current = waiting;
      if (!disposed) setSaveState(!socket.connected || !joined ? 'offline' : waiting ? 'saving' : 'saved');
    };

    const send = () => {
      clearTimeout(sendTimer);
      sendTimer = undefined;
      if (outgoing.length === 0 || !joined || !socket.connected) return;
      const update = outgoing.length === 1 ? outgoing[0] : Y.mergeUpdates(outgoing);
      outgoing = [];
      inFlight++;
      socket.timeout(10_000).emit('doc:update', { nodeId, update }, (err: Error | null, res?: { ok: boolean; rejoin?: boolean; error?: string }) => {
        inFlight--;
        if (!err && res?.ok) setError('');
        else if (res?.error) setError(`Not saved: ${res.error}`);
        else if (!disposed && socket.connected) join(); // sends what the server is missing
        showState();
      });
    };

    const join = () => {
      clearTimeout(retryTimer);
      joined = false;
      socket.timeout(15_000).emit('doc:join', { nodeId }, (err: Error | null, res?: JoinResponse) => {
        if (disposed) return;
        if (err || !res || (!res.ok && !res.gone)) {
          if (res && !res.ok) setError(res.error ?? 'Could not load the document');
          retryTimer = setTimeout(() => { if (socket.connected) join(); }, 3000);
          return;
        }
        if (!res.ok) {
          setGone(res.error ?? 'This document is not available');
          return;
        }
        const server = toBytes(res.state);
        const missing = Y.encodeStateAsUpdate(doc, Y.encodeStateVectorFromUpdate(server));
        canEdit = res.access !== 'VIEWER';
        if (!canEdit && hasChanges(missing)) return setRestart((n) => n + 1); // edits that can no longer be sent
        Y.applyUpdate(doc, server, REMOTE);
        joined = true;
        outgoing = hasChanges(missing) ? [missing] : [];
        send();
        together = res.peers.length > 0;
        setAccess(res.access);
        setName(res.name);
        setPeers(res.peers);
        setError('');
        setGone(null);
        setDoc(doc);
        showState();
      });
    };

    const onLocalUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE || !canEdit) return;
      outgoing.push(update);
      sendTimer ??= setTimeout(send, together ? SEND_TOGETHER_MS : SEND_ALONE_MS);
      showState();
    };
    doc.on('update', onLocalUpdate);

    const mine = <T extends { nodeId: string }>(fn: (data: T) => void) => (data: T) => { if (data?.nodeId === nodeId) fn(data); };
    const onUpdate = mine<{ nodeId: string; update: Bytes }>(({ update }) => Y.applyUpdate(doc, toBytes(update), REMOTE));
    const onPeerJoined = mine<{ nodeId: string; peer: Peer }>(({ peer }) => {
      together = true;
      setPeers((all) => [...all.filter((p) => p.peerId !== peer.peerId), peer]);
    });
    const onPeerLeft = mine<{ nodeId: string; peerId: string }>(({ peerId }) =>
      setPeers((all) => {
        const rest = all.filter((p) => p.peerId !== peerId);
        together = rest.length > 0;
        return rest;
      }));
    const onRejoin = mine<{ nodeId: string }>(join);
    const onDisconnect = () => { joined = false; setPeers([]); showState(); };

    socket.on('connect', join);
    socket.on('disconnect', onDisconnect);
    socket.on('doc:update', onUpdate);
    socket.on('doc:peer_joined', onPeerJoined);
    socket.on('doc:peer_left', onPeerLeft);
    socket.on('doc:rejoin', onRejoin);
    window.addEventListener('pagehide', send);
    if (socket.connected) join();
    else showState();

    return () => {
      send();
      disposed = true;
      clearTimeout(sendTimer);
      clearTimeout(retryTimer);
      if (socket.connected) socket.emit('doc:leave', { nodeId });
      socket.off('connect', join);
      socket.off('disconnect', onDisconnect);
      socket.off('doc:update', onUpdate);
      socket.off('doc:peer_joined', onPeerJoined);
      socket.off('doc:peer_left', onPeerLeft);
      socket.off('doc:rejoin', onRejoin);
      window.removeEventListener('pagehide', send);
      doc.off('update', onLocalUpdate);
      setDoc(null);
      setPeers([]);
      doc.destroy();
    };
  }, [socket, nodeId, restart]);

  // Closing the tab now would lose edits that were not sent yet
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (unsent.current) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  return { doc, access, name, setName, peers, saveState, gone, error };
}
