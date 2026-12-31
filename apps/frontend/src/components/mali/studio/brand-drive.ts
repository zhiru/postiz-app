// The GIS access token lives only in the opened selection's closure. Google
// receives the authenticated file request. Our server receives selected text.
const driveScope = 'https://www.googleapis.com/auth/drive.readonly';
const base = 'https://www.googleapis.com/drive/v3/files';
const folderMime = 'application/vnd.google-apps.folder';
const exportsByType: Record<string, string> = {
  'application/vnd.google-apps.document': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
  'application/vnd.google-apps.presentation': 'text/plain',
};
const idPattern = /^[A-Za-z0-9_-]{8,160}$/;
export function driveReference(raw: string) {
  const url = new URL(raw.trim());
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    !['drive.google.com', 'docs.google.com'].includes(url.hostname)
  )
    throw Error();
  const id =
    url.pathname.match(/\/(?:d|folders)\/([A-Za-z0-9_-]+)(?:\/|$)/)?.[1] ||
    url.searchParams.get('id') ||
    '';
  const key = url.searchParams.get('resourcekey');
  if (!idPattern.test(id) || (key && !idPattern.test(key))) throw Error();
  return { id, key };
}

type Identity = {
  accounts: {
    oauth2: {
      initTokenClient(options: {
        client_id: string;
        scope: string;
        include_granted_scopes: boolean;
        callback: (r: {
          error?: string;
          access_token?: string;
          scope?: string;
        }) => void;
        error_callback: () => void;
      }): { requestAccessToken(): void };
    };
  };
};
function gis() {
  return (window as Window & { google?: Identity }).google?.accounts?.oauth2;
}

let loading: Promise<void> | undefined;
export function loadGoogle() {
  if (gis()) return Promise.resolve();
  return (loading ??= new Promise<void>((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = 'https://accounts.google.com/gsi/client';
    tag.async = true;
    tag.referrerPolicy = 'no-referrer';
    tag.onload = () => (gis() ? resolve() : reject(Error()));
    tag.onerror = () => reject(Error());
    document.head.appendChild(tag);
  }).catch((err) => {
    loading = undefined;
    throw err;
  }));
}

function authorize(client: string) {
  return new Promise<string>((resolve, reject) => {
    const oauth = gis();
    if (!oauth) return reject(Error());
    const fail = () => reject(Error());
    oauth
      .initTokenClient({
        client_id: client,
        scope: driveScope,
        include_granted_scopes: false,
        callback: (r) =>
          !r.error && r.access_token && r.scope?.split(' ').includes(driveScope)
            ? resolve(r.access_token)
            : fail(),
        error_callback: fail,
      })
      .requestAccessToken();
  });
}

type Entry = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  resourceKey?: string;
  trashed?: boolean;
};
const fileFields = 'id,name,mimeType,size,resourceKey,trashed';
export function readableDriveFile(file: Entry) {
  return (
    !file.trashed &&
    !!file.name &&
    idPattern.test(file.id) &&
    (Object.hasOwn(exportsByType, file.mimeType) ||
      (/^(?:text\/(?:markdown|plain|csv)|application\/pdf)$/.test(
        file.mimeType,
      ) &&
        Number(file.size || 0) <= 10 * 1024 * 1024))
  );
}
export async function openDrive(raw: string, client: string) {
  const { id, key } = driveReference(raw);
  const token = await authorize(client);
  const until = Date.now() + 300000;
  async function get(path: string, ref: string, resourceKey?: string | null) {
    if (Date.now() > until) throw Error();
    const res = await fetch(base + path, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(30000),
      headers: {
        Authorization: 'Bearer ' + token,
        ...(resourceKey && idPattern.test(resourceKey)
          ? { 'X-Goog-Drive-Resource-Keys': ref + '/' + resourceKey }
          : {}),
      },
    });
    if (!res.ok) throw Error();
    return res;
  }
  const selected: Entry = await (
    await get(
      '/' + id + '?supportsAllDrives=true&fields=' + fileFields,
      id,
      key,
    )
  ).json();
  if (selected.trashed || selected.id !== id) throw Error();
  const folder = selected.mimeType === folderMime;
  const query = new URLSearchParams({
    q: "'" + id + "' in parents and trashed = false",
    pageSize: '100',
    fields: 'nextPageToken,files(' + fileFields + ')',
    orderBy: 'modifiedTime desc',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });
  const result: { files: Entry[]; nextPageToken?: string } = folder
    ? await (await get('?' + query, id, key)).json()
    : { files: [selected] };
  const files = result.files.filter(readableDriveFile);
  return {
    files: files.map((item) => ({ id: item.id, name: item.name })),
    more: !!result.nextPageToken,
    read: async (fileId: string) => {
      const item = files.find((f) => f.id === fileId);
      if (!item) throw Error();
      const type = exportsByType[item.mimeType];
      const path =
        '/' +
        item.id +
        (type
          ? '/export?mimeType=' + encodeURIComponent(type)
          : '?alt=media&supportsAllDrives=true');
      const res = await get(
        path,
        item.id,
        item.resourceKey || (!folder ? key : null),
      );
      const blob = await res.blob();
      if (blob.size > 10 * 1024 * 1024) throw Error();
      const name =
        item.mimeType === 'application/pdf' && !/\.pdf$/i.test(item.name)
          ? item.name + '.pdf'
          : item.name;
      return new File([blob], name, { type: type || item.mimeType });
    },
  };
}
