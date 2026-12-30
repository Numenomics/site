/** The row that saves, opens, and deletes projects. */
import { el } from './dom';
import type { Project, ProjectStore } from './projects';

export type Workspace = Omit<Project, 'id' | 'name' | 'updated'>;

type Host = {
  read: () => Workspace;
  /** Puts a project in the editors. */
  open: (project: Project) => void;
  /** Puts a starter model in the editors. */
  create: () => void;
  /** The project now holds what is in the editors. */
  saved: (project: Project) => void;
  removed: () => void;
  fail: (title: string, reason: string) => void;
};

export function projectBar(node: HTMLElement, store: ProjectStore | null, host: Host) {
  const name = el('input');
  name.type = 'text';
  name.maxLength = 80;
  name.autocomplete = 'off';
  name.spellcheck = false;
  const button = (text: string) => {
    const b = el('button', '', text);
    b.type = 'button';
    return b;
  };
  const save = button('Save');
  const create = button('New');
  const remove = button('Delete');
  const state = el('span', 'num-pg-muted');
  state.setAttribute('role', 'status');
  const saved = el('select');
  saved.autocomplete = 'off';
  const picker = el('label', 'num-pg-saved', 'Saved', saved);

  let projects: Project[] = [];
  let current: Project | null = null;
  /** The name and contents when the project was last saved or opened. */
  let clean = '';
  let asking = 0;

  const text = (title: string, { source, data, settings: s, encodings }: Workspace) =>
    JSON.stringify([title, source, data, s.sampler, s.chains, s.warmup, s.draws, s.seed, encodings]);
  const contents = () => text(name.value.trim(), host.read());

  const refresh = () => {
    if (!store) return;
    remove.hidden = !current;
    picker.hidden = projects.length === 0;
    state.textContent = !current ? '' : contents() === clean ? 'Saved' : 'Unsaved changes';
  };

  const relist = async () => {
    projects = (await store?.list()) ?? [];
    saved.replaceChildren(
      new Option(current ? 'Open another' : 'Open a project', ''),
      ...projects.map((p) => new Option(p.name, p.id)),
    );
    saved.value = current?.id ?? '';
    refresh();
  };

  /** Names what is in the editors: a saved project, perhaps with changes, or something new. */
  const attach = (project: Project | null, title: string) => {
    current = project;
    name.value = title;
    clean = project ? text(project.name, project) : contents();
    calm();
    if (store) saved.value = project?.id ?? '';
    refresh();
  };

  const attempt = async (title: string, act: () => Promise<void>) => {
    try {
      await act();
    } catch (err) {
      const full = (err as Error | null)?.name === 'QuotaExceededError';
      host.fail(
        title,
        full
          ? 'This browser has no more space for this site. Delete a project, then try again.'
          : `The browser reported: ${(err as Error | null)?.message ?? err}. Download the model or copy a link to keep your work.`,
      );
    }
  };

  /** Puts Delete back after it asked for a second click. */
  const calm = () => {
    clearTimeout(asking);
    asking = 0;
    remove.textContent = 'Delete';
  };

  save.addEventListener('click', () => {
    void attempt('The project was not saved', async () => {
      const title = freeName(name.value.trim() || 'Untitled', projects, current?.id);
      const project: Project = {
        ...host.read(),
        id: current?.id ?? crypto.randomUUID(),
        name: title,
        updated: Date.now(),
      };
      await store?.save(project);
      host.saved(project);
      attach(project, title);
      await relist();
    });
  });
  create.addEventListener('click', () => {
    host.create();
    name.focus();
    name.select();
  });
  remove.addEventListener('click', () => {
    if (!asking) {
      remove.textContent = 'Delete for good?';
      asking = window.setTimeout(calm, 4000);
      return;
    }
    calm();
    void attempt('The project was not deleted', async () => {
      if (!current) return;
      await store?.remove(current.id);
      host.removed();
      // The editors keep the contents, so a mistake can still be saved again.
      attach(null, name.value);
      await relist();
      state.textContent = 'Deleted. The editors still have a copy.';
      save.focus();
    });
  });
  remove.addEventListener('blur', calm);
  name.addEventListener('input', refresh);
  name.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') save.click();
  });
  saved.addEventListener('change', () => {
    const { value } = saved;
    void attempt('The project did not open', async () => {
      // Another tab may have saved it since the list was made.
      await relist();
      const project = projects.find((p) => p.id === value);
      if (project) host.open(project);
    });
  });

  if (store) {
    node.replaceChildren(el('label', '', 'Project', name), save, create, remove, state, picker);
    void attempt('Saved projects could not be listed', relist);
  } else {
    node.replaceChildren(
      el('label', '', 'Project', name),
      create,
      el(
        'span',
        'num-pg-muted',
        'This browser does not let the page save projects, as in some private windows. Copy a link to keep your work.',
      ),
    );
  }
  return {
    attach,
    refresh,
    get name() {
      return name.value.trim();
    },
  };
}

/** Adds a number if another project already has the name. */
export function freeName(name: string, projects: Pick<Project, 'id' | 'name'>[], id?: string): string {
  const taken = new Set(projects.filter((p) => p.id !== id).map((p) => p.name));
  let free = name;
  for (let n = 2; taken.has(free); n += 1) free = `${name} ${n}`;
  return free;
}
