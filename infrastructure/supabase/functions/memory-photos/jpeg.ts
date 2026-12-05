import jpeg from 'npm:jpeg-js@0.4.4';

export const maxPhotoBytes = 950_000;

export function privateJpeg(bytes: Uint8Array) {
  if (bytes.length > maxPhotoBytes || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Invalid JPEG');
  const image = jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: 1.5, maxMemoryUsageInMB: 28 });
  // Re-encode only decoded pixels, so private metadata never reaches storage.
  const encoded = jpeg.encode({ width: image.width, height: image.height, data: image.data }, 78).data;
  if (encoded.length > maxPhotoBytes) throw new Error('Photo too large');
  return Uint8Array.from(encoded);
}
