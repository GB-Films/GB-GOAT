import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProjectPermissions } from '../pages/project-detail/ProjectPermissions';
import type { Collaborator } from '../pages/project-detail/types';
import { ProjectScopePermissions } from './ProjectScopePermissions';

const scope = {
  areas: ['Arte'],
  subcategories: [{ key: 'Arte||Utilería', area: 'Arte', subcategory: 'Utilería', budget: 0 }],
};
const person: Collaborator = {
  email: 'equipo@example.invalid', role: 'jefe_area', allowedTabs: ['areas'],
  allowedCategories: [], allowedSubcategories: ['Arte||Utilería'], canEditBudgetAreas: true,
};
const render = (updates: Partial<Collaborator>) => renderToStaticMarkup(createElement(ProjectPermissions, {
  ...scope, people: [{ ...person, ...updates }], activeAreas: scope.areas, roles: ['jefe_area'], tabs: [],
  labels: { jefe_area: 'Área', jefe_produccion: 'Producción', admin: 'Admin' },
  manageRoles: false, canAssign: false, onUpdate: async () => {}, onRemove: async () => {}, onRole: async () => {},
}));

test('el resumen distingue una subcategoría suelta de un área completa y respeta exclusiones', () => {
  assert.match(render({}), /Edición · Arte \(parcial\)/);
  assert.match(render({ excludedSubcategories: ['Arte||Utilería'] }), /Sin áreas activas asignadas/);
  assert.match(render({ allowedCategories: ['Arte'], canEditBudgetAreas: false }), /Solo lectura · Arte</);
  const html = renderToStaticMarkup(createElement(ProjectScopePermissions, { ...scope, access: person, onChange() {} }));
  assert.match(html, /aria-pressed="mixed"/);
  assert.match(html, /Arte · Parcial/);
  assert.match(html, /Arte \/ Utilería: incluida/);
});

test('el equipo empieza cerrado y nunca anuncia edición sin la pestaña de áreas', () => {
  const html = render({ allowedTabs: [] });
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /Sin pestaña de áreas/);
  assert.doesNotMatch(html, /Edición|Editar áreas|Quitar acceso/);
  assert.match(render({ role: 'admin' }), /Acceso completo al proyecto/);
});
