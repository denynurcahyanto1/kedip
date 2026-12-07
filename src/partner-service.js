async function callPartnerRpc(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (error) {
    throw error;
  }
  return data;
}

export function getPartnerDashboard(client) {
  return callPartnerRpc(client, 'get_partner_dashboard');
}

export function createPartnerInvite(client) {
  return callPartnerRpc(client, 'create_partner_invite');
}

export function acceptPartnerInvite(client, code) {
  return callPartnerRpc(client, 'accept_partner_invite', { p_code: code });
}
