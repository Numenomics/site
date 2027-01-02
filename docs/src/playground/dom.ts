/** Element builders. Strings always become text nodes, never markup. */

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

export function svg(
  tag: string,
  attrs: Record<string, string | number>,
  ...children: (Node | string)[]
): SVGElement {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  node.append(...children);
  return node;
}

export const num = (value: number | null | undefined, digits: number): string =>
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—';

export const plural = (count: number, noun: string): string =>
  `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;

export const message = (text: string) => el('p', 'num-pg-message', text);

/** A row of buttons of which one is pressed. */
export function choice<T extends string>(
  label: string,
  options: readonly (readonly [T, string])[],
  selected: T,
  pick: (value: T) => void,
): HTMLElement {
  const group = el('div', 'num-pg-choice');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  for (const [value, text] of options) {
    const button = el('button', '', text);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(value === selected));
    button.addEventListener('click', () => {
      for (const other of group.children) {
        other.setAttribute('aria-pressed', String(other === button));
      }
      pick(value);
    });
    group.append(button);
  }
  return group;
}

export function dropdown(
  label: string,
  options: string[],
  selected: string,
  pick: (value: string) => void,
): HTMLElement {
  const select = el('select', '', ...options.map((o) => new Option(o, o, false, o === selected)));
  select.autocomplete = 'off';
  select.addEventListener('change', () => pick(select.value));
  return el('label', 'num-pg-dropdown', label, select);
}

export function copyButton(code: HTMLElement): HTMLButtonElement {
  const copy = el('button', '', 'Copy');
  copy.type = 'button';
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.textContent ?? '');
      copy.textContent = 'Copied';
    } catch {
      getSelection()?.selectAllChildren(code);
      copy.textContent = 'Selected';
    }
    setTimeout(() => {
      copy.textContent = 'Copy';
    }, 2000);
  });
  return copy;
}
