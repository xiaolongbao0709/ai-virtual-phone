// 「黑白」只是显示滤镜，保存或发给角色前要真正转成黑白图。
// 逐像素处理：iOS Safari 不支持 canvas 的 ctx.filter。
export async function toGrayscale(blob: Blob): Promise<Blob> {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const g = canvas.getContext("2d")!;
    g.drawImage(bitmap, 0, 0);
    bitmap.close();
    const image = g.getImageData(0, 0, canvas.width, canvas.height);
    const d = image.data;
    for (let i = 0; i < d.length; i += 4) {
        d[i] = d[i + 1] = d[i + 2] = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    }
    g.putImageData(image, 0, 0);
    // PNG 保留透明度，其余存 JPEG
    const type = blob.type === "image/png" ? "image/png" : "image/jpeg";
    return new Promise((ok, fail) => canvas.toBlob(b => b ? ok(b) : fail(new Error("导出图片失败")), type, 0.92));
}
