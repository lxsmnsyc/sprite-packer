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
  width: number;
  height: number;
}

interface SheetData {
  width: number;
  height: number;
  images: SheetImageData[];
}

function Preview(props: PreviewProps) {
  const [ref, setRef] = createSignal<HTMLCanvasElement>();

  const map = createMemo(() => new Map(props.data));

  const boxes = createMemo(() => [...map().keys()]);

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

    const imageMap = map();
    const rects = boxes();

    for (const rect of rects) {
      const target = imageMap.get(rect);

      if (target) {
        context.drawImage(target, rect.x || 0, rect.y || 0, rect.w, rect.h);
      }
    }
  });

  const width = createMemo(() => packedLayout().w);
  const height = createMemo(() => packedLayout().h);

  const sheetData = createMemo(() => {
    const layout = packedLayout();
    const rects = boxes();

    const result: SheetData = {
      width: layout.w,
      height: layout.h,
      images: [],
    };

    const imageMap = map();

    for (const rect of rects) {
      const target = imageMap.get(rect);

      if (target) {
        result.images.push({
          name: target.alt,
          x: rect.x || 0,
          y: rect.y || 0,
          width: rect.w,
          height: rect.h,
        });
      }
    }

    return result;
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

                    navigator.clipboard.write([item]);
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
        width={width()}
        height={height()}
        ref={setRef}
        style={{
          'aspect-ratio': `${width()} / ${height()}`,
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
