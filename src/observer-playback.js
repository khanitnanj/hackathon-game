export const OBSERVER_DELAY_MS = 5000;
const FRAME_MS = 1000 / 30;

// Use server time for the gaps between batches. Track the smallest transit
// delay so a late packet can't stall the display or rewind the clock.
export function createPlayback() {
  const queue = [];
  let start, serverOffset = -Infinity, nextFrame = 0;
  return {
    push(batch, receivedAt) {
      start ??= receivedAt + OBSERVER_DELAY_MS;
      serverOffset = Math.max(serverOffset, batch.now - receivedAt);
      // A suspended tab must resync from a full state, never drop a delta.
      if (queue.length >= 80) return false;
      queue.push(batch);
      return true;
    },
    remaining(time) {
      return start === undefined ? null : Math.max(0, start - time);
    },
    frame(time, receive) {
      if (time < nextFrame - 0.5) return false;
      if (time - nextFrame > FRAME_MS) nextFrame = time;
      nextFrame += FRAME_MS;
      if (start !== undefined && time >= start) {
        const now = time + serverOffset - OBSERVER_DELAY_MS;
        while (queue.length && queue[0].now <= now) {
          for (const message of queue.shift().messages) receive(message, now);
        }
      }
      return true;
    },
  };
}
