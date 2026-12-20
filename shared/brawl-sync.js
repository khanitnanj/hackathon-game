// The path of a ball is deterministic until the global speed changes. Keep a
// separate baseline per WebSocket. Never reference a frame skipped by backpressure.
export function brawlEncoder() {
  let previous;
  return state => {
    if (state.type !== 'state') return state;
    const base = previous;
    previous = state.mode === 'brawl' && state.phase === 'playing'
      ? { code: state.code, startsAt: state.startsAt, brawlSpeed: state.brawlSpeed, ids: new Set(state.targets.map(t => t.id)) } : null;
    if (!previous || !base || base.code !== state.code || base.startsAt !== state.startsAt ||
        base.brawlSpeed !== state.brawlSpeed) return state;
    return { ...state, targetIds: [...previous.ids], targets: state.targets.filter(t => !base.ids.has(t.id)) };
  };
}

export function restoreBrawlTargets(state, previous) {
  if (!state.targetIds) return state.targets;
  const byId = new Map(previous.targets.map(t => [t.id, t]));
  for (const target of state.targets) byId.set(target.id, target);
  return state.targetIds.map(id => byId.get(id));
}
