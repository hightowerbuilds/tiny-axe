import { File } from 'expo-file-system';

export async function consumeRecording(uri: string, discard: boolean) {
  const file = new File(uri);
  try {
    return discard ? '' : await file.base64();
  } finally {
    if (file.exists) file.delete();
  }
}
