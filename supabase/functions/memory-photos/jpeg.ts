import jpeg from 'npm:jpeg-js@0.4.4';

export const maxPhotoBytes = 950_000;

export function privateJpeg(bytes: Uint8Array) {
  if (bytes.length > maxPhotoBytes || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Invalid JPEG');
  const image = jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: 1.5, maxMemoryUsageInMB: 28 });
  for (let pixel = 0; pixel < image.data.length; pixel += 4) {
    const channel = Math.round(0.299 * image.data[pixel] + 0.587 * image.data[pixel + 1] + 0.114 * image.data[pixel + 2]);
    image.data[pixel] = channel;
    image.data[pixel + 1] = channel;
    image.data[pixel + 2] = channel;
  }
  const encoded = jpeg.encode({ width: image.width, height: image.height, data: image.data }, 78).data;
  if (encoded.length > maxPhotoBytes) throw new Error('Photo too large');
  return Uint8Array.from(encoded);
}
