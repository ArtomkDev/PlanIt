// One worker per source photo. Reuse the largest resized frame for smaller encodings.
let image;

self.onmessage = async ({ data: { file, width, height, type, quality, preview } }) => {
  try {
    if (!image) {
      image = await createImageBitmap(file, { resizeWidth: width, resizeHeight: height, resizeQuality: "high" });
    }
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (type === "image/jpeg") {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, width, height);
    }
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type, quality });
    if (preview) {
      const thumbnail = await createImageBitmap(image, {
        resizeWidth: preview.width, resizeHeight: preview.height, resizeQuality: "high",
      });
      self.postMessage({ blob, thumbnail }, [thumbnail]);
    } else {
      self.postMessage({ blob });
    }
  } catch {
    self.postMessage({ error: true });
  }
};
