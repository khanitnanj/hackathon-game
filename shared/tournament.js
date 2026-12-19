export const TOURNAMENT_MODES = Object.freeze(['ducks', 'peek', 'memory', 'brawl']);

// Integer hundredths keep every displayed stage result and the total consistent.
export const TOURNAMENT_POINTS = Object.freeze({
  maximum: 10000,
  peekHit: 125,
  peekDecoy: 250,
  memoryStar: 1250,
  memoryForbidden: 1250,
  brawlHit: 500,
  brawlSabotage: 2000,
});
