import './styles.css';
import {
  acceptPartnerInvite,
  createPartnerInvite,
  getPartnerDashboard,
} from './partner-service.js';
import {
  createBoothRoom,
  getBoothErrorMessage,
  normalizeBoothRoomCode,
} from './booth-service.js';
import { createSupabaseClient } from './supabase-client.js';
import { getPartnerErrorMessage, normalizePartnerInviteCode } from './partner-dashboard-state.js';

const status = document.querySelector('#dashboard-status');
const accountEmail = document.querySelector('#dashboard-account-email');
const partnerState = document.querySelector('#partner-state');
const invitePanel = document.querySelector('#partner-invite-panel');
const inviteCodePanel = document.querySelector('#invite-code-panel');
const inviteCode = document.querySelector('#invite-code');
const createInviteButton = document.querySelector('#create-invite');
const copyInviteButton = document.querySelector('#copy-invite-code');
const partnerCodeForm = document.querySelector('#partner-code-form');
const partnerCode = document.querySelector('#partner-code');
const acceptInviteButton = document.querySelector('#accept-invite');
const linkedPanel = document.querySelector('#partner-linked-panel');
const boothActionPanel = document.querySelector('#booth-action-panel');
const createBoothButton = document.querySelector('#create-booth');
const partnerEmail = document.querySelector('#partner-email');
const linkedDate = document.querySelector('#partner-linked-date');
const signOutButton = document.querySelector('#dashboard-sign-out');

let client;
let busy = false;
let sessionReady = false;
let partnerLinked = false;

function announce(message, tone = 'info') {
  status.textContent = message;
  status.dataset.tone = tone;
  status.setAttribute('role', tone === 'error' ? 'alert' : 'status');
}

function setBusy(isBusy) {
  busy = isBusy;
  createInviteButton.disabled = isBusy || !sessionReady;
  acceptInviteButton.disabled = isBusy || !sessionReady;
  partnerCode.disabled = isBusy || !sessionReady;
  signOutButton.disabled = isBusy || !sessionReady;
  copyInviteButton.disabled = isBusy || !inviteCode.value;
  createBoothButton.disabled = isBusy || !sessionReady || !partnerLinked;
}

function formatLinkedDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'Kalian sudah terhubung.';
  }
  return `Terhubung sejak ${new Intl.DateTimeFormat('id-ID', { dateStyle: 'long' }).format(date)}.`;
}

function renderPartnerDashboard(data) {
  const partner = data?.partner;
  const invite = data?.invite;
  const isLinked = Boolean(partner);
  partnerLinked = isLinked;

  partnerState.textContent = isLinked ? 'Sudah terhubung' : 'Belum terhubung';
  invitePanel.hidden = isLinked;
  linkedPanel.hidden = !isLinked;
  boothActionPanel.hidden = !isLinked;

  if (isLinked) {
    partnerEmail.textContent = partner.email || 'Akun Kedip';
    linkedDate.textContent = formatLinkedDate(partner.linkedAt);
    inviteCode.value = '';
    inviteCodePanel.hidden = true;
    return;
  }

  if (invite?.code) {
    inviteCode.value = invite.code;
    inviteCodePanel.hidden = false;
  } else {
    inviteCode.value = '';
    inviteCodePanel.hidden = true;
  }
  copyInviteButton.disabled = busy || !inviteCode.value;
}

async function refreshPartnerDashboard() {
  const data = await getPartnerDashboard(client);
  renderPartnerDashboard(data);
  return data;
}

createInviteButton.addEventListener('click', async () => {
  if (!client || busy) {
    return;
  }

  setBusy(true);
  announce('Membuat kode undangan…');
  try {
    const invite = await createPartnerInvite(client);
    renderPartnerDashboard({ partner: null, invite });
    announce('Kode undangan siap dibagikan.', 'success');
  } catch (error) {
    announce(getPartnerErrorMessage(error), 'error');
  } finally {
    setBusy(false);
  }
});

copyInviteButton.addEventListener('click', async () => {
  if (!inviteCode.value || busy) {
    return;
  }

  try {
    if (!navigator.clipboard?.writeText) {
      throw new Error('Clipboard tidak tersedia.');
    }
    await navigator.clipboard.writeText(inviteCode.value);
    announce('Kode undangan berhasil disalin.', 'success');
  } catch {
    inviteCode.focus();
    inviteCode.select();
    announce('Kode belum tersalin. Salin kode yang sudah dipilih secara manual.', 'error');
  }
});

createBoothButton.addEventListener('click', async () => {
  if (!client || busy || !partnerLinked) {
    return;
  }

  setBusy(true);
  announce('Menyiapkan bilik foto…');
  try {
    const room = await createBoothRoom(client);
    const code = normalizeBoothRoomCode(room?.code);
    window.location.assign(`/booth.html?code=${code}`);
  } catch (error) {
    announce(getBoothErrorMessage(error), 'error');
  } finally {
    setBusy(false);
  }
});

partnerCodeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!client || busy || !partnerCodeForm.reportValidity()) {
    return;
  }

  let code;
  try {
    code = normalizePartnerInviteCode(partnerCode.value);
  } catch (error) {
    partnerCode.setCustomValidity(error.message);
    partnerCode.reportValidity();
    partnerCode.focus();
    return;
  }
  partnerCode.setCustomValidity('');

  setBusy(true);
  announce('Menghubungkan pasangan…');
  try {
    const result = await acceptPartnerInvite(client, code);
    partnerCode.value = '';
    renderPartnerDashboard({
      partner: { email: result.partnerEmail, linkedAt: result.linkedAt },
      invite: null,
    });
    announce('Pasangan berhasil terhubung.', 'success');
  } catch (error) {
    announce(getPartnerErrorMessage(error), 'error');
  } finally {
    setBusy(false);
  }
});

partnerCode.addEventListener('input', () => partnerCode.setCustomValidity(''));

signOutButton.addEventListener('click', async () => {
  if (!client || busy) {
    return;
  }

  setBusy(true);
  announce('Keluar dari akun…');
  try {
    const { error } = await client.auth.signOut();
    if (error) {
      throw error;
    }
    window.location.replace('/auth.html');
  } catch (error) {
    announce(getPartnerErrorMessage(error), 'error');
    setBusy(false);
  }
});

async function initializeDashboard() {
  try {
    client = createSupabaseClient();
    const { data, error } = await client.auth.getSession();
    if (error) {
      throw error;
    }
    if (!data.session) {
      window.location.replace('/auth.html');
      return;
    }

    sessionReady = true;
    accountEmail.textContent = data.session.user.email ?? 'Akun Kedip';
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        window.location.replace('/auth.html');
      }
    });
    window.addEventListener('pagehide', () => subscription.unsubscribe(), { once: true });

    await refreshPartnerDashboard();
    announce('Akun Kedip kamu siap.', 'success');
  } catch (error) {
    announce(getPartnerErrorMessage(error), 'error');
  } finally {
    setBusy(false);
  }
}

setBusy(true);
initializeDashboard();
