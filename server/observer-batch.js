import { brawlEncoder } from '../shared/brawl-sync.js';

export const OBSERVER_INTERVAL_MS = 100;

// One queue per display. Keep shot effects, but transmit only the latest
// scoreboard/target set within a phase. Encode deltas *after* coalescing.
export function createObserverBatch(compact) {
  const encode = compact ? brawlEncoder() : state => state;
  let messages = [], lastState = -1;
  function add(message) {
    if (message.type === 'state') {
      const previous = messages[lastState];
      if (previous && previous.code === message.code && previous.mode === message.mode &&
          previous.phase === message.phase && previous.arcade?.stage === message.arcade?.stage &&
          previous.wave === message.wave) {
        messages[lastState] = message;
        return;
      }
      lastState = messages.length;
    }
    messages.push(message);
  }
  function flush(now, blocked) {
    if (!messages.length) return;
    if (blocked) {
      // A slow screen can skip effects. Retry the last state even after the
      // final score, when there may never be another broadcast.
      messages = lastState < 0 ? [] : [messages[lastState]];
      lastState = messages.length - 1;
      return;
    }
    const batch = { type: 'observer-batch', now, messages: messages.map(encode) };
    messages = [];
    lastState = -1;
    return batch;
  }
  return { add, flush };
}
