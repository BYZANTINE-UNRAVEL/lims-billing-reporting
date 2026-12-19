/** Helpers for loading, cleaning and checking saved narrative HTML. */

const PX_SIZE = /(font-size\s*:\s*)([0-9.]+)px/gi;

/** The old Masters editor saved print points as px (12px printed at 12pt). Keep the number, fix the unit. */
export function legacyFontPxToPt(html: string): string {
  return String(html || '').replace(/<[^>]+>/g, (tag) => tag.replace(PX_SIZE, '$1$2pt'));
}

/** Browser-made px sizes (web paste, Chrome joining lines) are real pixels. Saved narratives always use pt. */
export function screenFontPxToPt(html: string): string {
  return String(html || '').replace(/<[^>]+>/g, (tag) => tag.replace(PX_SIZE,
    (_all, prefix, n) => `${prefix}${Math.round(Number(n) * 7.5) / 10}pt`));
}

/** Remove anything active from pasted or stored HTML. Works on an inert template, so nothing runs or loads. */
export function cleanNarrativeFragment(root: DocumentFragment): { removedImages: number } {
  let removedImages = 0;
  root.querySelectorAll('script,style,iframe,object,embed,link,meta,base,form,input,button,textarea,select,svg,video,audio').forEach((el) => el.remove());
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
      else if (/^(href|xlink:href)$/i.test(attr.name) && !/^\s*(https?:|mailto:|tel:|#)/i.test(attr.value)) el.removeAttribute(attr.name);
    }
    // Word and web pages point at temp files or websites, which a saved report cannot print.
    if (el.tagName === 'IMG' && !/^data:image\/(png|jpe?g|webp|gif|bmp);/i.test(el.getAttribute('src') || '')) {
      el.remove();
      removedImages += 1;
    }
  });
  return { removedImages };
}

/** True when there is text or an embedded image to print. */
export function hasNarrativeContent(html: string): boolean {
  const raw = String(html || '');
  if (/<img\b[^>]*\bsrc\s*=\s*["']?data:image\//i.test(raw)) return true;
  return !!raw.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;|\u00A0/gi, ' ').trim();
}

/** PDF printing accepts PNG/JPEG only, and images live in the database: convert and cap the size. */
export async function prepareNarrativeImage(source: Blob, maxPx = 1400): Promise<string> {
  const bitmap = await createImageBitmap(source);
  const scale = Math.min(1, maxPx / Math.max(bitmap.width, bitmap.height, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image could not be prepared');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const jpeg = canvas.toDataURL('image/jpeg', 0.88);
  const png = canvas.toDataURL('image/png');
  return png.length <= jpeg.length ? png : jpeg;
}
