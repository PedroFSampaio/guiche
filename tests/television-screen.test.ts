import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { emptyState, mutate, type Member } from '../lib/queue.ts';
import { visibleQueue } from '../lib/visible-queue.ts';

// Render the actual TSX component with the same JSX transform as the application.
const compiled = path.join(mkdtempSync(path.resolve('.local-tools/tv-render-')), 'screen.cjs');
writeFileSync(compiled, ts.transpileModule(readFileSync('components/television-screen.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText);
const { TelevisionScreen } = createRequire(import.meta.url)(compiled);
const reception: Member = { email: 'r', name: 'Recepção', role: 'reception', location: '' };
const tv: Member = { email: 'tv', name: 'TV', role: 'tv', location: '' };

function render(state = emptyState()) {
    const data = visibleQueue(state, tv, null);
    return renderToStaticMarkup(React.createElement(TelevisionScreen, {
        current: null, recent: data.announcements, waiting: data.patients,
        enabled: false, onEnable: () => {}, now: Date.now(),
    }));
}

test('TV liberada renderiza a fila enviada pela API sem nomes de pacientes aguardando', () => {
    const state = emptyState();
    for (const service of ['AC', 'RM', 'ED'] as const)
        mutate(state, reception, { action: 'create', service, name: 'Pessoa Fictícia' });
    const html = render(state);
    for (const code of ['AC-001', 'RM-001', 'ED-001']) assert.ok(html.includes(code));
    assert.ok(!html.includes('Pessoa Fictícia'));
});

test('TV renderiza fila vazia e mantém a ordem de prioridade da API', () => {
    assert.ok(render().includes('Bem-vindo.'));
    const state = emptyState();
    mutate(state, reception, { action: 'create', service: 'AC', name: 'Pessoa Comum' });
    mutate(state, reception, { action: 'create', service: 'AC', name: 'Pessoa Prioritária', priority: true });
    const html = render(state);
    assert.ok(html.includes('AC-002'));
    assert.ok(!html.includes('AC-001'));
});
