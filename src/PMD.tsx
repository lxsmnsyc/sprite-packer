import * as zip from '@zip.js/zip.js';
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  type JSX,
  onCleanup,
  Show,
  Suspense,
} from 'solid-js';
import { xml2json } from 'xml-js';
import { Button } from './Button';
import { type Box, GrowingPacker } from './GrowingPacker';
import { Input } from './Input';
import { computeTrim, getImageData } from './trim';

function downloadURL(name: string, href: string) {
  const anchor = document.createElement('a');
  anchor.download = name;
  anchor.href = href;
  anchor.click();
}

function getImageBox(image: SpriteImage) {
  return new Promise<[Box, SpriteImage]>((resolve, reject) => {
    const base = image.animation || image.shadow || image.offsets;

    if (base) {
      base.addEventListener('load', () => {
        resolve([
          {
            w: base.width,
            h: base.height,
          },
          image,
        ]);
      });
      base.addEventListener('error', event => {
        reject(event.error);
      });
    } else {
      reject(new Error('Missing sprite'));
    }
  });
}

type JSON = string | number | null | boolean | JSON[] | { [key: string]: JSON };

const VALID_NUMBER = /[0-9]+/;

function flattenObject(source: JSON): JSON {
  switch (typeof source) {
    case 'string':
      if (VALID_NUMBER.test(source)) {
        return Number.parseInt(source, 10);
      }
      return source;
    case 'boolean':
    case 'number':
      return source;
    case 'object':
      if (source) {
        if (Array.isArray(source)) {
          return source.map(value => flattenObject(value));
        }
        if ('_text' in source) {
          return flattenObject(source._text);
        }
        return Object.fromEntries(
          Object.entries(source).map(([key, value]) => [
            key,
            flattenObject(value),
          ]),
        );
      }
      return null;
    default:
      return null;
  }
}

interface AnimBasicData {
  Name: string;
  Index: number;
  FrameWidth: number;
  FrameHeight: number;
  Durations: {
    Duration: number[];
  };
  target: string;
}

interface AnimData {
  AnimData: {
    ShadowSize: number;
    Anims: {
      Anim: (
        | Omit<AnimBasicData, 'target'>
        | {
            Name: string;
            CopyOf: string;
            Index: number;
          }
      )[];
    };
  };
}

interface SanitizedAnimData {
  shadowSize: number;
  anims: {
    name: string;
    index: number;
    frameWidth: number;
    frameHeight: number;
    durations: number[];
    target: string;
  }[];
}

function transformAnimData(source: string, filter: RegExp) {
  // Create a compact xml data
  const data = xml2json(source, {
    compact: true,
  });

  // Parse the data
  const parsed = JSON.parse(data);

  // Flatten
  const flattened = flattenObject(parsed) as unknown as AnimData;

  // Sanitize
  const anims = new Map<string, AnimBasicData>();

  const sorted = [...flattened.AnimData.Anims.Anim];

  sorted.sort((a, b) => {
    if ('CopyOf' in a) {
      if ('CopyOf' in b) {
        return 0;
      }
      return 1;
    }
    return -1;
  });

  for (const item of sorted) {
    if ('CopyOf' in item) {
      const target = anims.get(item.CopyOf);

      if (target) {
        anims.set(item.Name, {
          ...target,
          Name: item.Name,
          Index: item.Index || target.Index,
          target: item.CopyOf,
        });
      } else {
        throw new Error('missing anim');
      }
    } else {
      anims.set(item.Name, {
        ...item,
        target: item.Name,
      });
    }
  }

  const sanitized: SanitizedAnimData = {
    shadowSize: flattened.AnimData.ShadowSize,
    anims: [...anims.values()]
      .map(value => ({
        name: value.Name,
        frameHeight: value.FrameHeight,
        frameWidth: value.FrameWidth,
        index: value.Index,
        durations: value.Durations.Duration,
        target: value.target,
      }))
      .filter(item => filter.test(item.target)),
  };

  return sanitized;
}

/**
 * Row order used by PMD sprite sheets. Each row of an animation image is one
 * orientation, starting at `Down` and rotating counter-clockwise.
 */
const SPRITE_DIRECTIONS = [
  'Down',
  'DownRight',
  'Right',
  'UpRight',
  'Up',
  'UpLeft',
  'Left',
  'DownLeft',
] as const;

type SpriteDirection = (typeof SPRITE_DIRECTIONS)[number];

/** A position, as `[x, y]`. */
type Point = [x: number, y: number];

type PixelMatch = (r: number, g: number, b: number, a: number) => boolean;

const CHANNEL_THRESHOLD = 128;

// Shadow images only mark a blob of pixels, the color is irrelevant.
const MATCH_SHADOW: PixelMatch = (_r, _g, _b, a) => a > 0;

// Offset images encode each anchor with a pure channel color.
const MATCH_CENTER: PixelMatch = (r, g, b, a) =>
  a > 0 &&
  r > CHANNEL_THRESHOLD &&
  g > CHANNEL_THRESHOLD &&
  b > CHANNEL_THRESHOLD;
const MATCH_HEAD: PixelMatch = (r, g, b, a) =>
  a > 0 &&
  r > CHANNEL_THRESHOLD &&
  g <= CHANNEL_THRESHOLD &&
  b <= CHANNEL_THRESHOLD;
const MATCH_LEFT: PixelMatch = (r, g, b, a) =>
  a > 0 &&
  g > CHANNEL_THRESHOLD &&
  r <= CHANNEL_THRESHOLD &&
  b <= CHANNEL_THRESHOLD;
const MATCH_RIGHT: PixelMatch = (r, g, b, a) =>
  a > 0 &&
  b > CHANNEL_THRESHOLD &&
  r <= CHANNEL_THRESHOLD &&
  g <= CHANNEL_THRESHOLD;

/**
 * Averages the position of every matching pixel inside a single frame cell.
 * Returns the position relative to the top-left corner of the cell, or `null`
 * when the frame carries no marker.
 */
function findMarker(
  data: ImageData | null,
  cellX: number,
  cellY: number,
  cellWidth: number,
  cellHeight: number,
  match: PixelMatch,
): Point | null {
  if (!data) {
    return null;
  }

  let totalX = 0;
  let totalY = 0;
  let count = 0;

  const maxY = Math.min(cellY + cellHeight, data.height);
  const maxX = Math.min(cellX + cellWidth, data.width);

  for (let y = cellY; y < maxY; y += 1) {
    for (let x = cellX; x < maxX; x += 1) {
      const index = (y * data.width + x) * 4;

      if (
        match(
          data.data[index],
          data.data[index + 1],
          data.data[index + 2],
          data.data[index + 3],
        )
      ) {
        totalX += x - cellX;
        totalY += y - cellY;
        count += 1;
      }
    }
  }

  if (!count) {
    return null;
  }

  return [Math.round(totalX / count), Math.round(totalY / count)];
}

interface SpriteFrameData {
  /** Shadow center, relative to the frame's top-left corner. */
  shadow: Point | null;
  /** Body center, relative to the frame's top-left corner. */
  center: Point | null;
  head: Point | null;
  left: Point | null;
  right: Point | null;
}

interface SpriteTargetData {
  /** Frame size in the packed sheet, after trimming. */
  frameWidth: number;
  frameHeight: number;
  /** Frame size before trimming, as authored in `AnimData.xml`. */
  sourceFrameWidth: number;
  sourceFrameHeight: number;
  /**
   * Where the trimmed frame sits inside the source cell. `[0, 0]` with a frame
   * size equal to the source size means this image was left untrimmed.
   */
  trim: Point;
  /** Frames per orientation. */
  columns: number;
  /** Orientations, in `directions` order. */
  rows: number;
  directions: SpriteDirection[];
  /**
   * Row-major, `rows * columns` entries. The frame for a given orientation and
   * frame index sits at `direction * columns + frame`.
   */
  frames: SpriteFrameData[];
}

/**
 * Builds the per-frame sprite metadata, keyed by animation image name:
 * - the orientation/frame grid of every animation image,
 * - the shadow center of each frame, read from the `-Shadow.png` images,
 * - the body/head/hand anchors of each frame, read from `-Offsets.png`.
 *
 * Marker positions are relative to the top-left corner of their frame as it
 * sits in the packed sheet, so they already account for any trimming and stay
 * valid regardless of where the packer placed the image. Everything else is
 * derivable: an entry is reached through `anims[].target`, and the frame's
 * position in the packed sheet is `sheet.images[target]` offset by the frame's
 * column and row, scaled by the entry's own frame size.
 */
function generateSpriteData(
  entries: readonly PackEntry[],
): Record<string, SpriteTargetData> {
  const result: Record<string, SpriteTargetData> = {};

  for (const entry of entries) {
    const shadowData = entry.image.shadow
      ? getImageData(entry.image.shadow)
      : null;
    const offsetData = entry.image.offsets
      ? getImageData(entry.image.offsets)
      : null;

    const frames: SpriteFrameData[] = [];

    for (let row = 0; row < entry.rows; row += 1) {
      for (let column = 0; column < entry.columns; column += 1) {
        // Markers are read from the untrimmed cell, then rebased onto the
        // trimmed frame. A marker outside the trimmed area, such as a shadow
        // dropped below the feet, simply lands on a negative coordinate.
        const cellX = column * entry.sourceFrameWidth;
        const cellY = row * entry.sourceFrameHeight;

        const find = (
          match: PixelMatch,
          data: ImageData | null,
        ): Point | null => {
          const point = findMarker(
            data,
            cellX,
            cellY,
            entry.sourceFrameWidth,
            entry.sourceFrameHeight,
            match,
          );

          return point && [point[0] - entry.trim[0], point[1] - entry.trim[1]];
        };

        frames.push({
          shadow: find(MATCH_SHADOW, shadowData),
          center: find(MATCH_CENTER, offsetData),
          head: find(MATCH_HEAD, offsetData),
          left: find(MATCH_LEFT, offsetData),
          right: find(MATCH_RIGHT, offsetData),
        });
      }
    }

    result[entry.image.name] = {
      frameWidth: entry.frameWidth,
      frameHeight: entry.frameHeight,
      sourceFrameWidth: entry.sourceFrameWidth,
      sourceFrameHeight: entry.sourceFrameHeight,
      trim: entry.trim,
      columns: entry.columns,
      rows: entry.rows,
      directions: SPRITE_DIRECTIONS.slice(0, entry.rows),
      frames,
    };
  }

  return result;
}

interface PreviewProps {
  info: SpriteInfo;
  onRefresh: () => void;
  filter: RegExp;
  data: readonly [Box, SpriteImage][];
}

interface SheetImageData {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface SheetData {
  width: number;
  height: number;
  images: SheetImageData[];
}

/** One animation image, resolved against its animation data and ready to pack. */
interface PackEntry {
  image: SpriteImage;
  /** Box handed to the packer. Identifies the entry in the packed layout. */
  box: Box;
  /** Frame size of the source image, straight from `AnimData.xml`. */
  sourceFrameWidth: number;
  sourceFrameHeight: number;
  /** Frame size once trimmed. Equal to the source size when not compacting. */
  frameWidth: number;
  frameHeight: number;
  /** Top-left of the trimmed frame inside the source cell. */
  trim: Point;
  columns: number;
  rows: number;
}

/**
 * Pairs every loaded image with its animation's frame grid, and optionally
 * shrinks each frame to the tightest rectangle that fits all of its content.
 */
function createPackEntries(
  data: readonly [Box, SpriteImage][],
  anims: SanitizedAnimData,
  compact: boolean,
): PackEntry[] {
  const frameSizes = new Map<string, { width: number; height: number }>();

  for (const anim of anims.anims) {
    if (!frameSizes.has(anim.target)) {
      frameSizes.set(anim.target, {
        width: anim.frameWidth,
        height: anim.frameHeight,
      });
    }
  }

  const entries: PackEntry[] = [];

  for (const [box, image] of data) {
    // Without animation data the image can only be treated as a single frame.
    const size = frameSizes.get(image.name) || { width: box.w, height: box.h };

    const columns = Math.max(Math.floor(box.w / size.width), 1);
    const rows = Math.max(Math.floor(box.h / size.height), 1);

    const trim =
      compact && image.animation
        ? computeTrim(image.animation, size.width, size.height, columns, rows)
        : { x: 0, y: 0, width: size.width, height: size.height };

    const trimmed = trim.width !== size.width || trim.height !== size.height;

    entries.push({
      image,
      // Only the trimmed grid may resize the box. Left alone, the image keeps
      // its own dimensions, so a frame size that does not tile it exactly can
      // never crop it.
      box: trimmed
        ? { w: columns * trim.width, h: rows * trim.height }
        : { w: box.w, h: box.h },
      sourceFrameWidth: size.width,
      sourceFrameHeight: size.height,
      frameWidth: trim.width,
      frameHeight: trim.height,
      trim: [trim.x, trim.y],
      columns,
      rows,
    });
  }

  return entries;
}

function Preview(props: PreviewProps) {
  const [ref, setRef] = createSignal<HTMLCanvasElement>();

  const [compact, setCompact] = createSignal(false);

  const anims = createMemo(() =>
    transformAnimData(props.info.animData, props.filter),
  );

  const entries = createMemo(() =>
    createPackEntries(props.data, anims(), compact()),
  );

  const map = createMemo(
    () => new Map(entries().map(entry => [entry.box, entry])),
  );

  const boxes = createMemo(() => {
    const result = entries().map(entry => entry.box);
    result.sort((a, b) => b.h - a.h);
    return result;
  });

  const packedLayout = createMemo(() => {
    const result = new GrowingPacker(boxes());
    const blocks = result.fit();
    return {
      blocks,
      w: result.root.w,
      h: result.root.h,
    };
  });

  createEffect(() => {
    const current = ref();

    if (!current) {
      return;
    }
    const context = current.getContext('2d');

    if (!context) {
      return;
    }

    const imageMap = map();
    const layout = packedLayout();

    // Resizing also clears the canvas, and keeps the size in step with the
    // draw so a relayout can never leave stale pixels behind.
    current.width = layout.w;
    current.height = layout.h;

    for (const rect of layout.blocks) {
      const target = imageMap.get(rect.parent);
      const animation = target?.image.animation;

      if (!(target && animation)) {
        continue;
      }

      const x = rect.fit?.x || 0;
      const y = rect.fit?.y || 0;

      if (target.trim[0] === 0 && target.trim[1] === 0) {
        context.drawImage(animation, x, y, rect.parent.w, rect.parent.h);
        continue;
      }

      // Compacted: copy every frame out of its source cell one by one.
      for (let row = 0; row < target.rows; row += 1) {
        for (let column = 0; column < target.columns; column += 1) {
          context.drawImage(
            animation,
            column * target.sourceFrameWidth + target.trim[0],
            row * target.sourceFrameHeight + target.trim[1],
            target.frameWidth,
            target.frameHeight,
            x + column * target.frameWidth,
            y + row * target.frameHeight,
            target.frameWidth,
            target.frameHeight,
          );
        }
      }
    }
  });

  const width = createMemo(() => packedLayout().w);
  const height = createMemo(() => packedLayout().h);

  const sheetData = createMemo(() => {
    const layout = packedLayout();

    const result: SheetData = {
      width: layout.w,
      height: layout.h,
      images: [],
    };

    const imageMap = map();

    for (const rect of layout.blocks) {
      const target = imageMap.get(rect.parent);

      if (target) {
        result.images.push({
          name: target.image.name,
          x: rect.fit?.x || 0,
          y: rect.fit?.y || 0,
          width: rect.parent.w,
          height: rect.parent.h,
        });
      }
    }

    return result;
  });

  function getJSON() {
    return JSON.stringify(
      {
        // `anims` mirrors AnimData.xml, so its frame sizes stay untrimmed. Read
        // sheet geometry from `sprites` instead, which follows compaction.
        compact: compact(),
        sheet: sheetData(),
        anims: anims(),
        sprites: generateSpriteData(entries()),
      },
      undefined,
      2,
    );
  }

  return (
    <div class="w-full m-1 flex flex-col gap-1">
      <div class="w-full m-1 flex gap-1">
        <Button
          type="button"
          onClick={() => {
            props.onRefresh();
          }}
        >
          Recalculate image
        </Button>
        <Button
          type="button"
          onClick={() => {
            setCompact(value => !value);
          }}
        >
          {compact() ? 'Compact frames: on' : 'Compact frames: off'}
        </Button>
        <Button
          type="button"
          onClick={() => {
            const current = ref();

            if (current) {
              downloadURL('sprite-sheet.png', current.toDataURL('image/png'));
            }
          }}
        >
          Download image
        </Button>
        <Button
          type="button"
          onClick={() => {
            const blob = new Blob([getJSON()], {
              type: 'application/json',
            });
            const url = URL.createObjectURL(blob);
            downloadURL('sprite-sheet.json', url);
            URL.revokeObjectURL(url);
          }}
        >
          Download JSON
        </Button>
        <Button
          type="button"
          onClick={() => {
            const current = ref();

            if (current) {
              current.toBlob(
                blob => {
                  if (blob) {
                    const item = new ClipboardItem({
                      'image/png': blob,
                    });

                    navigator.clipboard.write([item]).then(
                      () => alert('Clipboard successful'),
                      reason => {
                        alert(reason);
                      },
                    );
                  }
                },
                'image/png',
                1,
              );
            }
          }}
        >
          Copy image to clipboard
        </Button>
        <Button
          type="button"
          onClick={() => {
            const blob = new Blob([getJSON()], {
              type: 'text/plain',
            });

            const item = new ClipboardItem({
              'text/plain': blob,
            });

            navigator.clipboard.write([item]);
          }}
        >
          Copy JSON to clipboard
        </Button>
      </div>
      <canvas
        class="m-1 w-full h-full"
        ref={setRef}
        style={{
          'aspect-ratio': `${width()} / ${height()}`,
          'image-rendering': 'pixelated',
        }}
      />
    </div>
  );
}

interface SpriteImageData {
  animation: Blob | undefined;
  shadow: Blob | undefined;
  offsets: Blob | undefined;
}

interface SpriteImage {
  name: string;
  animation: HTMLImageElement | undefined;
  shadow: HTMLImageElement | undefined;
  offsets: HTMLImageElement | undefined;
}

interface SpriteInfo {
  animData: string;
  images: Record<string, SpriteImageData>;
}

function createImageFromBlob(name: string, blob: Blob): HTMLImageElement {
  const image = new Image();

  image.src = URL.createObjectURL(blob);
  image.alt = name;

  return image;
}

interface ImageProcessProps {
  info: SpriteInfo;
  filter: RegExp;
  onRefresh: () => void;
}

function ImageProcess(props: ImageProcessProps) {
  const images = createMemo(() => {
    const current = props.info;

    if (current) {
      const result: SpriteImage[] = [];

      for (const file in current.images) {
        const target = current.images[file];

        const image: SpriteImage = {
          name: file,
          animation: target.animation
            ? createImageFromBlob(file, target.animation)
            : undefined,
          shadow: target.shadow
            ? createImageFromBlob(file, target.shadow)
            : undefined,
          offsets: target.offsets
            ? createImageFromBlob(file, target.offsets)
            : undefined,
        };

        result.push(image);
      }

      onCleanup(() => {
        for (const image of result) {
          if (image.animation) {
            URL.revokeObjectURL(image.animation.src);
          }
          if (image.shadow) {
            URL.revokeObjectURL(image.shadow.src);
          }
          if (image.offsets) {
            URL.revokeObjectURL(image.offsets.src);
          }
        }
      });

      return result;
    }

    return [];
  });

  const [data] = createResource(images, async current => {
    return await Promise.all(current.map(image => getImageBox(image)));
  });

  return (
    <Suspense>
      <Show when={data()}>
        {current => <Preview {...props} data={current()} />}
      </Show>
    </Suspense>
  );
}

const DEFAULT_FILTER = [
  'Idle',
  'Sleep',
  'Hurt',
  'Attack',
  'Charge',
  'Shoot',
  'Double',
  'Hop',
  'Rotate',
  'Walk',
  'Swing',
  'SpAttack',
  'Shock',
  'QuickStrike',
  'Strike',
  'Jab',
  'Punch',
  'Kick',
  'MultiStrike',
  'Slam',
  'Withdraw',
  'Twirl',
  'RearUp',
  'Shake',
  'Lick',
  'Dance',
  'Uppercut',
  'Gas',
  'Stomp',
  'Emit',
  'Swell',
  'Ricochet',
  'MultiScratch',
  'Bite',
  'Slice',
].join(' ');

function PMDApp(): JSX.Element {
  const [file, setFile] = createSignal<File>();

  const [filter, setFilter] = createSignal(DEFAULT_FILTER);

  const [refreshSignal, refreshSet] = createSignal(
    {},
    {
      equals: false,
    },
  );

  function refresh() {
    refreshSet({});
  }

  const filterPattern = createMemo(() => {
    const value = filter();
    const words = value.split(' ');
    return new RegExp(`^(${words.join('|')})`, 'i');
  });

  const [info] = createResource(
    () => {
      refreshSignal();
      const current = file();
      if (!current) {
        return undefined;
      }
      return [current, filterPattern()] as const;
    },
    async ([current, pattern]) => {
      const blobReader = new zip.BlobReader(current);
      const zipReader = new zip.ZipReader(blobReader);

      const entries = await zipReader.getEntries();

      let animData: string | undefined;

      const images: Record<string, SpriteImageData> = {};

      // First, filter entries
      for (const entry of entries) {
        if (!entry.directory) {
          if (entry.filename === 'AnimData.xml') {
            animData = await entry.getData(new zip.TextWriter());
          } else if (pattern.test(entry.filename)) {
            const [prefix, suffix] = entry.filename.split('-');

            const current = images[prefix] || {
              animation: undefined,
              offsets: undefined,
              shadow: undefined,
            };

            let key: keyof SpriteImageData | undefined;
            if (suffix.startsWith('Anim')) {
              key = 'animation';
            } else if (suffix.startsWith('Offsets')) {
              key = 'offsets';
            } else if (suffix.startsWith('Shadow')) {
              key = 'shadow';
            }

            if (key) {
              current[key] = await entry.getData(
                new zip.BlobWriter('image/png'),
              );

              images[prefix] = current;
            }
          }
        }
      }

      await zipReader.close();

      console.log(animData, images);
      if (animData) {
        return {
          animData,
          images,
        } satisfies SpriteInfo;
      }
      throw new Error('Missing animation data');
    },
  );

  return (
    <div class="flex flex-col w-full h-full gap-1">
      <div class="flex m-1">
        <Input
          type="file"
          onInput={event => {
            if (event.target.files) {
              setFile(event.target.files[0]);
            }
          }}
          accept=".zip"
        />
      </div>
      <div class="flex m-1">
        <Input
          type="text"
          value={filter()}
          onInput={ev => setFilter(ev.target.value)}
        />
      </div>
      <Suspense>
        <Show when={info()}>
          {current => (
            <ImageProcess
              filter={filterPattern()}
              info={current()}
              onRefresh={refresh}
            />
          )}
        </Show>
      </Suspense>
    </div>
  );
}

export default PMDApp;
