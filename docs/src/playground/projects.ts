/** Named playground projects, kept in IndexedDB on this device. */
import type { Encodings } from './tabular';

export type Settings = {
  sampler: string;
  chains: number;
  warmup: number;
  draws: number;
  seed: number;
};

export type Project = {
  id: string;
  name: string;
  source: string;
  data: string;
  settings: Settings;
  /** The labels behind the group numbers in `data`, if it came from a table. */
  encodings?: Encodings;
  /** Milliseconds since 1970. */
  updated: number;
};

export type ProjectStore = {
  /** All projects, the most recently saved first. */
  list(): Promise<Project[]>;
  /** Adds the project, or replaces the one with the same id. */
  save(project: Project): Promise<void>;
  remove(id: string): Promise<void>;
};

const DATABASE = 'numenomics-workspace-v1';
const PROJECTS = 'projects';

/**
 * Opens the store, or returns null if the browser does not let this page keep data, as in some
 * private windows.
 */
export async function openProjects(
  factory: () => IDBFactory | undefined = () => globalThis.indexedDB,
): Promise<ProjectStore | null> {
  let db: IDBDatabase;
  try {
    // Reading `indexedDB` can itself throw when storage is blocked.
    const idb = factory();
    if (!idb) return null;
    const request = idb.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(PROJECTS, { keyPath: 'id' });
    db = await settled(request);
  } catch {
    return null;
  }
  // Let another tab upgrade or delete the database.
  db.onversionchange = () => db.close();

  const write = async (change: (projects: IDBObjectStore) => void): Promise<void> => {
    const transaction = db.transaction(PROJECTS, 'readwrite');
    change(transaction.objectStore(PROJECTS));
    // The disk can still refuse after the request succeeds, so wait for the whole transaction.
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  };
  return {
    async list() {
      const all: Project[] = await settled(
        db.transaction(PROJECTS).objectStore(PROJECTS).getAll(),
      );
      return all.sort((a, b) => b.updated - a.updated);
    },
    save: (project) => write((projects) => projects.put(project)),
    remove: (id) => write((projects) => projects.delete(id)),
  };
}

const settled = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
