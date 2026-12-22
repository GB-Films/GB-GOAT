import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { GoatEntryScreen } from '../components/GoatEntryScreen';

const renderEntry = (props: Parameters<typeof GoatEntryScreen>[0]) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(GoatEntryScreen, props)));

test('la portada general ofrece el ingreso y los enlaces de información', () => {
  const html = renderEntry({ login: { onClick: () => {}, busy: false } });
  assert.match(html, />Ingresar al sistema<\/button>/);
  assert.match(html, /Usá tu cuenta de Google/);
  assert.match(html, /privacy\.html/);
  assert.doesNotMatch(html, /Darme de alta como proveedor/);
});

test('la portada de un enlace ofrece el alta únicamente cuando la invitación está habilitada', () => {
  const login = { href: '/login' };
  const invitation = { onStart: () => {}, checking: false };
  const valid = renderEntry({ login, invitation });
  assert.match(valid, />Darme de alta como proveedor<\/button>/);
  assert.match(valid, /href="\/login"[^>]*>/);
  assert.match(valid, /<a (?=[^>]*href="\/login")[^>]*bg-white/);
  assert.match(valid, /bg-slate-950[^>]*>.*Darme de alta como proveedor/);

  const expired = renderEntry({ login, alert: 'Este enlace venció.' });
  assert.match(expired, /Este enlace venció/);
  assert.match(expired, /Ingresar al sistema/);
  assert.doesNotMatch(expired, /Darme de alta como proveedor/);

  const checking = renderEntry({ login, invitation: { ...invitation, checking: true } });
  assert.match(checking, /disabled=""[^>]*>.*Comprobando invitación…<\/button>/);
  assert.doesNotMatch(checking, /href="\/login"/);
  assert.equal(checking.match(/disabled=""/g)?.length, 2);
});

test('mientras se valida el enlace no hay acciones de ingreso ni alta', () => {
  const html = renderEntry({ login: { href: '/login' }, invitation: 'loading' });
  assert.match(html, /role="status"[^>]*>.*Comprobando invitación…/);
  assert.doesNotMatch(html, /href="\/login"|<button|Ingresar al sistema|Usá tu cuenta de Google|Darme de alta como proveedor/);
});
