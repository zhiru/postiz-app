import React from 'react';
import { JSDOM } from 'jsdom';
jest.mock('canvas', () => null);
const dom = new JSDOM('<html><body></body></html>', {
  url: 'http://localhost',
});
Object.assign(global, { window: dom.window, document: dom.window.document });
Object.defineProperty(global, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
});
(global as any).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => dom.window.close());

// Initialize the DOM before loading Testing Library (screen) and SWR.
const { fireEvent, render, screen, waitFor } = jest.requireActual<
  typeof import('@testing-library/react')
>('@testing-library/react');
const { SWRConfig } = jest.requireActual<typeof import('swr')>('swr');
const { TransferProfileModal } = jest.requireActual<
  typeof import('./transfer.profile.modal')
>('./transfer.profile.modal');
const mockFetch = jest.fn();
const mockToast = jest.fn();
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => mockFetch,
}));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({ id: 'admin', orgId: 'source', profileId: 'current' }),
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: mockToast }),
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, value: string) => value,
}));

const destinations = [
  {
    id: 'source',
    name: 'Agency',
    profiles: [
      { id: 'current', name: 'Current profile' },
      { id: 'other', name: 'Other profile' },
    ],
  },
  {
    id: 'target',
    name: 'Client',
    profiles: [{ id: 'marketing', name: 'Marketing' }],
  },
  { id: 'empty', name: 'Empty', profiles: [] },
];
const loaded = { ok: true, json: async () => destinations };
const props = {
  id: 'channel',
  name: 'Studio',
  close: jest.fn(),
  onSave: jest.fn(),
};
function open() {
  render(
    React.createElement(
      SWRConfig,
      { value: { provider: () => new Map(), loadingTimeout: 0 } },
      React.createElement(TransferProfileModal, props)
    )
  );
}
const pick = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const transfer = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Transfer channel' });
const confirm = () =>
  fireEvent.click(screen.getByRole('checkbox', { name: /lose access/ }));

beforeEach(() => {
  jest.clearAllMocks();
  mockFetch.mockReset().mockResolvedValueOnce(loaded);
});

test('keeps same-organization moves scoped to a different profile and requires consent', async () => {
  mockFetch.mockResolvedValueOnce({ ok: true, status: 204 });
  open();
  expect(
    (
      await screen.findByLabelText<HTMLSelectElement>(
        'Destination organization'
      )
    ).value
  ).toBe('source');
  expect(mockFetch).toHaveBeenCalledWith(
    '/integrations/channel/transfer-destinations'
  );
  expect(screen.queryByText('Current profile')).toBeNull();
  expect(screen.queryByText('Empty')).toBeNull();
  expect(screen.queryByText('Marketing')).toBeNull();
  pick('Destination profile', 'other');
  expect(screen.queryByText(/review links will expire/i)).toBeNull();
  expect(
    screen.getByText(/tags and webhooks linked to the original profile/i)
  ).toBeTruthy();
  expect(transfer().disabled).toBe(true);
  confirm();
  fireEvent.click(transfer());
  await waitFor(() => expect(props.close).toHaveBeenCalledTimes(1));
  expect(mockFetch).toHaveBeenLastCalledWith('/integrations/channel/profile', {
    method: 'PUT',
    body: JSON.stringify({ profileId: 'other' }),
  });
  expect(props.onSave).toHaveBeenCalledTimes(1);
});

test('changing organizations clears both the profile and consent, and only submits once', async () => {
  mockFetch.mockResolvedValueOnce({ ok: true, status: 200 });
  open();
  await screen.findByLabelText('Destination organization');
  pick('Destination profile', 'other');
  confirm();
  pick('Destination organization', 'target');
  expect(
    screen.getByLabelText<HTMLSelectElement>('Destination profile').value
  ).toBe('');
  expect(screen.queryByText('Other profile')).toBeNull();
  pick('Destination profile', 'marketing');
  expect(screen.getByText(/review links will expire/i)).toBeTruthy();
  expect(
    screen.queryByText(/tags and webhooks linked to the original profile/i)
  ).toBeNull();
  expect(transfer().disabled).toBe(true);
  confirm();
  const button = transfer();
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(props.onSave).toHaveBeenCalledTimes(1));
  expect(mockFetch).toHaveBeenCalledTimes(2);
  expect(mockFetch).toHaveBeenLastCalledWith('/integrations/channel/profile', {
    method: 'PUT',
    body: JSON.stringify({ profileId: 'marketing', organizationId: 'target' }),
  });
  expect(mockToast).toHaveBeenCalledWith('Channel transferred', 'success');
});

test('asks to check uncertain operations before retrying a busy channel', async () => {
  mockFetch
    .mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({
        message: 'transfer_busy',
        detail: 'private details',
      }),
    })
    .mockResolvedValueOnce({ ok: true, json: async () => destinations });
  open();
  await screen.findByLabelText('Destination organization');
  pick('Destination profile', 'other');
  confirm();
  fireEvent.click(transfer());
  expect((await screen.findByRole('alert')).textContent).toContain(
    'unconfirmed sends or deletions'
  );
  expect(document.body.textContent).not.toContain('private details');
  expect(props.onSave).not.toHaveBeenCalled();
});

test('does not offer a stale destination after a conflict or expose server details', async () => {
  mockFetch
    .mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ message: 'duplicate', detail: 'private details' }),
    })
    .mockResolvedValueOnce({ ok: true, json: async () => [destinations[0]] });
  open();
  await screen.findByLabelText('Destination organization');
  pick('Destination organization', 'target');
  pick('Destination profile', 'marketing');
  confirm();
  fireEvent.click(transfer());
  expect((await screen.findByRole('alert')).textContent).toContain(
    'already connected'
  );
  expect(
    (
      await screen.findByLabelText<HTMLSelectElement>(
        'Destination organization'
      )
    ).value
  ).toBe('');
  expect(screen.queryByText('Client')).toBeNull();
  expect(screen.getByLabelText('Destination profile').disabled).toBe(true);
  expect(document.body.textContent).not.toContain('private details');
  expect(transfer().disabled).toBe(true);
  expect(props.close).not.toHaveBeenCalled();
  expect(props.onSave).not.toHaveBeenCalled();
});

test('can retry a failed lookup and explains when no destinations remain', async () => {
  mockFetch
    .mockReset()
    .mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: async () => destinations,
    })
    .mockResolvedValueOnce({ ok: true, json: async () => [] });
  open();
  expect((await screen.findByRole('alert')).textContent).toContain(
    'check your permissions'
  );
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.click(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Try Again' })
  );
  await screen.findByText(/No other profiles are available/);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

test('unknown transfer outcomes require inspection and fresh consent without automatic retry', async () => {
  mockFetch.mockRejectedValueOnce(new Error('private details'));
  open();
  await screen.findByLabelText('Destination organization');
  pick('Destination profile', 'other');
  confirm();
  fireEvent.click(transfer());
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Check the source and destination'
  );
  expect(document.body.textContent).not.toContain('private details');
  expect(transfer().disabled).toBe(true);
  expect(mockFetch).toHaveBeenCalledTimes(2);
  expect(props.close).not.toHaveBeenCalled();
  expect(props.onSave).not.toHaveBeenCalled();
});
