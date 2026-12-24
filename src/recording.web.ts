export async function consumeRecording(uri: string, discard: boolean) {
  if (!uri.startsWith('blob:')) throw new Error('Expected a local recording.');
  try {
    if (discard) return '';
    const blob = await (await fetch(uri)).blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } finally {
    URL.revokeObjectURL(uri);
  }
}
