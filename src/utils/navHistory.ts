export interface NavHistoryState {
  entries: string[];
  index: number;
}

export function createNavHistory(initialPath = ''): NavHistoryState {
  if (!initialPath) {
    return { entries: [], index: -1 };
  }
  return { entries: [initialPath], index: 0 };
}

export function pushNavHistory(
  state: NavHistoryState,
  nextPath: string
): NavHistoryState {
  if (!nextPath) return state;
  const current = state.index >= 0 ? state.entries[state.index] : null;
  if (current === nextPath) return state;

  const trimmed = state.entries.slice(0, state.index + 1);
  trimmed.push(nextPath);
  const capped = trimmed.length > 60 ? trimmed.slice(trimmed.length - 60) : trimmed;
  return {
    entries: capped,
    index: capped.length - 1,
  };
}

export function canGoBack(state: NavHistoryState): boolean {
  return state.index > 0;
}

export function canGoForward(state: NavHistoryState): boolean {
  return state.index >= 0 && state.index < state.entries.length - 1;
}

export function stepNavBack(state: NavHistoryState): {
  next: NavHistoryState;
  path: string | null;
} {
  if (!canGoBack(state)) {
    return { next: state, path: null };
  }
  const nextIndex = state.index - 1;
  return {
    next: { entries: state.entries, index: nextIndex },
    path: state.entries[nextIndex],
  };
}

export function stepNavForward(state: NavHistoryState): {
  next: NavHistoryState;
  path: string | null;
} {
  if (!canGoForward(state)) {
    return { next: state, path: null };
  }
  const nextIndex = state.index + 1;
  return {
    next: { entries: state.entries, index: nextIndex },
    path: state.entries[nextIndex],
  };
}
