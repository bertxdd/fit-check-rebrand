export function averageHash(imageData: ImageData, size = 8): string {
  const { data, width, height } = imageData;
  const gray: number[] = [];
  const scaleX = width / size;
  const scaleY = height / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const srcX = Math.floor(x * scaleX);
      const srcY = Math.floor(y * scaleY);
      const idx = (srcY * width + srcX) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      if (a < 128) {
        gray.push(255);
      } else {
        gray.push(Math.round(0.299 * r + 0.587 * g + 0.114 * b));
      }
    }
  }

  const mean = gray.reduce((a, b) => a + b, 0) / gray.length;
  let hash = "";
  for (const v of gray) {
    hash += v >= mean ? "1" : "0";
  }
  return hash;
}

export function differenceHash(imageData: ImageData, size = 8): string {
  const { data, width, height } = imageData;
  const gray: number[] = [];
  const scaleX = width / (size + 1);
  const scaleY = height / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x <= size; x++) {
      const srcX = Math.floor(x * scaleX);
      const srcY = Math.floor(y * scaleY);
      const idx = (srcY * width + srcX) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      if (a < 128) {
        gray.push(255);
      } else {
        gray.push(Math.round(0.299 * r + 0.587 * g + 0.114 * b));
      }
    }
  }

  let hash = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const left = gray[y * (size + 1) + x];
      const right = gray[y * (size + 1) + x + 1];
      hash += left > right ? "1" : "0";
    }
  }
  return hash;
}

export function hammingDistance(hash1: string, hash2: string): number {
  if (hash1.length !== hash2.length) return Infinity;
  let dist = 0;
  for (let i = 0; i < hash1.length; i++) {
    if (hash1[i] !== hash2[i]) dist++;
  }
  return dist;
}

export function hashToHex(hash: string): string {
  let hex = "";
  for (let i = 0; i < hash.length; i += 4) {
    const chunk = hash.slice(i, i + 4);
    hex += parseInt(chunk, 2).toString(16);
  }
  return hex;
}

export function hexToHash(hex: string): string {
  let hash = "";
  for (const char of hex) {
    const bits = parseInt(char, 16).toString(2).padStart(4, "0");
    hash += bits;
  }
  return hash;
}

export const DUPLICATE_THRESHOLD = 10;

export async function computeImageHash(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 32;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0, 32, 32);
      const imageData = ctx.getImageData(0, 0, 32, 32);
      const hash = differenceHash(imageData, 8);
      resolve(hashToHex(hash));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

export async function checkForDuplicates(
  newFile: File,
  existingHashes: Map<string, string>
): Promise<{ isDuplicate: boolean; similarItemId?: string; distance?: number }> {
  const newHash = await computeImageHash(newFile);
  let minDistance = Infinity;
  let similarItemId: string | undefined;

  for (const [itemId, hash] of existingHashes) {
    const distance = hammingDistance(newHash, hash);
    if (distance < minDistance) {
      minDistance = distance;
      similarItemId = itemId;
    }
  }

  return {
    isDuplicate: minDistance <= DUPLICATE_THRESHOLD,
    similarItemId,
    distance: minDistance === Infinity ? undefined : minDistance,
  };
}