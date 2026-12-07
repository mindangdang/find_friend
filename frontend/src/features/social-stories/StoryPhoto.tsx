import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { ErrorText } from '@/components/ui';
import { useStoryPhoto } from './api';

export async function chooseStoryPhoto() {
  const selection = await launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: false, exif: false });
  if (selection.canceled) return undefined;
  const asset = selection.assets[0];
  const edit = ImageManipulator.manipulate(asset.uri);
  try {
    if (Math.max(asset.width, asset.height) > 800) edit.resize(asset.width >= asset.height ? { width: 800 } : { height: 800 });
    const image = await edit.renderAsync();
    try {
      const { base64 } = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.68, base64: true });
      if (!base64 || base64.length > 349528) throw new Error('다른 사진을 선택해 주세요. 사진 용량은 최대 256KB예요.');
      return base64;
    } finally {
      image.release();
    }
  } finally {
    edit.release();
  }
}

export function StoryPhotoImage({ base64 }: { base64: string }) {
  return <Image source={`data:image/jpeg;base64,${base64}`} cachePolicy="none" contentFit="contain"
    alt="스토리에 공유한 일상 사진" style={{ width: '100%', height: 190 }} />;
}

export function StoryPhoto({ target, storyId, version }: { target: string; storyId: string; version: string }) {
  const photo = useStoryPhoto(target, storyId, version);
  if (photo.error) return <ErrorText error={photo.error} retry={() => void photo.refetch()} />;
  return photo.data ? <StoryPhotoImage base64={photo.data} /> : null;
}
