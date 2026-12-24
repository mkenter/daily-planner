import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { palettes, plannerInputStyle } from './theme.ts';

// Inspect JSX structure so the labels must remain visible independently of input values.
for (const [file, fields] of Object.entries({
  'Today.tsx': ['Private calendar HTTPS link', 'Commitment title', 'Start time (HH:MM)', 'End time (HH:MM)'],
  'TaskBacklog.tsx': ['Task or goal title', 'Due date (optional, YYYY-MM-DD)'],
  'App.tsx': ['Intention'],
})) {
  test(`${file} keeps visible labels directly before their inputs`, () => {
    const source = ts.createSourceFile(file, readFileSync(fileURLToPath(import.meta.url).replace(/inputLabels\.test\.mts$/, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const found = new Set<string>();
    function visit(node: ts.Node) {
      if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
        const children = node.children.filter(child => !(ts.isJsxText(child) && !child.text.trim()));
        for (let i = 0; i < children.length - 1; i++) {
          const label = children[i]; const input = children[i + 1];
          if (ts.isJsxElement(label) && label.openingElement.tagName.getText(source) === 'Copy' && ts.isJsxSelfClosingElement(input) && input.tagName.getText(source) === 'TextInput') {
            const text = label.children.map(child => child.getText(source).trim()).join('');
            if (fields.includes(text)) {
              const props = input.attributes.properties.map(prop => prop.getText(source)).join(' ');
              const accessibleName = input.attributes.properties.find(prop => ts.isJsxAttribute(prop) && prop.name.getText(source) === 'accessibilityLabel');
              assert.ok(accessibleName && ts.isJsxAttribute(accessibleName) && accessibleName.initializer && ts.isStringLiteral(accessibleName.initializer));
              assert.equal(accessibleName.initializer.text, text);
              assert.match(props, /placeholderTextColor=\{colors\.muted\}/);
              assert.match(props, /style=\{input\}/);
              found.add(text);
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    assert.deepEqual([...found].sort(), [...fields].sort());
  });
}

function luminance(hex: string) {
  const channels = hex.slice(1).match(/[\da-f]{2}/gi)!.map(part => parseInt(part, 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

test('themed input values and placeholders meet normal text contrast in both appearances', () => {
  for (const [appearance, theme] of Object.entries(palettes)) {
    const input = plannerInputStyle(theme);
    for (const [text, surface] of [
      [input.color, input.backgroundColor], [theme.muted, input.backgroundColor],
      [theme.accent, theme.background], [theme.accent, theme.surface],
      [theme.text, theme.background], [theme.muted, theme.background],
      [theme.tintInk, theme.tint], [theme.onAccent, theme.accent],
    ]) {
      const foreground = luminance(text);
      const background = luminance(surface);
      assert.ok((Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05) >= 4.5,
        `${appearance}: insufficient contrast for ${text} on ${surface}`);
    }
  }
});

test('functional outlines and timeline markers have at least 3:1 contrast against adjacent surfaces', () => {
  for (const { line, background, surface, tint } of Object.values(palettes)) {
    for (const adjacent of [background, surface, tint]) {
      const colors = [luminance(line), luminance(adjacent)];
      assert.ok((Math.max(...colors) + 0.05) / (Math.min(...colors) + 0.05) >= 3);
    }
  }
});
