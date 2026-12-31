import { create } from 'zustand';

/**
 * Favourite and recently used models. They are a convenience of this browser, not data of a customer,
 * so they stay in local storage and are not sent to the server.
 */
interface LibraryPrefs {
  favourites: string[];
  recent: string[];
  toggleFavourite(id: string): void;
  used(id: string): void;
}

const KEY = 'rackplanner.models';
const RECENT = 8;

function stored(): Pick<LibraryPrefs, 'favourites' | 'recent'> {
  const texts = (value: unknown) =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  try {
    const { favourites, recent } = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { favourites: texts(favourites), recent: texts(recent) };
  } catch {
    return { favourites: [], recent: [] };
  }
}

export const useLibraryPrefs = create<LibraryPrefs>()((set, get) => {
  const keep = (change: Partial<LibraryPrefs>) => {
    set(change);
    const { favourites, recent } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify({ favourites, recent }));
    } catch {
      // Private browsing without storage: the lists last until the page is closed.
    }
  };
  return {
    ...stored(),
    toggleFavourite(id) {
      const { favourites } = get();
      keep({
        favourites: favourites.includes(id) ? favourites.filter((f) => f !== id) : [...favourites, id],
      });
    },
    used: (id) => keep({ recent: [id, ...get().recent.filter((r) => r !== id)].slice(0, RECENT) }),
  };
});
