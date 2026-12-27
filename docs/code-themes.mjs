import { readFileSync } from 'node:fs';

// Syntax themes for Expressive Code. The hex values come from the shared tokens,
// so a change there reaches the code blocks at the next build.
const css = readFileSync(new URL('../public/assets/tokens.css', import.meta.url), 'utf8');
const pairs = [...css.matchAll(/--num-([\w-]+): light-dark\((#\w{6}), (#\w{6})\)/g)];

function theme(type) {
  const c = Object.fromEntries(
    pairs.map(([, name, light, dark]) => [name, type === 'light' ? light : dark]),
  );
  const rule = (foreground, ...scope) => ({ scope, settings: { foreground } });
  return {
    name: `numenomics-${type}`,
    type,
    colors: {
      'editor.background': c.sheet,
      'editor.foreground': c.ink,
      'editorGroupHeader.tabsBackground': c.wash,
      'editorGroupHeader.tabsBorder': c.line,
      'tab.activeBackground': c.sheet,
      'tab.activeForeground': c.ink,
      'tab.activeBorderTop': c.plum,
      'titleBar.activeBackground': c.wash,
      'titleBar.activeForeground': c.body,
      'titleBar.border': c.line,
      'terminal.background': c.sheet,
      'terminal.foreground': c.ink,
    },
    tokenColors: [
      { settings: { foreground: c.ink, background: c.sheet } },
      rule(c.muted, 'comment', 'punctuation.definition.comment'),
      rule(c.plum, 'keyword', 'storage', 'keyword.operator.distribution'),
      rule(
        c.ink,
        'keyword.operator.arithmetic',
        'keyword.operator.assignment',
        'keyword.operator.comparison',
        'keyword.operator.pipe',
        'entity.name.function',
        'entity.name.type.model',
        'support.function',
        'variable',
      ),
      rule(c.moss, 'storage.type', 'support.type', 'support.class', 'entity.name.type', 'entity.name.tag'),
      rule(c.copper, 'constant', 'support.constant', 'constant.numeric', 'constant.language'),
      rule(c.clay, 'string', 'punctuation.definition.string'),
      // Shell arguments. In clay, every command would look like an error.
      rule(c.ink, 'string.unquoted'),
    ],
  };
}

export default [theme('dark'), theme('light')];
