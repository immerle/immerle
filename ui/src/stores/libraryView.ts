import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Sort } from '../utils/sortRows';

const STORAGE_KEY = 'immerle.libraryView.v1';

export type ViewMode = 'grid' | 'list';

/** How one library section is shown: tiles or rows, and its sort. */
export interface SectionView {
  mode: ViewMode;
  sort: Sort;
}

const DEFAULTS: Record<string, SectionView> = {
  albums: { mode: 'grid', sort: { key: 'name', desc: false } },
  artists: { mode: 'grid', sort: { key: 'name', desc: false } },
  genres: { mode: 'grid', sort: { key: 'name', desc: false } },
  tracks: { mode: 'list', sort: { key: 'title', desc: false } },
};

interface LibraryViewState {
  sections: Record<string, SectionView>;
  hydrate: () => Promise<void>;
  set: (section: string, patch: Partial<SectionView>) => void;
}

/** Each library section's view mode and sort, remembered across restarts. */
export const useLibraryView = create<LibraryViewState>((set, get) => ({
  sections: DEFAULTS,
  hydrate: async () => {
    try {
      const v = await AsyncStorage.getItem(STORAGE_KEY);
      if (v) set({ sections: { ...DEFAULTS, ...(JSON.parse(v) as Record<string, SectionView>) } });
    } catch {
      /* keep defaults */
    }
  },
  set: (section, patch) => {
    const sections = { ...get().sections, [section]: { ...(get().sections[section] ?? DEFAULTS.albums), ...patch } };
    set({ sections });
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(sections));
  },
}));

/** One section's view, with its setter. */
export function useSectionView(section: string) {
  const view = useLibraryView((s) => s.sections[section] ?? DEFAULTS.albums);
  const setView = useLibraryView((s) => s.set);
  return [view, (patch: Partial<SectionView>) => setView(section, patch)] as const;
}
