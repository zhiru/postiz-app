import { createHash } from 'node:crypto';

export const neuralTalkSimulationCredentials = {
  baseUrl: 'https://neuraltalk-preview.invalid',
  apiToken: 'local-simulation',
  accountId: '1',
  inboxId: '1',
};

const contacts = [
  { id: 11, name: 'Contato de demonstração', source: 'preview-contact' },
  { id: 22, name: 'Grupo de demonstração', source: 'preview-group@g.us' },
].map(({ id, name, source }) => ({
  id, name, contact_inboxes: [{ inbox: { id: 1 }, source_id: source }],
}));

export function neuralTalkSimulationResponse(path: string, init: RequestInit) {
  const [route, query] = path.split('?');
  if (route === '/api/v1/profile') {
    return { accounts: [{ id: 1, name: 'Demonstração local', status: 'active' }] };
  }

  const base = '/api/v1/accounts/1';
  if (route === base + '/inboxes') {
    return { payload: [{ id: 1, name: 'Caixa fictícia', channel_type: 'Channel::Quepasa',
      provider: 'quepasa_channel', channel_capabilities: ['outbound_message'] }] };
  }
  if (route === base + '/contacts' || route === base + '/contacts/search') {
    const search = (new URLSearchParams(query).get('q') || '').toLowerCase();
    return { payload: contacts.filter(({ name }) => name.toLowerCase().includes(search)), meta: { has_more: false } };
  }
  if (route.startsWith(base + '/contacts/')) {
    return { payload: contacts.find(({ id }) => route === base + '/contacts/' + id) };
  }
  if (route === base + '/conversations' && init.method === 'POST') {
    const { contact_id } = JSON.parse(String(init.body));
    return { id: contact_id, inbox_id: 1, meta: { sender: { id: contact_id } } };
  }
  const conversation = route.match(/^\/api\/v1\/accounts\/1\/conversations\/(\d+)\/messages$/)?.[1];
  if (conversation && init.method === 'POST') {
    const identity = JSON.parse(String(init.body)).content_attributes.mali_post_delivery_id;
    return { id: BigInt('0x' + createHash('sha256').update(identity).digest('hex').slice(0, 12)).toString() };
  }
  if (conversation) {
    return { payload: [{ id: new URLSearchParams(query).get('around'), conversation_id: conversation, inbox_id: 1, status: 'delivered' }] };
  }
  throw new Error('Unexpected request in NeuralTalk simulation');
}
