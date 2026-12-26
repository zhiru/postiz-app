// Local audit of the documentation map. No application, database or network.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { posix as path } from 'node:path';
import { fileURLToPath } from 'node:url';

const map = 'docs/README.md';
const inherited = new Set([
  'docs/one-tariff.md',
  'docs/operations/mali-compatibility-port.md',
  'docs/ui-migration-log.md',
  'docs/upstream-sync.md',
]);

function sections(file) {
  return (
    file === 'AGENTS.md' ||
    (file.startsWith('docs/') &&
      !inherited.has(file) &&
      !/^docs\/(catalog|activities|investigation|templates|plans|rfc|pullrequest|upstream)\//.test(
        file,
      ))
  );
}

function body(markdown) {
  return markdown
    .replace(/\r\n?/g, '\n')
    .replace(/^```[\s\S]*?^```/gm, '')
    .replace(/^[ ]{0,3}~~~[\s\S]*?^[ ]{0,3}~~~/gm, '');
}

function hasHeading(markdown, anchor) {
  return [...body(markdown).matchAll(/^#{1,6}\s+(.+)$/gm)].some(
    ([, s]) =>
      s
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N} _-]/gu, '')
        .replaceAll(' ', '-') === anchor,
  );
}

// Scope: inline Markdown links and simple heading anchors used by the Mali guides.
export function audit(files) {
  const errors = [];
  const seen = new Set();
  const todo = [map];
  if (!files.get('README.md')?.includes('](docs/README.md)'))
    errors.push('README.md sem acesso ao mapa');
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = files.get(file);
    if (typeof source !== 'string') {
      errors.push('Documento ausente em ' + file);
      continue;
    }
    // Inherited manuals stay discoverable, without rewriting historical guidance.
    if (
      !(file.startsWith('docs/') || file === 'AGENTS.md') ||
      inherited.has(file)
    )
      continue;
    const text = body(source);
    if (sections(file)) {
      for (const h of text.matchAll(/^#{1,2} .+$/gm)) {
        const date =
          /^\n\n> Revisão em (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)\n/.exec(
            text.slice(h.index + h[0].length),
          )?.[1];
        if (
          !date ||
          !Number.isFinite(Date.parse(date)) ||
          new Date(date).toISOString().replace('.000Z', 'Z') !== date
        ) {
          errors.push(file + ' sem revisão válida em ' + h[0]);
        }
      }
    }
    for (const [, href] of text.matchAll(/\[[^\]\n]*\]\(([^()\s]+)\)/g)) {
      if (/^(?:https?:|mailto:)/i.test(href)) continue;
      let dest, anchor;
      try {
        [dest, anchor] = href.split('#').map(decodeURIComponent);
      } catch {
        errors.push(file + ' com destino inválido ' + href);
        continue;
      }
      const target = dest ? path.join(path.dirname(file), dest) : file;
      if (
        path.isAbsolute(dest) ||
        dest.includes('\\') ||
        target.startsWith('../') ||
        (!files.has(target) &&
          ![...files.keys()].some((f) => f.startsWith(target + '/')))
      ) {
        errors.push(
          file + ' com caminho ausente ou externo ao repositório ' + href,
        );
        continue;
      }
      if (/\.md$/i.test(target)) {
        if (anchor && !hasHeading(files.get(target), anchor)) {
          errors.push(file + ' com seção ausente ' + href);
        }
        todo.push(target);
      }
    }
  }
  for (const name of files.keys()) {
    if (/\.md$/i.test(name) && !seen.has(name))
      errors.push('Sem caminho pelo mapa — ' + name);
  }
  return errors;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const names = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8' },
  )
    .split('\0')
    .filter((name) => name && existsSync(name));
  const files = new Map(
    names.map((name) => [
      name,
      /\.md$/i.test(name) ? readFileSync(name, 'utf8') : null,
    ]),
  );
  const errors = audit(files);
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else {
    const total = names.filter((n) => /\.md$/i.test(n)).length;
    console.log(
      total +
        ' documentos acessíveis pelo mapa. Links e revisões dos guias conferidos.',
    );
  }
}
