import { removeBackground } from "@imgly/background-removal";

export async function removeBg(
  blob: Blob,
  onProgress?: (percent: number) => void
): Promise<{ blob: Blob; removed: boolean }> {
  for (const device of ["gpu", "cpu"] as const) {
    try {
      const out = await removeBackground(blob, {
        device,
        model: "isnet_fp16",
        progress: (_key, current, total) =>
          onProgress?.(Math.round((current / total) * 100)),
      });
      return { blob: out, removed: true };
    } catch (err) {
      console.warn(`Background removal failed on ${device}`, err);
    }
  }
  return { blob, removed: false };
}
