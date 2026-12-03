/**
 * Compresses an image dataURL (base64) down to a lightweight 512x512 JPEG (~30KB).
 * In Gemini Vision and OpenRouter, a compressed 512x512 JPEG costs only ~258 fixed vision tokens
 * (less than $0.00003, compared to hundreds of thousands of tokens if sent as raw text in chat).
 */
export async function compressImageForVision(
  dataUrl: string, 
  maxDim: number = 512, 
  quality: number = 0.8
): Promise<string> {
  if (!dataUrl || dataUrl.startsWith('data:image/svg')) {
    return dataUrl;
  }
  const isLoadable = dataUrl.startsWith('data:image/') || dataUrl.startsWith('/api/images/') || dataUrl.startsWith('http://') || dataUrl.startsWith('https://');
  if (!isLoadable) {
    return dataUrl;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function cropFaceAndShouldersForVision(
  dataUrl: string,
  maxDim: number = 768,
  quality: number = 0.9
): Promise<string> {
  if (!dataUrl || dataUrl.startsWith('data:image/svg')) {
    return dataUrl;
  }
  const isLoadable = dataUrl.startsWith('data:image/') || dataUrl.startsWith('/api/images/') || dataUrl.startsWith('http://') || dataUrl.startsWith('https://');
  if (!isLoadable) {
    return dataUrl;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const { width, height } = img;
      // Crop upper center while preserving exact aspect ratio (never squash face proportions)
      const sx = Math.round(width * 0.12);
      const sy = 0;
      const sw = Math.round(width * 0.76);
      const sh = Math.round(height * 0.72);

      let targetW = sw;
      let targetH = sh;
      if (targetW > maxDim || targetH > maxDim) {
        if (targetW >= targetH) {
          targetH = Math.round((targetH * maxDim) / targetW);
          targetW = maxDim;
        } else {
          targetW = Math.round((targetW * maxDim) / targetH);
          targetH = maxDim;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, targetW);
      canvas.height = Math.max(1, targetH);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Prepares the full official portrait (face + body silhouette) at crisp proportional resolution (no cropping, no squashing)
 * so Img2Img / Vision models preserve BOTH exact facial geometry AND body proportions.
 */
export async function preparePortraitReferenceForImg2Img(
  dataUrl: string,
  maxDim: number = 1024,
  quality: number = 0.92
): Promise<string> {
  return compressImageForVision(dataUrl, maxDim, quality);
}
