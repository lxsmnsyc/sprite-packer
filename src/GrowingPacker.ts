export interface Box {
  w: number;
  h: number;
}

export interface Rect extends Box {
  x: number;
  y: number;
}

interface GrowingPackerNode extends Rect {
  used?: {
    down: GrowingPackerNode;
    right: GrowingPackerNode;
  };
}

export interface Block {
  parent: Box;
  fit: GrowingPackerNode | null;
}

export class GrowingPacker {
  root: GrowingPackerNode;

  constructor(public boxes: Box[]) {
    const len = boxes.length;
    const w = len > 0 ? boxes[0].w : 0;
    const h = len > 0 ? boxes[0].h : 0;
    this.root = { x: 0, y: 0, w: w, h: h };
  }

  fit(): Block[] {
    const blocks: Block[] = [];
    for (let n = 0, len = this.boxes.length; n < len; n++) {
      const block = this.boxes[n];
      const node = this.findNode(this.root, block.w, block.h);

      blocks.push({
        parent: block,
        fit: node
          ? this.splitNode(node, block.w, block.h)
          : this.growNode(block.w, block.h),
      });
    }
    return blocks;
  }

  findNode(
    root: GrowingPackerNode,
    w: number,
    h: number,
  ): GrowingPackerNode | null {
    if (root.used) {
      return (
        this.findNode(root.used.right, w, h) ||
        this.findNode(root.used.down, w, h)
      );
    }
    if (w <= root.w && h <= root.h) {
      return root;
    }
    return null;
  }

  splitNode(node: GrowingPackerNode, w: number, h: number): GrowingPackerNode {
    node.used = {
      down: { x: node.x, y: node.y + h, w: node.w, h: node.h - h },
      right: { x: node.x + w, y: node.y, w: node.w - w, h: h },
    };
    return node;
  }

  growNode(w: number, h: number): GrowingPackerNode | null {
    const canGrowDown = w <= this.root.w;
    const canGrowRight = h <= this.root.h;

    // attempt to keep square-ish by growing right when height is much greater than width
    if (canGrowRight && this.root.h >= this.root.w + w) {
      return this.growRight(w, h);
    }
    // attempt to keep square-ish by growing down  when width  is much greater than height
    if (canGrowDown && this.root.w >= this.root.h + h) {
      return this.growDown(w, h);
    }
    if (canGrowRight) {
      return this.growRight(w, h);
    }
    if (canGrowDown) {
      return this.growDown(w, h);
    }
    return null; // need to ensure sensible root starting size to avoid this happening
  }

  growRight(w: number, h: number): GrowingPackerNode | null {
    this.root = {
      used: {
        down: this.root,
        right: { x: this.root.w, y: 0, w: w, h: this.root.h },
      },
      x: 0,
      y: 0,
      w: this.root.w + w,
      h: this.root.h,
    };
    const node = this.findNode(this.root, w, h);
    if (node) {
      return this.splitNode(node, w, h);
    }
    return null;
  }

  growDown(w: number, h: number) {
    this.root = {
      used: {
        down: { x: 0, y: this.root.h, w: this.root.w, h: h },
        right: this.root,
      },
      x: 0,
      y: 0,
      w: this.root.w,
      h: this.root.h + h,
    };
    const node = this.findNode(this.root, w, h);
    if (node) {
      return this.splitNode(node, w, h);
    }
    return null;
  }
}
