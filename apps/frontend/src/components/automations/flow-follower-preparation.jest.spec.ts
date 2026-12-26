import React from 'react';
import { JSDOM } from 'jsdom';

jest.mock('canvas', () => null);
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_: string, fallback: string) => fallback,
}));
jest.mock('@xyflow/react', () => ({
  Handle: () => null,
  Position: { Bottom: 'bottom' },
}));
jest.mock('./nodes/flow-node-actions', () => ({ FlowNodeActions: () => null }));
jest.mock('./hooks/use-flows', () => ({ useFlows: jest.fn() }));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: jest.fn(),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({}) }));
jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: jest.fn() }),
}));
jest.mock('./nova-automacao-modal.component', () => ({
  NovaAutomacaoModal: () => null,
}));
jest.mock('./repost/repost-list.component', () => ({
  RepostListComponent: () => null,
}));
jest.mock('../launches/helpers/platform-icon.helper', () => ({
  PlatformIconBadge: () => null,
}));
const dom = new JSDOM('<html><body></body></html>', {
  url: 'http://localhost',
});
Object.assign(global, {
  window: dom.window,
  document: dom.window.document,
  MutationObserver: dom.window.MutationObserver,
});
Object.defineProperty(global, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
});
(global as any).IS_REACT_ACT_ENVIRONMENT = true;
// Testing Library binds screen to the document at import time.
const { render, screen, cleanup, fireEvent } = jest.requireActual<
  typeof import('@testing-library/react')
>('@testing-library/react');
const { TriggerNode } = jest.requireActual('./nodes/trigger-node');
const { FlowListComponent } = jest.requireActual('./flow-list.component');
const { useFlows } = jest.requireMock('./hooks/use-flows');
const { useFetch } = jest.requireMock('@gitroom/helpers/utils/custom.fetch');
afterEach(() => cleanup());
afterAll(() => dom.window.close());
it('shows follower preparation as blocked rather than a comment or Story trigger', () => {
  render(
    React.createElement(TriggerNode, {
      id: 't',
      data: {
        config: JSON.stringify({
          triggerType: 'new_follower',
          keywords: ['old'],
          mode: 'next_publication',
        }),
      },
    })
  );
  expect(screen.getByText('New follower · preparation')).toBeDefined();
  expect(screen.getByText('Waiting for official Meta access')).toBeDefined();
  expect(screen.queryByText(/old/)).toBeNull();
  expect(screen.queryByText('Todos os posts')).toBeNull();
});
it('keeps legacy comment trigger labels', () => {
  render(React.createElement(TriggerNode, { id: 't', data: { config: '{}' } }));
  expect(screen.getByText('Gatilho: Comentario no Instagram')).toBeDefined();
});

it.each([
  [JSON.stringify({ triggerType: 'new_follower' }), true],
  [{ triggerType: 'new_follower' }, true],
  [JSON.stringify({ triggerType: 'comment_on_post' }), false],
  ['{}', false],
])(
  'checks activation of a paused flow with trigger data %j',
  (data, blocked) => {
    const fetchApi = jest.fn().mockResolvedValue({ ok: true });
    useFetch.mockReturnValue(fetchApi);
    useFlows.mockReturnValue({
      data: [
        {
          id: 'flow',
          name: 'Test flow',
          status: 'PAUSED',
          nodes: [{ id: 'trigger', type: 'TRIGGER', data }],
        },
      ],
      mutate: jest.fn(),
    });
    render(React.createElement(FlowListComponent));
    const toggle = screen.getByRole<HTMLButtonElement>('switch', {
      name: 'Ativar automação',
    });
    expect(toggle.disabled).toBe(blocked);
    fireEvent.click(toggle);
    if (blocked) {
      expect(
        screen.getByText(/Waiting for official Meta access/)
      ).toBeDefined();
      expect(fetchApi).not.toHaveBeenCalled();
    } else {
      expect(fetchApi).toHaveBeenCalledWith('/flows/flow/status', {
        method: 'POST',
        body: JSON.stringify({ status: 'ACTIVE' }),
      });
    }
  }
);
