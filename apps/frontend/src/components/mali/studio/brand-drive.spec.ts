import assert from 'node:assert/strict';
import { test } from 'node:test';
import { driveReference, openDrive, readableDriveFile } from './brand-drive';

test('Drive accepts document and folder references, never other origins or query fragments as IDs', () => {
  assert.equal(
    driveReference(
      'https://drive.google.com/drive/u/1/folders/demoFolder1?usp=sharing',
    ).id,
    'demoFolder1',
  );
  assert.deepEqual(
    driveReference(
      'https://docs.google.com/document/d/demoFile123/edit?resourcekey=key123456',
    ),
    { id: 'demoFile123', key: 'key123456' },
  );
  for (const bad of [
    'https://example.invalid/d/file12345',
    'https://drive.google.com.site.invalid/d/file12345',
    'http://drive.google.com/open?id=file12345',
    'https://drive.google.com/open?id=smuggled%27%20or%20foo',
    'https://user:demo@drive.google.com/d/file12345',
  ])
    assert.throws(() => driveReference(bad));
  assert(
    !readableDriveFile({
      id: 'file12345',
      name: 'photo.jpg',
      mimeType: 'image/jpeg',
    }),
  );
  assert(
    !readableDriveFile({
      id: 'file12345',
      name: 'a.txt',
      mimeType: 'text/plain',
      size: '20000000',
    }),
  );
});

test('Drive lists only the chosen folder, exports only the chosen file, and never sends a token to the application', async (t) => {
  const fake = 'fixture-only';
  const root = globalThis as any;
  const prior = root.window;
  root.window = {
    google: {
      accounts: {
        oauth2: {
          initTokenClient: (arg: any) => ({
            requestAccessToken() {
              assert.equal(
                arg.scope,
                'https://www.googleapis.com/auth/drive.readonly',
              );
              assert.equal(arg.include_granted_scopes, false);
              arg.callback({ access_token: fake, scope: arg.scope });
            },
          }),
        },
      },
    },
  };
  t.after(() => {
    if (prior === undefined) delete root.window;
    else root.window = prior;
  });
  const calls: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const u = new URL(url);
    calls.push(u);
    assert.equal(u.origin, 'https://www.googleapis.com');
    assert.equal(init.redirect, 'error');
    assert.equal(
      new Headers(init.headers).get('authorization'),
      'Bearer ' + fake,
    );
    assert.equal(init.credentials, 'omit');
    if (u.pathname.endsWith('/folder123'))
      return Response.json({
        id: 'folder123',
        name: 'Demo',
        mimeType: 'application/vnd.google-apps.folder',
      });
    if (u.pathname.endsWith('/files')) {
      assert.equal(
        u.searchParams.get('q'),
        "'folder123' in parents and trashed = false",
      );
      return Response.json({
        files: [
          {
            id: 'sheet12345',
            name: 'Plan',
            mimeType: 'application/vnd.google-apps.spreadsheet',
          },
          { id: 'photo12345', name: 'Portrait', mimeType: 'image/png' },
        ],
      });
    }
    assert.equal(u.pathname, '/drive/v3/files/sheet12345/export');
    assert.equal(u.searchParams.get('mimeType'), 'text/csv');
    return new Response('field,value');
  });
  const result = await openDrive(
    'https://drive.google.com/drive/folders/folder123',
    'client',
  );
  assert.deepEqual(result.files, [{ id: 'sheet12345', name: 'Plan' }]);
  await assert.rejects(result.read('photo12345'));
  assert.equal(calls.length, 2);
  const file = await result.read('sheet12345');
  assert.equal(await file.text(), 'field,value');
  assert.equal(calls.length, 3);
  assert(!JSON.stringify(result).includes(fake));
});
