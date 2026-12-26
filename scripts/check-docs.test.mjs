import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audit } from './check-docs.mjs';

const revision = '\n\n> Revisão em 2026-01-02T03:04:05Z\n';
const sample = (link) =>
  new Map([
    ['README.md', '[Mapa](docs/README.md)'],
    ['docs/README.md', '# Mapa' + revision + '\n[Guia](' + link + ')'],
    [
      'docs/guia.md',
      '# Guia' +
        revision +
        '\n[Raiz](../README.md)\n\n## Aprovação móvel' +
        revision,
    ],
  ]);

test('segue caminhos e seções locais com acentos', () => {
  assert.deepEqual(audit(sample('guia.md#aprova%C3%A7%C3%A3o-m%C3%B3vel')), []);
});

test('rejeita links quebrados, caminhos externos e seções ausentes', () => {
  for (const link of [
    'inexistente.md',
    '../../privado',
    '/fora',
    'guia.md#antiga',
    '%zz',
  ]) {
    assert(audit(sample(link)).some((s) => s.includes(link)));
  }
});

test('detecta ciclos que o mapa não alcança e mapa ausente na raiz', () => {
  const files = sample('guia.md');
  files.set('README.md', '');
  files.set('docs/a.md', '[B](b.md)');
  files.set('docs/b.md', '[A](a.md)');
  const result = audit(files);
  assert.equal(result.filter((s) => s.includes('Sem caminho')).length, 2);
  assert(result.some((s) => s.includes('sem acesso')));
});

test('recusa revisão ausente ou inválida e ignora exemplos em bloco de código', () => {
  const files = sample('guia.md');
  const good =
    files.get('docs/guia.md') +
    '\n~~~text\n## Exemplo\n[Link](ignorar.md)\n~~~\n';
  files.set('docs/guia.md', good);
  assert.deepEqual(audit(files), []);
  for (const wrong of [
    good.replace(revision, '\n'),
    good.replace('01-02', '02-31'),
  ]) {
    files.set('docs/guia.md', wrong);
    assert(audit(files).some((s) => s.includes('revisão válida')));
  }
});

test('aceita também guias com quebras de linha do Windows', () => {
  const files = sample('guia.md#aprovação-móvel');
  for (const [name, value] of files)
    files.set(name, value.replaceAll('\n', '\r\n'));
  assert.deepEqual(audit(files), []);
});
