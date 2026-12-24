import { create } from 'zustand';

export interface ConfirmRequest {
  title: string;
  /** What exactly is affected, e.g. the item's name. */
  message?: string;
  /** Label of the button that goes ahead: names the action, never just "OK". */
  confirmLabel: string;
  onConfirm: () => void;
}

interface ConfirmState {
  request: ConfirmRequest | null;
  ask: (request: ConfirmRequest) => void;
  /** Closes the dialog, running the action only when `accepted`. */
  settle: (accepted: boolean) => void;
}

/** Pending confirmation, rendered by <ConfirmHost /> on web. */
export const useConfirm = create<ConfirmState>((set, get) => ({
  request: null,
  ask: (request) => set({ request }),
  settle: (accepted) => {
    const { request } = get();
    set({ request: null });
    if (accepted) request?.onConfirm();
  },
}));
