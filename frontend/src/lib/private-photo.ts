import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { supabase } from './api';
import { apiKey, apiUrl } from './config';

export async function photoRequest(params: Record<string, string>, bytes?: Uint8Array<ArrayBuffer>) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error('다시 로그인해 주세요.');
  const response = await fetch(apiUrl + '/functions/v1/memory-photos?' + new URLSearchParams(params), {
    method: 'POST', body: bytes,
    headers: { apikey: apiKey, Authorization: 'Bearer ' + data.session.access_token, ...(bytes ? { 'Content-Type': 'image/jpeg' } : {}) },
  });
  if (!response.ok) throw new Error('사진 요청을 완료하지 못했어요. 그룹 접근 권한이나 이미지 크기를 확인해 주세요.');
  return response;
}

export async function choosePrivatePhoto() {
  const result = await launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: false, exif: false });
  if (result.canceled) return undefined;
  const asset = result.assets[0];
  const edit = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > 1100) edit.resize(asset.width >= asset.height ? { width: 1100 } : { height: 1100 });
  const image = await edit.renderAsync();
  try {
    const { base64 } = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.76, base64: true });
    if (!base64) throw new Error('선택한 사진을 열 수 없어요.');
    return Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
  } finally {
    image.release();
    edit.release();
  }
}

export async function photoDataUrl(id: string, scope?: 'socialing') {
  const response = await photoRequest({ action: 'read', photo: id, ...(scope ? { scope } : {}) });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return 'data:image/jpeg;base64,' + btoa(chunks.join(''));
}
