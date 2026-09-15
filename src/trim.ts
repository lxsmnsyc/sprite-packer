export interface TrimRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const imageDataCache = new WeakMap<HTMLImageElement, ImageData | null>();

/**
 * Reads an image's pixels through an offscreen canvas. Results are cached per
 * image, since a sheet is scanned once per marker kind and once per trim pass.
 */
export function getImageData(image: HTMLImageElement): ImageData | null {
  const cached = imageDataCache.get(image);

  if (cached !== undefined) {
    return cached;
  }

  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;

  let result: ImageData | null = null;

  if (width && height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d', { willReadFrequently: true });

    if (context) {
      context.drawImage(image, 0, 0);
      result = context.getImageData(0, 0, width, height);
    }
  }

  imageDataCache.set(image, result);

  return result;
}

/**
 * Finds the smallest cell rectangle that still holds every visible pixel of
 * every frame of an image. Cropping all frames to that rectangle removes the
 * padding the frame size wastes, while keeping the frames on a uniform grid so
 * they stay addressable by row and column.
 *
 * An image that is a single frame is just the `columns` and `rows` of `1` case,
 * where the result is the image's own content bounding box.
 */
export function computeTrim(
  image: HTMLImageElement,
  frameWidth: number,
  frameHeight: number,
  columns: number,
  rows: number,
): TrimRect {
  const data = getImageData(image);
  const untrimmed: TrimRect = {
    x: 0,
    y: 0,
    width: frameWidth,
    height: frameHeight,
  };

  if (!data) {
    return untrimmed;
  }

  let minX = frameWidth;
  let minY = frameHeight;
  let maxX = -1;
  let maxY = -1;

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const cellX = column * frameWidth;
      const cellY = row * frameHeight;

      for (let y = 0; y < frameHeight; y += 1) {
        for (let x = 0; x < frameWidth; x += 1) {
          const index = ((cellY + y) * data.width + cellX + x) * 4;

          if (data.data[index + 3] === 0) {
            continue;
          }

          if (x < minX) {
            minX = x;
          }
          if (x > maxX) {
            maxX = x;
          }
          if (y < minY) {
            minY = y;
          }
          if (y > maxY) {
            maxY = y;
          }
        }
      }
    }
  }

  // Fully transparent image, nothing to trim against.
  if (maxX < 0) {
    return untrimmed;
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}
