import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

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
      if (ts.isJsxElement(node)) {
        const children = node.children.filter(child => !(ts.isJsxText(child) && !child.text.trim()));
        for (let i = 0; i < children.length - 1; i++) {
          const label = children[i]; const input = children[i + 1];
          if (ts.isJsxElement(label) && label.openingElement.tagName.getText(source) === 'Text' && ts.isJsxSelfClosingElement(input) && input.tagName.getText(source) === 'TextInput') {
            const text = label.children.map(child => child.getText(source).trim()).join('');
            if (fields.includes(text)) {
              const props = input.attributes.properties.map(prop => prop.getText(source)).join(' ');
              const accessibleName = input.attributes.properties.find(prop => ts.isJsxAttribute(prop) && prop.name.getText(source) === 'accessibilityLabel');
              assert.ok(accessibleName && ts.isJsxAttribute(accessibleName) && accessibleName.initializer && ts.isStringLiteral(accessibleName.initializer));
              assert.equal(accessibleName.initializer.text, text);
              assert.match(props, /placeholderTextColor="#596B61"/);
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

test('input and placeholder colors meet normal text contrast against white', () => {
  function luminance(hex: string) {
    const channels = hex.match(/[\da-f]{2}/gi)!.map(part => parseInt(part, 16) / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }
  for (const file of ['Today.tsx', 'TaskBacklog.tsx', 'App.tsx']) {
    const source = readFileSync(fileURLToPath(import.meta.url).replace(/inputLabels\.test\.mts$/, file), 'utf8');
    const inputs = [...source.matchAll(/<TextInput\b[^>]*\/>/g)];
    assert.ok(inputs.length);
    for (const [input] of inputs) {
      const placeholder = input.match(/placeholderTextColor="#([0-9a-f]{6})"/i)?.[1];
      const style = input.includes('style={styles.input}') ? source.match(/input:\s*\{([^}]+)\}/)?.[1] : input.match(/style=\{\{([^}]+)\}\}/)?.[1];
      assert.ok(style && placeholder);
      const foreground = style.match(/(?:^|[,\s])color:\s*['"]#([0-9a-f]{6})['"]/i)?.[1];
      const background = style.match(/backgroundColor:\s*['"](white|#[0-9a-f]{6})['"]/i)?.[1];
      assert.ok(foreground && background);
      const bg = luminance(background.toLowerCase() === 'white' ? 'ffffff' : background.slice(1));
      for (const color of [foreground, placeholder]) {
        const fg = luminance(color);
        assert.ok((Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05) >= 4.5, `${file}: insufficient contrast`);
      }
    }
  }
});
