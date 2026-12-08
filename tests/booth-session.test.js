import assert from 'node:assert/strict';
import test from 'node:test';
import { createBoothSession } from '../src/booth-session.js';

class FakeDataChannel {
  constructor(label) {
    this.label = label;
    this.readyState = 'connecting';
    this.sent = [];
  }

  send(message) {
    this.sent.push(message);
  }

  close() {
    this.readyState = 'closed';
  }
}

class FakePeerConnection {
  static instances = [];

  constructor(configuration) {
    this.configuration = configuration;
    this.localTracks = [];
    this.localDescriptions = [];
    this.remoteDescriptions = [];
    this.candidates = [];
    this.connectionState = 'new';
    this.dataChannel = null;
    FakePeerConnection.instances.push(this);
  }

  addTrack(track, stream) {
    this.localTracks.push({ track, stream });
  }

  createDataChannel(label) {
    this.dataChannel = new FakeDataChannel(label);
    return this.dataChannel;
  }

  async createOffer(options) {
    this.offerOptions = options;
    return { type: 'offer', sdp: 'local-offer' };
  }

  async createAnswer() {
    return { type: 'answer', sdp: 'local-answer' };
  }

  async setLocalDescription(description) {
    this.localDescriptions.push(description);
    this.localDescription = description;
  }

  async setRemoteDescription(description) {
    this.remoteDescriptions.push(description);
    this.remoteDescription = description;
  }

  async addIceCandidate(candidate) {
    this.candidates.push(candidate);
  }

  close() {
    this.closed = true;
  }
}

class FakeChannel {
  constructor(topic, options) {
    this.topic = topic;
    this.options = options;
    this.handlers = new Map();
    this.messages = [];
    this.presence = {};
  }

  on(type, filter, callback) {
    this.handlers.set(`${type}:${filter.event}`, callback);
    return this;
  }

  subscribe(callback) {
    this.subscriptionCallback = callback;
    return this;
  }

  async track(payload) {
    this.trackedPayload = payload;
    return 'ok';
  }

  presenceState() {
    return this.presence;
  }

  async send(message) {
    this.messages.push(message);
    return 'ok';
  }

  async unsubscribe() {
    this.unsubscribed = true;
    return 'ok';
  }

  syncPresence(presence) {
    this.presence = presence;
    this.handlers.get('presence:sync')?.({});
  }

  receiveSignal(payload) {
    this.handlers.get('broadcast:signal')?.({ payload });
  }

  receiveRoomClosed(payload) {
    this.handlers.get('broadcast:room-closed')?.({ payload });
  }
}

function createFixture({
  createdBy = 'self',
  onDataMessage = () => {},
  onRoomClosed = () => {},
} = {}) {
  FakePeerConnection.instances = [];
  const channel = new FakeChannel('booth:room-id', {});
  const client = {
    channel(topic, options) {
      channel.topic = topic;
      channel.options = options;
      return channel;
    },
  };
  const states = [];
  const session = createBoothSession({
    client,
    room: { roomId: 'room-id', createdBy, partnerId: 'partner-id' },
    userId: 'self',
    localStream: { getTracks: () => [{ id: 'camera-track' }] },
    onRemoteStream: () => {},
    onDataMessage,
    onRoomClosed,
    onState: (state, error) => states.push({ state, error }),
  });

  return { channel, session, states };
}

async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
}

test('creator uses a private room channel and offers only after the partner is present', async (t) => {
  globalThis.RTCPeerConnection = FakePeerConnection;
  t.after(() => delete globalThis.RTCPeerConnection);
  const { channel, session } = createFixture();
  t.after(() => session.close());

  assert.equal(channel.topic, 'booth:room-id');
  assert.deepEqual(channel.options, { config: { private: true } });
  assert.equal(FakePeerConnection.instances.length, 1);
  const peer = FakePeerConnection.instances[0];
  assert.equal(peer.localTracks.length, 1);

  channel.subscriptionCallback('SUBSCRIBED');
  await settle();
  assert.equal(channel.messages.length, 0);

  channel.syncPresence({ partner: [{ userId: 'partner-id' }] });
  await settle();
  assert.equal(peer.dataChannel.label, 'kedip-booth-sync');
  assert.deepEqual(peer.localDescriptions, [{ type: 'offer', sdp: 'local-offer' }]);
  assert.equal(channel.messages[0].payload.type, 'offer');

  peer.onicecandidate({ candidate: { toJSON: () => ({ candidate: 'local-candidate' }) } });
  await settle();
  assert.equal(channel.messages[1].payload.type, 'candidate');
  assert.deepEqual(channel.messages[1].payload.candidate, { candidate: 'local-candidate' });

  peer.dataChannel.readyState = 'open';
  session.sendData({ type: 'ping' });
  assert.equal(peer.dataChannel.sent[0], '{"type":"ping"}');
});

test('answerer handles a partner offer and returns an SDP answer', async (t) => {
  globalThis.RTCPeerConnection = FakePeerConnection;
  t.after(() => delete globalThis.RTCPeerConnection);
  const { channel, session } = createFixture({ createdBy: 'partner-id' });
  t.after(() => session.close());
  const peer = FakePeerConnection.instances[0];

  channel.subscriptionCallback('SUBSCRIBED');
  await settle();
  channel.receiveSignal({
    senderId: 'partner-id',
    type: 'candidate',
    candidate: { candidate: 'remote-candidate' },
  });
  channel.receiveSignal({
    senderId: 'partner-id',
    type: 'offer',
    description: { type: 'offer', sdp: 'remote-offer' },
  });
  await settle();

  assert.deepEqual(peer.remoteDescriptions, [{ type: 'offer', sdp: 'remote-offer' }]);
  assert.deepEqual(peer.candidates, [{ candidate: 'remote-candidate' }]);
  assert.deepEqual(peer.localDescriptions, [{ type: 'answer', sdp: 'local-answer' }]);
  assert.equal(channel.messages[0].payload.type, 'answer');
});

test('signals from an unexpected user are rejected', async (t) => {
  globalThis.RTCPeerConnection = FakePeerConnection;
  t.after(() => delete globalThis.RTCPeerConnection);
  const { channel, session, states } = createFixture({ createdBy: 'partner-id' });
  t.after(() => session.close());
  const peer = FakePeerConnection.instances[0];

  channel.subscriptionCallback('SUBSCRIBED');
  channel.receiveSignal({
    senderId: 'unrelated-user',
    type: 'offer',
    description: { type: 'offer', sdp: 'untrusted-offer' },
  });
  await settle();

  assert.equal(peer.remoteDescriptions.length, 0);
  assert.ok(states.some(({ state }) => state === 'error'));
});

test('answerer receives and sends JSON over the negotiated sync channel', async (t) => {
  globalThis.RTCPeerConnection = FakePeerConnection;
  t.after(() => delete globalThis.RTCPeerConnection);
  const messages = [];
  const { channel, session } = createFixture({
    createdBy: 'partner-id',
    onDataMessage: (message) => messages.push(message),
  });
  t.after(() => session.close());
  const peer = FakePeerConnection.instances[0];
  const dataChannel = new FakeDataChannel('kedip-booth-sync');
  dataChannel.readyState = 'open';

  channel.subscriptionCallback('SUBSCRIBED');
  peer.ondatachannel({ channel: dataChannel });
  dataChannel.onmessage({ data: '{"type":"capture"}' });
  session.sendData({ type: 'ready' });

  assert.deepEqual(messages, [{ type: 'capture' }]);
  assert.deepEqual(dataChannel.sent, ['{"type":"ready"}']);
});

test('initial connection timeout is surfaced after thirty seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.RTCPeerConnection = FakePeerConnection;
  t.after(() => delete globalThis.RTCPeerConnection);
  const { channel, session, states } = createFixture();
  t.after(() => session.close());

  channel.subscriptionCallback('SUBSCRIBED');
  t.mock.timers.tick(30_000);

  assert.ok(states.some(({ state, error }) => state === 'error' && /terlalu lama/i.test(error.message)));
});

test('room closure broadcast reaches the partner even without an open data channel', async (t) => {
  globalThis.RTCPeerConnection = FakePeerConnection;
  t.after(() => delete globalThis.RTCPeerConnection);
  const closedRooms = [];
  const { channel, session } = createFixture({
    onRoomClosed: (roomId) => closedRooms.push(roomId),
  });
  t.after(() => session.close());

  channel.receiveRoomClosed({
    senderId: 'partner-id',
    roomId: 'room-id',
  });

  assert.deepEqual(closedRooms, ['room-id']);
  await session.sendRoomClosed();
  assert.equal(channel.messages.at(-1).event, 'room-closed');
  assert.equal(channel.messages.at(-1).payload.roomId, 'room-id');
});

test('creator attempts ICE restart and reports reconnect timeout after twenty seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.RTCPeerConnection = FakePeerConnection;
  t.after(() => delete globalThis.RTCPeerConnection);
  const { channel, session, states } = createFixture();
  t.after(() => session.close());
  const peer = FakePeerConnection.instances[0];

  channel.subscriptionCallback('SUBSCRIBED');
  channel.syncPresence({ partner: [{ userId: 'partner-id' }] });
  await settle();
  peer.connectionState = 'disconnected';
  peer.onconnectionstatechange();
  await settle();

  assert.deepEqual(peer.offerOptions, { iceRestart: true });
  t.mock.timers.tick(20_000);
  assert.ok(states.some(({ state, error }) => state === 'error' && /terputus/i.test(error.message)));
});

test('channel failure is surfaced and closing cleans up the peer and subscription', async (t) => {
  globalThis.RTCPeerConnection = FakePeerConnection;
  t.after(() => delete globalThis.RTCPeerConnection);
  const { channel, session, states } = createFixture();
  const peer = FakePeerConnection.instances[0];

  channel.subscriptionCallback('CHANNEL_ERROR');
  assert.ok(states.some(({ state }) => state === 'error'));
  await session.close();

  assert.equal(peer.closed, true);
  assert.equal(channel.unsubscribed, true);
});
