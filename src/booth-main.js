import './styles.css';
import { getPartnerDashboard } from './partner-service.js';
import { getPartnerErrorMessage } from './partner-dashboard-state.js';
import {
  closeBoothRoom,
  createBoothRoom,
  getBoothErrorMessage,
  joinBoothRoom,
  normalizeBoothRoomCode,
  setBoothRoomState,
} from './booth-service.js';
import {
  calculateCaptureSkewMs,
  calculateClockOffset,
  captureCompositeFrame,
  createShotSchedule,
} from './booth-capture.js';
import { getBoothMediaErrorMessage, requestBoothMedia, stopBoothMedia } from './booth-media.js';
import { createBoothSession } from './booth-session.js';
import { createSupabaseClient } from './supabase-client.js';

const status = document.querySelector('#booth-status');
const lobby = document.querySelector('#booth-lobby');
const roomPanel = document.querySelector('#booth-session');
const createRoomButton = document.querySelector('#create-room');
const roomForm = document.querySelector('#room-form');
const roomCodeInput = document.querySelector('#room-code');
const joinRoomButton = document.querySelector('#join-room');
const roomCodeDisplay = document.querySelector('#room-code-display');
const roomLink = document.querySelector('#room-link');
const copyRoomLinkButton = document.querySelector('#copy-room-link');
const localVideo = document.querySelector('#local-video');
const remoteVideo = document.querySelector('#remote-video');
const localPlaceholder = document.querySelector('#local-video-placeholder');
const remotePlaceholder = document.querySelector('#remote-video-placeholder');
const startCameraButton = document.querySelector('#start-camera');
const microphoneToggle = document.querySelector('#microphone-toggle');
const remoteAudioToggle = document.querySelector('#remote-audio-toggle');
const startCaptureButton = document.querySelector('#start-capture');
const retryConnectionButton = document.querySelector('#retry-connection');
const closeRoomButton = document.querySelector('#close-room');
const countdown = document.querySelector('#booth-countdown');
const strip = document.querySelector('#booth-strip');

const scheduledTimers = new Set();
const pendingPings = new Map();
const clockSamples = [];
const captureRecords = new Map();

let client;
let authSubscription;
let currentUserId;
let partnerLinked = false;
let busy = false;
let activeRoom;
let localStream;
let remoteStream;
let boothSession;
let isCreator = false;
let connectionActive = false;
let connectionFailed = false;
let clockSyncStarted = false;
let clockOffsetMs = null;
let peerClockOffsetMs = null;
let pingSequence = 0;
let captureRunning = false;
let captureSkewFailed = false;
let peerCaptureFailure = false;
let resolveCaptureWait;
let stripObjectUrls = [];

function now() {
  return globalThis.performance?.now?.() ?? Date.now();
}

function schedule(callback, delayMs) {
  const timer = setTimeout(() => {
    scheduledTimers.delete(timer);
    callback();
  }, delayMs);
  scheduledTimers.add(timer);
  return timer;
}

function clearScheduledTimers() {
  for (const timer of scheduledTimers) {
    clearTimeout(timer);
  }
  scheduledTimers.clear();
}

function announce(message, tone = 'info') {
  status.textContent = message;
  status.dataset.tone = tone;
  status.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  status.setAttribute('aria-live', tone === 'error' ? 'assertive' : 'polite');
}

function setBusy(isBusy) {
  busy = isBusy;
  createRoomButton.disabled = isBusy || !partnerLinked;
  joinRoomButton.disabled = isBusy || !partnerLinked;
  roomCodeInput.disabled = isBusy || !partnerLinked;
  copyRoomLinkButton.disabled = isBusy || !roomLink.value;
  updateControls();
}

function updateControls() {
  const roomOpen = activeRoom && !['closed', 'expired'].includes(activeRoom.state);
  const hasAudioTrack = Boolean(localStream?.getAudioTracks().length);
  startCameraButton.disabled = busy || !partnerLinked || !roomOpen || Boolean(localStream);
  microphoneToggle.disabled = busy || !hasAudioTrack;
  remoteAudioToggle.disabled = busy || !remoteStream;
  startCaptureButton.disabled = busy
    || !roomOpen
    || !localStream
    || !connectionActive
    || clockOffsetMs === null
    || captureRunning;
  startCaptureButton.textContent = captureRunning
    ? 'Sedang mengambil foto'
    : isCreator
      ? (strip.childElementCount > 0 ? 'Ambil ulang strip' : 'Mulai foto')
      : (strip.childElementCount > 0 ? 'Minta ulang strip' : 'Minta jepretan');
  retryConnectionButton.hidden = !connectionFailed || !localStream || !roomOpen;
  retryConnectionButton.disabled = busy || captureRunning;
  closeRoomButton.disabled = busy || !roomOpen || captureRunning;
}

function clearStrip() {
  for (const objectUrl of stripObjectUrls) {
    URL.revokeObjectURL(objectUrl);
  }
  stripObjectUrls = [];
  strip.replaceChildren();
  captureRecords.clear();
  captureSkewFailed = false;
  peerCaptureFailure = false;
}

function renderFrame(blob, index) {
  const image = document.createElement('img');
  const objectUrl = URL.createObjectURL(blob);
  stripObjectUrls.push(objectUrl);
  image.src = objectUrl;
  image.width = 1280;
  image.height = 480;
  image.alt = `Frame ${index + 1} dari strip foto sementara`;
  strip.append(image);
}

function setRoomView(room) {
  activeRoom = room;
  isCreator = room.createdBy === currentUserId;
  roomCodeDisplay.textContent = room.code;
  roomLink.value = new URL(`/booth.html?code=${room.code}`, window.location.origin).toString();
  lobby.hidden = true;
  roomPanel.hidden = false;
  copyRoomLinkButton.disabled = false;
  startCameraButton.disabled = false;
  updateControls();
  if (room.expiresAt) {
    const expiresInMs = Date.parse(room.expiresAt) - Date.now();
    if (Number.isFinite(expiresInMs)) {
      schedule(() => {
        activeRoom.state = 'expired';
        connectionActive = false;
        void stopLocalSession().catch((error) => {
          announce(`${getPartnerErrorMessage(error)} Bilik sudah kedaluwarsa.`, 'error');
        });
        announce('Waktu bilik habis. Buat bilik baru untuk mengambil foto lagi.', 'error');
        updateControls();
      }, Math.max(0, expiresInMs));
    }
  }
  announce(
    isCreator
      ? 'Bilik siap. Bagikan link-nya, lalu izinkan kamera untuk mulai.'
      : 'Kamu masuk ke bilik. Izinkan kamera setelah siap.',
    'success',
  );
}

async function createRoom() {
  if (!client || busy || !partnerLinked) {
    return;
  }

  setBusy(true);
  announce('Menyiapkan bilik privat…');
  try {
    const room = await createBoothRoom(client);
    room.code = normalizeBoothRoomCode(room?.code);
    window.history.replaceState(null, '', `/booth.html?code=${room.code}`);
    setRoomView(room);
  } catch (error) {
    announce(getBoothErrorMessage(error), 'error');
  } finally {
    setBusy(false);
    updateControls();
  }
}

async function joinRoom(code) {
  if (!client || busy || !partnerLinked) {
    return;
  }

  setBusy(true);
  announce('Memeriksa kode bilik…');
  try {
    const room = await joinBoothRoom(client, code);
    room.code = normalizeBoothRoomCode(room?.code);
    window.history.replaceState(null, '', `/booth.html?code=${room.code}`);
    setRoomView(room);
  } catch (error) {
    announce(getBoothErrorMessage(error), 'error');
    roomCodeInput.focus();
  } finally {
    setBusy(false);
    updateControls();
  }
}

async function markRoomConnecting() {
  if (!isCreator || !activeRoom || activeRoom.state === 'connecting') {
    return;
  }
  if (activeRoom.state !== 'waiting' && activeRoom.state !== 'active') {
    throw new Error('Bilik ini sudah tidak bisa disambungkan.');
  }
  activeRoom = await setBoothRoomState(client, activeRoom.roomId, 'connecting');
}

function startClockPing(attempt = 0) {
  if (!boothSession || !connectionActive) {
    return;
  }

  const id = `${currentUserId}-${++pingSequence}`;
  const t0 = now();
  pendingPings.set(id, t0);
  try {
    boothSession.sendData({ type: 'ping', id, t0 });
  } catch (error) {
    pendingPings.delete(id);
    if (attempt < 5) {
      schedule(() => startClockPing(attempt + 1), 300);
      return;
    }
    announce(error.message, 'error');
  }
}

function startClockSync() {
  if (clockSyncStarted || !boothSession) {
    return;
  }

  clockSyncStarted = true;
  clockSamples.length = 0;
  pendingPings.clear();
  announce('Video terhubung. Menyamakan waktu pengambilan foto…');
  for (let index = 0; index < 5; index += 1) {
    schedule(() => startClockPing(), index * 180);
  }
}

function allCapturePairsReady() {
  return [...Array(4).keys()].every((index) => {
    const record = captureRecords.get(index);
    return Number.isFinite(record?.local) && Number.isFinite(record?.peer);
  });
}

function evaluateCapturePairs() {
  for (const record of captureRecords.values()) {
    if (Number.isFinite(record.local) && Number.isFinite(record.peer)) {
      const skewMs = calculateCaptureSkewMs(record.local, record.peer, peerClockOffsetMs);
      if (skewMs > 300) {
        captureSkewFailed = true;
      }
    }
  }

  if (allCapturePairsReady() && resolveCaptureWait) {
    const resolve = resolveCaptureWait;
    resolveCaptureWait = undefined;
    resolve(true);
  }
}

function waitForCapturePairs() {
  return new Promise((resolve) => {
    const timeout = schedule(() => {
      resolveCaptureWait = undefined;
      resolve(false);
    }, 3000);
    resolveCaptureWait = (complete) => {
      clearTimeout(timeout);
      scheduledTimers.delete(timeout);
      resolve(complete);
    };
    evaluateCapturePairs();
  });
}

function recordPeerCapture(index, capturedAtMs) {
  const record = captureRecords.get(index) ?? {};
  record.peer = capturedAtMs;
  captureRecords.set(index, record);
  evaluateCapturePairs();
}

function waitUntil(targetAtMs, showCountdown = false) {
  return new Promise((resolve) => {
    const update = () => {
      const remainingMs = targetAtMs - now();
      if (remainingMs <= 0) {
        if (showCountdown) {
          countdown.textContent = 'Kedip!';
        }
        resolve();
        return;
      }

      if (showCountdown) {
        const remainingSeconds = String(Math.ceil(remainingMs / 1000));
        if (countdown.textContent !== remainingSeconds) {
          countdown.textContent = remainingSeconds;
        }
      }
      const waitMs = showCountdown
        ? Math.max(1, remainingMs - (Math.ceil(remainingMs / 1000) - 1) * 1000)
        : Math.min(remainingMs, 100);
      schedule(update, waitMs);
    };
    update();
  });
}

async function executeCaptureSchedule(startAtMs, peerOffsetMs) {
  if (captureRunning || !localStream || !remoteStream) {
    return;
  }

  captureRunning = true;
  peerClockOffsetMs = peerOffsetMs;
  clearStrip();
  updateControls();
  announce('Siap-siap. Ambil empat frame bersama…');
  try {
    const shotTimes = createShotSchedule(startAtMs);
    await waitUntil(shotTimes[0], true);
    for (let index = 0; index < shotTimes.length; index += 1) {
      if (index > 0) {
        await waitUntil(shotTimes[index]);
      }
      const frame = await captureCompositeFrame(localVideo, remoteVideo, {
        width: 1280,
        height: 480,
      });
      renderFrame(frame.blob, index);
      const record = captureRecords.get(index) ?? {};
      record.local = frame.capturedAtMs;
      captureRecords.set(index, record);
      boothSession.sendData({
        type: 'capture-time',
        index,
        capturedAtMs: frame.capturedAtMs,
      });
      evaluateCapturePairs();
    }

    const complete = await waitForCapturePairs();
    if (!complete || captureSkewFailed || peerCaptureFailure) {
      announce('Ada frame yang belum tersinkron dalam batas 300 ms. Coba ambil ulang strip.', 'error');
    } else {
      announce('Empat frame tersinkron. Pratinjau ini hanya tersimpan di halaman ini.', 'success');
    }
  } catch (error) {
    peerCaptureFailure = true;
    try {
      boothSession?.sendData({ type: 'capture-failed' });
    } catch {
      // The session may already be disconnected; the local error remains visible.
    }
    announce(error.message || 'Foto belum bisa diambil. Periksa koneksi kamera lalu coba lagi.', 'error');
  } finally {
    captureRunning = false;
    countdown.textContent = '';
    updateControls();
  }
}

function handleDataMessage(message) {
  if (!message || typeof message.type !== 'string') {
    return;
  }

  if (message.type === 'room-closed') {
    activeRoom.state = 'closed';
    connectionActive = false;
    connectionFailed = false;
    void stopLocalSession().catch((error) => {
      announce(`${getPartnerErrorMessage(error)} Pasangan menutup bilik.`, 'error');
    });
    announce('Pasangan menutup bilik. Kamera dan pratinjau lokal sudah dihentikan.', 'info');
    updateControls();
    return;
  }

  if (message.type === 'ping' && typeof message.id === 'string' && Number.isFinite(message.t0)) {
    const t1 = now();
    const t2 = now();
    boothSession.sendData({ type: 'pong', id: message.id, t1, t2 });
    return;
  }

  if (
    message.type === 'pong'
    && typeof message.id === 'string'
    && pendingPings.has(message.id)
    && Number.isFinite(message.t1)
    && Number.isFinite(message.t2)
  ) {
    const t0 = pendingPings.get(message.id);
    pendingPings.delete(message.id);
    clockSamples.push({ t0, t1: message.t1, t2: message.t2, t3: now() });
    if (clockSamples.length >= 3) {
      clockOffsetMs = calculateClockOffset(clockSamples);
      announce('Waktu kedua kamera sudah disamakan. Kalian siap mengambil foto.', 'success');
      updateControls();
    }
    return;
  }

  if (message.type === 'capture-request' && isCreator) {
    startCapture();
    return;
  }

  if (
    message.type === 'capture-schedule'
    && !isCreator
    && Number.isFinite(message.startAtMs)
    && Number.isFinite(message.peerOffsetMs)
  ) {
    // The transmitted offset is peer time minus creator time.
    void executeCaptureSchedule(
      message.startAtMs + message.peerOffsetMs,
      -message.peerOffsetMs,
    );
    return;
  }

  if (
    message.type === 'capture-time'
    && Number.isInteger(message.index)
    && message.index >= 0
    && message.index < 4
    && Number.isFinite(message.capturedAtMs)
  ) {
    recordPeerCapture(message.index, message.capturedAtMs);
    return;
  }

  if (message.type === 'capture-failed') {
    peerCaptureFailure = true;
    announce('Kamera pasangan belum siap. Periksa izin kamera lalu coba lagi.', 'error');
  }
}

function handleSessionState(state, error) {
  if (state === 'active') {
    connectionActive = true;
    connectionFailed = false;
    if (isCreator && activeRoom.state === 'connecting') {
      void setBoothRoomState(client, activeRoom.roomId, 'active')
        .then((room) => {
          activeRoom = room;
          updateControls();
        })
        .catch((stateError) => announce(getBoothErrorMessage(stateError), 'error'));
    }
    startClockSync();
    updateControls();
    return;
  }

  if (state === 'connecting') {
    if (connectionActive) {
      clockOffsetMs = null;
      peerClockOffsetMs = null;
      clockSyncStarted = false;
      pendingPings.clear();
      clockSamples.length = 0;
    }
    connectionActive = false;
    announce('Menghubungkan video ke pasangan…');
    updateControls();
    return;
  }

  if (state === 'error') {
    connectionActive = false;
    connectionFailed = true;
    announce(error?.message || 'Koneksi bilik terputus. Coba sambungkan ulang.', 'error');
    updateControls();
    return;
  }

  if (state === 'closed') {
    connectionActive = false;
    updateControls();
  }
}

function startBoothSession() {
  connectionFailed = false;
  connectionActive = false;
  clockOffsetMs = null;
  peerClockOffsetMs = null;
  clockSyncStarted = false;
  pendingPings.clear();
  clockSamples.length = 0;
  boothSession = createBoothSession({
    client,
    room: activeRoom,
    userId: currentUserId,
    localStream,
    onRemoteStream: (stream) => {
      remoteStream = stream;
      remoteVideo.srcObject = stream;
      remoteVideo.muted = true;
      remotePlaceholder.hidden = true;
      remoteAudioToggle.textContent = 'Nyalakan suara pasangan';
      remoteAudioToggle.setAttribute('aria-pressed', 'false');
      void remoteVideo.play().catch(() => {
        announce('Video pasangan siap. Tekan putar pada pratinjau untuk melihatnya.', 'error');
      });
      updateControls();
    },
    onDataMessage: handleDataMessage,
    onRoomClosed: () => handleDataMessage({ type: 'room-closed' }),
    onState: handleSessionState,
  });
}

async function startCamera() {
  if (!activeRoom || !partnerLinked || localStream || busy) {
    return;
  }

  setBusy(true);
  announce('Meminta izin kamera dan mikrofon…');
  try {
    localStream = await requestBoothMedia();
  } catch (error) {
    announce(getBoothMediaErrorMessage(error), 'error');
    setBusy(false);
    updateControls();
    return;
  }

  localVideo.srcObject = localStream;
  localPlaceholder.hidden = true;
  void localVideo.play().catch(() => announce('Kamera aktif. Tekan putar pada pratinjau kamu.', 'error'));

  try {
    await markRoomConnecting();
    startBoothSession();
    startCameraButton.textContent = 'Kamera aktif';
    announce('Kamera aktif. Menunggu pasangan menyalakan kameranya…');
  } catch (error) {
    stopBoothMedia(localStream);
    localStream = undefined;
    localVideo.srcObject = null;
    localPlaceholder.hidden = false;
    announce(getBoothErrorMessage(error), 'error');
  } finally {
    setBusy(false);
    updateControls();
  }
}

function startCapture() {
  if (busy || captureRunning) {
    return;
  }
  if (!activeRoom || !connectionActive || clockOffsetMs === null || !localStream || !remoteStream) {
    announce('Tunggu sampai video dan waktu kedua kamera siap.', 'error');
    return;
  }

  if (!isCreator) {
    try {
      boothSession.sendData({ type: 'capture-request' });
      announce('Permintaan jepretan dikirim ke pasangan.', 'success');
    } catch (error) {
      announce(error.message, 'error');
    }
    return;
  }

  const startAtMs = now() + 3000;
  try {
    boothSession.sendData({
      type: 'capture-schedule',
      startAtMs,
      peerOffsetMs: clockOffsetMs,
    });
    void executeCaptureSchedule(startAtMs, clockOffsetMs);
  } catch (error) {
    announce(error.message, 'error');
  }
}

async function stopLocalSession() {
  if (localStream) {
    stopBoothMedia(localStream);
    localStream = undefined;
  }
  localVideo.srcObject = null;
  localPlaceholder.hidden = false;
  let sessionError;
  if (boothSession) {
    const previousSession = boothSession;
    boothSession = undefined;
    try {
      await previousSession.close();
    } catch (error) {
      sessionError = error;
    }
  }
  remoteStream = undefined;
  remoteVideo.srcObject = null;
  remotePlaceholder.hidden = false;
  microphoneToggle.setAttribute('aria-pressed', 'true');
  microphoneToggle.textContent = 'Matikan mikrofon';
  remoteAudioToggle.setAttribute('aria-pressed', 'false');
  remoteAudioToggle.textContent = 'Nyalakan suara pasangan';
  updateControls();
  if (sessionError) {
    throw sessionError;
  }
}

async function closeRoom() {
  if (!activeRoom || busy || captureRunning) {
    return;
  }

  setBusy(true);
  announce('Menghentikan kamera dan menutup bilik…');
  let cleanupError;
  let roomError;
  try {
    activeRoom = await closeBoothRoom(client, activeRoom.roomId);
  } catch (error) {
    roomError = error;
  }
  if (!roomError) {
    try {
      await boothSession?.sendRoomClosed();
    } catch (error) {
      cleanupError = error;
    }
  }
  try {
    await stopLocalSession();
  } catch (error) {
    if (!cleanupError) {
      cleanupError = error;
    }
  }

  if (roomError) {
    const cleanupMessage = cleanupError ? ` ${getBoothErrorMessage(cleanupError)}` : '';
    announce(`${getBoothErrorMessage(roomError)} Kamera lokal sudah dihentikan.${cleanupMessage}`, 'error');
  } else if (cleanupError) {
    announce(
      `${getBoothErrorMessage(cleanupError)} Bilik server sudah ditutup dan kamera lokal dihentikan.`,
      'error',
    );
  } else {
    announce(
      activeRoom.state === 'expired' ? 'Bilik sudah kedaluwarsa.' : 'Bilik ditutup. Video dan foto sementara sudah dilepas.',
      'success',
    );
  }
  setBusy(false);
  updateControls();
}

function copyRoomLink() {
  if (!roomLink.value) {
    return;
  }

  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(roomLink.value)
      .then(() => announce('Link bilik berhasil disalin.', 'success'))
      .catch(() => {
        roomLink.focus();
        roomLink.select();
        announce('Link belum tersalin. Salin teks yang sudah dipilih secara manual.', 'error');
      });
    return;
  }

  roomLink.focus();
  roomLink.select();
  announce('Salin link bilik yang sudah dipilih.', 'info');
}

async function initializeBooth() {
  try {
    client = createSupabaseClient();
    const { data, error } = await client.auth.getSession();
    if (error) {
      throw error;
    }

    if (!data.session) {
      let next = '';
      try {
        const code = normalizeBoothRoomCode(new URLSearchParams(window.location.search).get('code'));
        next = `?next=${encodeURIComponent(`/booth.html?code=${code}`)}`;
      } catch {
        next = '';
      }
      window.location.replace(`/auth.html${next}`);
      return;
    }

    currentUserId = data.session.user.id;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        window.location.replace('/auth.html');
      }
    });
    authSubscription = subscription;

    const dashboard = await getPartnerDashboard(client);
    partnerLinked = Boolean(dashboard?.partner);
    setBusy(false);
    if (!partnerLinked) {
      announce('Hubungkan pasangan di dashboard sebelum membuat atau bergabung ke bilik.', 'error');
      updateControls();
      return;
    }

    const code = new URLSearchParams(window.location.search).get('code');
    if (code) {
      roomCodeInput.value = code;
      await joinRoom(code);
      return;
    }
    announce('Buat bilik untuk pasangan atau masukkan kode yang mereka bagikan.');
    updateControls();
  } catch (error) {
    setBusy(false);
    announce(getPartnerErrorMessage(error), 'error');
  }
}

createRoomButton.addEventListener('click', () => void createRoom());
startCameraButton.addEventListener('click', () => void startCamera());
startCaptureButton.addEventListener('click', startCapture);
retryConnectionButton.addEventListener('click', async () => {
  if (!localStream || busy) {
    return;
  }
  setBusy(true);
  try {
    if (boothSession) {
      const previousSession = boothSession;
      boothSession = undefined;
      await previousSession.close();
    }
    startBoothSession();
    announce('Mencoba menyambungkan ulang video…');
  } catch (error) {
    connectionFailed = true;
    announce(getPartnerErrorMessage(error), 'error');
  } finally {
    setBusy(false);
    updateControls();
  }
});
closeRoomButton.addEventListener('click', () => void closeRoom());
copyRoomLinkButton.addEventListener('click', copyRoomLink);
microphoneToggle.addEventListener('click', () => {
  if (busy || !localStream) {
    return;
  }
  const enabled = localStream.getAudioTracks().some((track) => track.enabled);
  for (const track of localStream.getAudioTracks()) {
    track.enabled = !enabled;
  }
  microphoneToggle.setAttribute('aria-pressed', String(!enabled));
  microphoneToggle.textContent = enabled ? 'Nyalakan mikrofon' : 'Matikan mikrofon';
});
remoteAudioToggle.addEventListener('click', () => {
  if (busy || !remoteStream) {
    return;
  }
  remoteVideo.muted = !remoteVideo.muted;
  remoteAudioToggle.setAttribute('aria-pressed', String(!remoteVideo.muted));
  remoteAudioToggle.textContent = remoteVideo.muted ? 'Nyalakan suara pasangan' : 'Matikan suara pasangan';
});
roomCodeInput.addEventListener('input', () => roomCodeInput.setCustomValidity(''));
roomForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!roomForm.reportValidity()) {
    return;
  }
  try {
    const code = normalizeBoothRoomCode(roomCodeInput.value);
    roomCodeInput.setCustomValidity('');
    void joinRoom(code);
  } catch (error) {
    roomCodeInput.setCustomValidity(error.message);
    roomCodeInput.reportValidity();
    roomCodeInput.focus();
    announce(error.message, 'error');
  }
});
window.addEventListener('pagehide', () => {
  clearScheduledTimers();
  clearStrip();
  if (localStream) {
    stopBoothMedia(localStream);
  }
  if (boothSession) {
    void boothSession.close().catch((error) => announce(getPartnerErrorMessage(error), 'error'));
  }
  authSubscription?.unsubscribe();
}, { once: true });

setBusy(true);
announce('Memuat bilik foto…');
initializeBooth();
