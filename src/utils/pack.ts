// Based on: https://github.com/semibran/pack/blob/master/lib/pack.js

export interface Box {
  width: number;
  height: number;
}

export interface Rect extends Box {
  parent: Box;
  x: number;
  y: number;
}

export interface PackedLayout extends Box {
  rects: Rect[];
}

// weights: greater side length produces more square-like output
const WHITESPACE_WEIGHT = 1;
const SIDE_LENGTH_WEIGHT = 20;

// determines if rect `a` and rect `b` intersect
function intersects(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

// determines if the region specified by `rect` is clear of all other `rects`
function validate(rects: Rect[], rect: Rect) {
  const a = rect;
  for (let i = 0, len = rects.length; i < len; i += 1) {
    const b = rects[i];
    if (intersects(a, b)) {
      return false;
    }
  }
  return true;
}

// determines the amount of whitespace area remaining in `layout`
function whitespace(layout: PackedLayout) {
  let whitespace = layout.width * layout.height;
  for (let i = 0, len = layout.rects.length; i < len; i += 1) {
    const rect = layout.rects[i];
    whitespace -= rect.width * rect.height;
  }
  return whitespace;
}

// determine the desirability of a given layout
function rate(layout: PackedLayout) {
  return (
    whitespace(layout) * WHITESPACE_WEIGHT +
    Math.max(layout.width, layout.height) * SIDE_LENGTH_WEIGHT
  );
}

// finds the smallest `[ width, height ]` tuple that contains all `rects`
function findBounds(rects: Rect[]): Box {
  let width = 0;
  let height = 0;
  for (let i = 0, len = rects.length; i < len; i += 1) {
    const rect = rects[i];
    const right = rect.x + rect.width;
    const bottom = rect.y + rect.height;
    if (right > width) {
      width = right;
    }
    if (bottom > height) {
      height = bottom;
    }
  }
  return { width: width, height: height };
}

// find all rect positions given a rect list
function findPositions(rects: Rect[]) {
  const positions = [];
  for (let i = 0, len = rects.length; i < len; i += 1) {
    const rect = rects[i];
    for (let x = 0; x < rect.width; x += 1) {
      positions.push({
        x: rect.x + x,
        y: rect.y + rect.height,
      });
    }
    for (let y = 0; y < rect.height; y += 1) {
      positions.push({
        x: rect.x + rect.width,
        y: rect.y + y,
      });
    }
  }
  return positions;
}

// finds the best location for a { width, height } tuple within the given layout
function findBestRect(layout: PackedLayout, size: Box) {
  const bestRect = {
    parent: size,
    x: 0,
    y: 0,
    width: size.width,
    height: size.height,
  };

  if (!layout.rects.length) {
    return bestRect;
  }

  const rect = {
    parent: size,
    x: 0,
    y: 0,
    width: size.width,
    height: size.height,
  };

  const sandbox = {
    width: 0,
    height: 0,
    rects: layout.rects.slice(),
  };

  let bestScore = Number.POSITIVE_INFINITY;
  const positions = findPositions(layout.rects);
  for (let i = 0, len = positions.length; i < len; i += 1) {
    const pos = positions[i];
    rect.x = pos.x;
    rect.y = pos.y;
    if (validate(layout.rects, rect)) {
      sandbox.rects[layout.rects.length] = rect;

      const size = findBounds(sandbox.rects);
      sandbox.width = size.width;
      sandbox.height = size.height;

      const score = rate(sandbox);
      if (score < bestScore) {
        bestScore = score;
        bestRect.x = rect.x;
        bestRect.y = rect.y;
      }
    }
  }

  return bestRect;
}

// determine order of iteration (FFD)
function preorder(sizes: Box[]) {
  const order = new Array(sizes.length);
  for (let i = 0, len = sizes.length; i < len; i += 1) {
    order[i] = i;
  }

  // sort rects by area descending
  order.sort(
    (a, b) =>
      sizes[b].width * sizes[b].height - sizes[a].width * sizes[a].height,
  );

  return order;
}

// rearrange rects to reflect the given iteration order
function reorder<T extends unknown[]>(items: T, order: number[]) {
  for (let i = 0, len = items.length; i < len; i += 1) {
    const tmp = items[order[i]];
    items[order[i]] = items[i];
    items[i] = tmp;
  }
}

// packs { width, height } tuples into a layout { width, height, rects }
export function pack(sizes: Box[]) {
  const layout: PackedLayout = {
    width: 0,
    height: 0,
    rects: [],
  };

  if (!sizes.length) {
    return layout;
  }

  const order = preorder(sizes);
  for (let i = 0; i < sizes.length; i += 1) {
    const size = sizes[order[i]];

    const rect = findBestRect(layout, size);
    layout.rects.push(rect);

    const bounds = findBounds(layout.rects);
    layout.width = bounds.width;
    layout.height = bounds.height;
  }

  reorder(layout.rects, order);
  return layout;
}
