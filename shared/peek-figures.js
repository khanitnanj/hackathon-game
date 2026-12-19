const polygon = (color, points) => ({ color, points });
const rectangle = (color, x, y, w, h) => polygon(color, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
const circle = (color, x, y, r) => ({ color, x, y, r });

const figures = {
  bandit: [
    rectangle('#253342', -.38, -1.15, .29, .9), rectangle('#253342', .09, -1.15, .29, .9),
    rectangle('#14202a', -.43, -1.2, .37, .15), rectangle('#14202a', .06, -1.2, .37, .15),
    polygon('#e5dbc5', [[-.43, .5], [.43, .5], [.46, -.32], [-.46, -.32]]),
    polygon('#e5dbc5', [[-.43, .44], [-.64, .27], [-.69, -.28], [-.49, -.31], [-.34, .15]]),
    polygon('#e5dbc5', [[.43, .44], [.64, .27], [.69, -.28], [.49, -.31], [.34, .15]]),
    rectangle('#364352', -.44, -.12, .88, .12), rectangle('#364352', -.43, .14, .86, .12),
    rectangle('#a74836', -.46, -.34, .92, .11), rectangle('#edc882', -.08, -.34, .16, .11),
    circle('#e9b58f', 0, .8, .3),
    polygon('#202f3c', [[-.3, .88], [-.32, 1.04], [-.18, 1.17], [.17, 1.17], [.31, 1.04], [.3, .88]]),
    rectangle('#111c28', -.31, .75, .62, .19),
    polygon('#111c28', [[.28, .85], [.48, .98], [.43, .75], [.28, .77]]),
    rectangle('#f9e8cd', -.13, .59, .26, .045),
  ],
  princess: [
    polygon('#96592c', [[-.31, 1.01], [.31, 1.01], [.42, .18], [-.42, .18]]),
    rectangle('#e9b58f', -.26, -.99, .18, .4), rectangle('#e9b58f', .08, -.99, .18, .4),
    rectangle('#ad456b', -.3, -1.12, .25, .15), rectangle('#ad456b', .05, -1.12, .25, .15),
    polygon('#dd73a5', [[-.25, .45], [.25, .45], [.32, -.12], [.69, -.94], [-.69, -.94], [-.32, -.12]]),
    polygon('#f3b7cd', [[-.26, .42], [-.5, .3], [-.64, -.12], [-.47, -.2], [-.24, .1]]),
    polygon('#f3b7cd', [[.26, .42], [.5, .3], [.64, -.12], [.47, -.2], [.24, .1]]),
    polygon('#f6c8dc', [[0, -.07], [.48, -.87], [-.48, -.87]]),
    rectangle('#e8c463', -.3, -.12, .6, .1), circle('#91e3db', 0, -.07, .1),
    circle('#f0c6a5', 0, .8, .28),
    polygon('#d29a48', [[-.29, .94], [-.2, 1.08], [.14, 1.1], [.3, .92], [.04, .94], [-.09, 1.02]]),
    rectangle('#283344', -.15, .78, .045, .065), rectangle('#283344', .105, .78, .045, .065),
    rectangle('#ad456b', -.07, .62, .14, .035),
    polygon('#f4ce59', [[-.3, 1.05], [-.38, 1.36], [-.13, 1.2], [0, 1.48], [.13, 1.2], [.38, 1.36], [.3, 1.05]]),
    circle('#e57eaa', 0, 1.23, .075),
  ],
};

export const PEEK_FIGURES = Object.freeze({
  ...figures,
  disguised: [...figures.bandit, rectangle('#dd73a5', -.45, -.06, .15, .14), circle('#e8c463', 0, .34, .06)],
  revealed: [...figures.bandit.slice(0, 10), figures.princess[0], ...figures.princess.slice(10), rectangle('#111c28', -.31, .38, .62, .12)],
  captive: [...figures.princess, rectangle('#253342', -.44, .22, .8, .16), circle('#e9b58f', .37, .3, .11)],
});

const bounds = Object.fromEntries(Object.entries(PEEK_FIGURES).map(([name, parts]) => {
  const points = parts.flatMap(p => p.points || [[p.x - p.r, p.y - p.r], [p.x + p.r, p.y + p.r]]);
  return [name, { left: Math.min(...points.map(p => p[0])), right: Math.max(...points.map(p => p[0])), bottom: Math.min(...points.map(p => p[1])), top: Math.max(...points.map(p => p[1])) }];
}));
const figureName = look => typeof look === 'string' ? look : look ? 'princess' : 'bandit';
export const figureParts = look => PEEK_FIGURES[figureName(look)];
export const figureBounds = look => bounds[figureName(look)];

export function hitsFigure(decoy, x, y) {
  return figureParts(decoy).some(part => {
    if (!part.points) return (x - part.x) ** 2 + (y - part.y) ** 2 <= part.r ** 2 + 1e-9;
    let inside = false;
    for (let i = 0, j = part.points.length - 1; i < part.points.length; j = i++) {
      const [ax, ay] = part.points[j], [bx, by] = part.points[i];
      if (Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) < 1e-9 && x >= Math.min(ax, bx) && x <= Math.max(ax, bx) && y >= Math.min(ay, by) && y <= Math.max(ay, by)) return true;
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
    }
    return inside;
  });
}
