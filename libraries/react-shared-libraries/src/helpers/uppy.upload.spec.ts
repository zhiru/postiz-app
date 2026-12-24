import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

// What the uploader makes of a video the server gave up on: an mp4 is used
// as it came, unless the server removed it because it is no video at all
// (a truncated file, sound only), which fails the file as a .mov does.
let WaitForMediaProcessing: any;
before(async () => {
  ({ WaitForMediaProcessing } = await import('./uppy.upload.ts'));
});

it('sends the active tab brand on local uploads, even with HTTP-only cookies', async () => {
  const { getUppyUploadPlugin } = await import('./uppy.upload.ts');
  const originalDocument = globalThis.document;
  const originalWindow = globalThis.window;
  let id: string | null = 'alpha';
  try {
    (globalThis as any).document = { cookie: '' };
    (globalThis as any).window = {
      sessionStorage: { getItem: (key: string) => key === 'maliActiveProfile' ? id : null },
    };
    const { options } = getUppyUploadPlugin('local', undefined, '/api') as any;
    assert.deepEqual(options.headers(), { showprofile: 'alpha' });
    id = 'beta';
    assert.deepEqual(options.headers(), { showprofile: 'beta' });
    id = null;
    assert.deepEqual(options.headers(), {});
  } finally {
    (globalThis as any).window = originalWindow;
    (globalThis as any).document = originalDocument;
  }
});

const settle = (name: string, final: Record<string, unknown>) => {
  const notices: string[] = [];
  let file: any = { id: 'f1', response: { body: { id: 'media-1', name } } };
  const plugin = Object.create(WaitForMediaProcessing.prototype);
  plugin.uppy = {
    getFile: () => file,
    setFileState: (_id: string, state: any) => {
      file = { ...file, ...state };
    },
    emit: () => undefined,
  };
  plugin.opts = {
    fallbackMessage: 'kept as it came',
    failedMessage: 'could not be converted',
    notify: (message: string) => notices.push(message),
  };
  plugin.settle('f1', { id: 'media-1', name, ...final });
  return { file, notices };
};

describe('A video the server could not convert', () => {
  it('is used as it came when it is an mp4 the server kept', () => {
    const { file, notices } = settle('a.mp4', {
      status: 'failed',
      processingError: 'ffmpeg exited with 1',
      deletedAt: null,
    });
    assert.equal(file.error, undefined);
    assert.deepEqual(notices, ['kept as it came']);
  });

  it('fails when it is an mp4 the server removed, with the reason', () => {
    const { file, notices } = settle('a.mp4', {
      status: 'failed',
      processingError: 'The file has no video stream',
      deletedAt: '2026-12-12T10:00:00.000Z',
    });
    assert.equal(file.error, 'The file has no video stream');
    assert.deepEqual(notices, [
      'could not be converted (The file has no video stream)',
    ]);
  });

  it('fails when it is a .mov, as before', () => {
    const { file } = settle('a.mov', {
      status: 'failed',
      processingError: 'ffmpeg exited with 1',
      deletedAt: '2026-12-12T10:00:00.000Z',
    });
    assert.equal(file.error, 'ffmpeg exited with 1');
  });
});
