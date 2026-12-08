const CONNECTION_TIMEOUT_MS = 30_000;
const ICE_RESTART_TIMEOUT_MS = 20_000;
const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];

function getError(error, fallback) {
  return error instanceof Error ? error : new Error(fallback);
}

export function createBoothSession({
  client,
  room,
  userId,
  localStream,
  onRemoteStream,
  onDataMessage,
  onRoomClosed = () => {},
  onState,
}) {
  if (typeof globalThis.RTCPeerConnection !== 'function') {
    throw new Error('Browser ini tidak mendukung koneksi video bilik.');
  }

  const topic = `booth:${room.roomId}`;
  const isOfferer = room.createdBy === userId;
  const peer = new globalThis.RTCPeerConnection({ iceServers: ICE_SERVERS });
  const channel = client.channel(topic, { config: { private: true } });
  const pendingCandidates = [];
  let dataChannel;
  let closed = false;
  let offerStarted = false;
  let initialConnectionTimer;
  let iceRestartTimer;
  let iceRestartAttempted = false;

  function reportError(error, fallback) {
    onState('error', getError(error, fallback));
  }

  function clearConnectionTimers() {
    clearTimeout(initialConnectionTimer);
    clearTimeout(iceRestartTimer);
    initialConnectionTimer = undefined;
    iceRestartTimer = undefined;
  }

  function setDataChannel(nextChannel) {
    dataChannel = nextChannel;
    dataChannel.onmessage = (event) => {
      try {
        onDataMessage(JSON.parse(event.data));
      } catch (error) {
        reportError(error, 'Pesan sinkronisasi tidak bisa dibaca.');
      }
    };
  }

  async function sendSignal(type, fields) {
    if (closed) {
      return;
    }

    const status = await channel.send({
      type: 'broadcast',
      event: 'signal',
      payload: { senderId: userId, type, ...fields },
    });
    if (status !== 'ok') {
      throw new Error('Sinyal bilik tidak terkirim. Coba sambungkan ulang.');
    }
  }

  async function createOffer(iceRestart = false) {
    if (!isOfferer || closed || (offerStarted && !iceRestart)) {
      return;
    }

    offerStarted = true;
    if (!dataChannel) {
      setDataChannel(peer.createDataChannel('kedip-booth-sync'));
    }

    const description = await peer.createOffer(iceRestart ? { iceRestart: true } : undefined);
    await peer.setLocalDescription(description);
    await sendSignal('offer', { description: peer.localDescription });
  }

  async function flushCandidates() {
    while (pendingCandidates.length > 0) {
      await peer.addIceCandidate(pendingCandidates.shift());
    }
  }

  async function handleSignal(event) {
    const message = event?.payload;
    if (!message || message.senderId !== room.partnerId) {
      reportError(new Error('Sinyal dari akun yang tidak dikenal ditolak.'));
      return;
    }

    try {
      if (message.type === 'offer' && message.description?.type === 'offer' && !isOfferer) {
        await peer.setRemoteDescription(message.description);
        await flushCandidates();
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        await sendSignal('answer', { description: peer.localDescription });
        return;
      }

      if (message.type === 'answer' && message.description?.type === 'answer' && isOfferer) {
        await peer.setRemoteDescription(message.description);
        await flushCandidates();
        return;
      }

      if (message.type === 'candidate' && message.candidate) {
        if (peer.remoteDescription) {
          await peer.addIceCandidate(message.candidate);
        } else {
          pendingCandidates.push(message.candidate);
        }
        return;
      }

      reportError(new Error('Sinyal bilik tidak valid.'));
    } catch (error) {
      reportError(error, 'Koneksi dengan pasangan gagal.');
    }
  }

  function peerIsPresent() {
    return Object.values(channel.presenceState())
      .flat()
      .some((presence) => presence.userId === room.partnerId);
  }

  channel.on('broadcast', { event: 'signal' }, (event) => {
    void handleSignal(event);
  });
  channel.on('broadcast', { event: 'room-closed' }, (event) => {
    const message = event?.payload;
    if (
      message?.roomId === room.roomId
      && message.senderId === room.partnerId
    ) {
      onRoomClosed(message.roomId);
    }
  });
  channel.on('presence', { event: 'sync' }, () => {
    if (isOfferer && peerIsPresent()) {
      void createOffer().catch((error) => reportError(error, 'Tawaran video tidak terkirim.'));
    }
  });

  peer.ontrack = (event) => {
    if (event.streams?.[0]) {
      onRemoteStream(event.streams[0]);
    }
  };
  peer.onicecandidate = (event) => {
    if (event.candidate) {
      void sendSignal('candidate', { candidate: event.candidate.toJSON?.() ?? event.candidate })
        .catch((error) => reportError(error, 'Kandidat koneksi tidak terkirim.'));
    }
  };
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === 'connected') {
      clearConnectionTimers();
      iceRestartAttempted = false;
      onState('active');
      return;
    }

    if (peer.connectionState === 'disconnected' || peer.connectionState === 'failed') {
      onState('connecting');
      if (initialConnectionTimer) {
        clearTimeout(initialConnectionTimer);
        initialConnectionTimer = undefined;
      }
      if (!iceRestartTimer) {
        iceRestartTimer = setTimeout(() => {
          reportError(new Error('Koneksi terputus. Coba sambungkan ulang.'));
        }, ICE_RESTART_TIMEOUT_MS);
      }
      if (isOfferer && !iceRestartAttempted) {
        iceRestartAttempted = true;
        void createOffer(true).catch((error) => reportError(error, 'Percobaan sambung ulang gagal.'));
      }
    }
  };

  for (const track of localStream.getTracks()) {
    peer.addTrack(track, localStream);
  }
  if (!isOfferer) {
    peer.ondatachannel = (event) => setDataChannel(event.channel);
  }

  channel.subscribe((status) => {
    if (status === 'SUBSCRIBED') {
      onState('connecting');
      initialConnectionTimer = setTimeout(() => {
        reportError(new Error('Koneksi ke pasangan memakan waktu terlalu lama.'));
      }, CONNECTION_TIMEOUT_MS);
      void channel.track({ userId }).then((trackStatus) => {
        if (trackStatus !== 'ok') {
          reportError(new Error('Status kehadiran tidak terkirim.'));
        }
      }).catch((error) => reportError(error, 'Status kehadiran tidak terkirim.'));
      return;
    }

    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      reportError(new Error('Koneksi sinyal bilik terputus. Coba gabung lagi.'));
    }
  });

  return {
    sendData(message) {
      if (!dataChannel || dataChannel.readyState !== 'open') {
        throw new Error('Kanal sinkronisasi pasangan belum siap.');
      }
      dataChannel.send(JSON.stringify(message));
    },
    async sendRoomClosed() {
      if (closed) {
        return;
      }
      const status = await channel.send({
        type: 'broadcast',
        event: 'room-closed',
        payload: { senderId: userId, roomId: room.roomId },
      });
      if (status !== 'ok') {
        throw new Error('Status penutupan bilik tidak terkirim.');
      }
    },
    async close() {
      if (closed) {
        return;
      }
      closed = true;
      clearConnectionTimers();
      peer.close();
      const status = await channel.unsubscribe();
      if (status !== 'ok') {
        const error = new Error('Koneksi sinyal bilik belum terputus sepenuhnya.');
        reportError(error);
        throw error;
      }
      onState('closed');
    },
  };
}
