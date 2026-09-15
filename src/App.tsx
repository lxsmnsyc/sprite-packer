import type { PotpackBox as Box } from 'potpack';
import potpack from 'potpack';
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
import { Button } from './Button';
import { Input } from './Input';
import { computeTrim } from './trim';

function downloadURL(name: string, href: string) {
  const anchor = document.createElement('a');
  anchor.download = name;
  anchor.href = href;
  anchor.click();
}

function getImageBox(image: HTMLImageElement) {
  return new Promise<[Box, HTMLImageElement]>((resolve, reject) => {
    image.addEventListener('load', () => {
      resolve([
        {
          w: image.width,
          h: image.height,
        },
        image,
      ]);
    });
    image.addEventListener('error', event => {
      reject(event.error);
    });
  });
}

interface PreviewProps {
  data: readonly [Box, HTMLImageElement][];
  onRefresh: () => void;
}

interface SheetImageData {
  name: string;
  x: number;
  y: number;
  /** Size in the packed sheet, after trimming. */
  width: number;
  height: number;
  /** Size of the source image, before trimming. */
  sourceWidth: number;
  sourceHeight: number;
  /**
   * Where the trimmed area sits inside the source image, as `[x, y]`. `[0, 0]`
   * with a size equal to the source size means this image was left untrimmed.
   */
  trim: [x: number, y: number];
}

interface SheetData {
  /** Whether images were trimmed to their content before packing. */
  compact: boolean;
  width: number;
  height: number;
  images: SheetImageData[];
}

/** One image, sized for the packer and carrying whatever was cropped off it. */
interface PackEntry {
  image: HTMLImageElement;
  /** Box handed to the packer. `potpack` fills in its `x` and `y`. */
  box: Box;
  trim: [x: number, y: number];
  sourceWidth: number;
  sourceHeight: number;
}

/**
 * Sizes every image for packing, optionally shrinking it to the tightest
 * rectangle that holds all of its visible pixels.
 */
function createPackEntries(
  data: readonly [Box, HTMLImageElement][],
  compact: boolean,
): PackEntry[] {
  return data.map(([box, image]) => {
    // A loose image is a single frame, so its trim is its content bounding box.
    const trim = compact
      ? computeTrim(image, box.w, box.h, 1, 1)
      : { x: 0, y: 0, width: box.w, height: box.h };

    return {
      image,
      box: { w: trim.width, h: trim.height },
      trim: [trim.x, trim.y],
      sourceWidth: box.w,
      sourceHeight: box.h,
    };
  });
}

function Preview(props: PreviewProps) {
  const [ref, setRef] = createSignal<HTMLCanvasElement>();

  const [compact, setCompact] = createSignal(false);

  const entries = createMemo(() => createPackEntries(props.data, compact()));

  const boxes = createMemo(() => entries().map(entry => entry.box));

  const packedLayout = createMemo(() => {
    return potpack(boxes());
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

    const layout = packedLayout();

    // Resizing also clears the canvas, and keeps the size in step with the draw
    // so a relayout can never leave stale pixels behind.
    current.width = layout.w;
    current.height = layout.h;

    for (const entry of entries()) {
      context.drawImage(
        entry.image,
        entry.trim[0],
        entry.trim[1],
        entry.box.w,
        entry.box.h,
        entry.box.x || 0,
        entry.box.y || 0,
        entry.box.w,
        entry.box.h,
      );
    }
  });

  const width = createMemo(() => packedLayout().w);
  const height = createMemo(() => packedLayout().h);

  const sheetData = createMemo(() => {
    const layout = packedLayout();

    return {
      compact: compact(),
      width: layout.w,
      height: layout.h,
      // Sorted by name so the output is stable, regardless of the order the
      // files were picked in or the order the packer happened to place them.
      images: entries()
        .map(entry => ({
          name: entry.image.alt,
          x: entry.box.x || 0,
          y: entry.box.y || 0,
          width: entry.box.w,
          height: entry.box.h,
          sourceWidth: entry.sourceWidth,
          sourceHeight: entry.sourceHeight,
          trim: entry.trim,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    } satisfies SheetData;
  });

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
          {compact() ? 'Compact sprites: on' : 'Compact sprites: off'}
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
            const blob = new Blob([JSON.stringify(sheetData())], {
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
            navigator.clipboard.writeText(JSON.stringify(sheetData()));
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

function App(): JSX.Element {
  const [files, setFiles] = createSignal<FileList>();

  const [refreshSignal, refreshSet] = createSignal(
    {},
    {
      equals: false,
    },
  );

  function refresh() {
    refreshSet({});
  }

  const images = createMemo(() => {
    refreshSignal();

    const current = files();

    if (current) {
      const result: HTMLImageElement[] = [];

      for (const file of current) {
        const image = new Image();

        image.src = URL.createObjectURL(file);
        image.alt = file.name;

        result.push(image);
      }

      onCleanup(() => {
        for (const image of result) {
          URL.revokeObjectURL(image.src);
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
    <div class="flex flex-col w-full h-full gap-1">
      <div class="flex m-1">
        <Input
          type="file"
          multiple={true}
          onInput={event => {
            if (event.target.files) {
              setFiles(event.target.files);
            }
          }}
          accept="image/png,image/jpeg,image/webp"
        />
      </div>
      <Suspense>
        <Show when={data()}>
          {current => <Preview onRefresh={refresh} data={current()} />}
        </Show>
      </Suspense>
    </div>
  );
}

export default App;
