import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import ExcelJS from 'exceljs';
const PdfPrinter = require('pdfmake');
type ReportAlignment = 'left' | 'center' | 'right';
import { app, BrowserWindow, shell } from 'electron';
import { DatabaseService } from './database.service';
import './pdfmake-justify-patch';
import './pdfmake-breakable-row-patch';
import { flattenNarrativePlainHtml, collapseNarrativeHtmlTextWhitespace, headingFontDelta, splitNarrativeHeadingChunks, splitNarrativeFlowBlocks, splitLastNarrativeIntro, captionAlignment, imageTagAlignment, takeCaptionedImageCells, dominantNarrativeLineHeight, narrativeTableColumnWidths, normalizeNestedParagraphs, cssMarginSides, countNarrativeBlankLines, cssPaddingSides, declaredTableColumnWidthsPt, fitDeclaredTableWidths, longestWordWidthPt, cssBorderSides, cssBorderColor, balancedListHtml, splitListItems, splitListItemParts } from './narrative-html';
const REGISTERED_REPORT_FONTS: Record<string, any> = {
  Roboto: { normal: 'Roboto-Regular.ttf', bold: 'Roboto-Bold.ttf', italics: 'Roboto-Italic.ttf', bolditalics: 'Roboto-BoldItalic.ttf' },
  Inter: { normal: 'Inter-Regular.ttf', bold: 'Inter-Bold.ttf', italics: 'Inter-Italic.ttf', bolditalics: 'Inter-BoldItalic.ttf' },
  Lato: { normal: 'Lato-Regular.ttf', bold: 'Lato-Bold.ttf', italics: 'Lato-Italic.ttf', bolditalics: 'Lato-BoldItalic.ttf' },
  NotoSans: { normal: 'NotoSans-Regular.ttf', bold: 'NotoSans-Bold.ttf', italics: 'NotoSans-Italic.ttf', bolditalics: 'NotoSans-BoldItalic.ttf' },
  NotoSerif: { normal: 'NotoSerif-Regular.ttf', bold: 'NotoSerif-Bold.ttf', italics: 'NotoSerif-Italic.ttf', bolditalics: 'NotoSerif-BoldItalic.ttf' },
  NotoSansTamil: { normal: 'NotoSansTamil-Regular.ttf', bold: 'NotoSansTamil-Bold.ttf', italics: 'NotoSansTamil-Regular.ttf', bolditalics: 'NotoSansTamil-Bold.ttf' },
  NotoSansDevanagari: { normal: 'NotoSansDevanagari-Regular.ttf', bold: 'NotoSansDevanagari-Bold.ttf', italics: 'NotoSansDevanagari-Regular.ttf', bolditalics: 'NotoSansDevanagari-Bold.ttf' },
  NotoSansMalayalam: { normal: 'NotoSansMalayalam-Regular.ttf', bold: 'NotoSansMalayalam-Bold.ttf', italics: 'NotoSansMalayalam-Regular.ttf', bolditalics: 'NotoSansMalayalam-Bold.ttf' },
  NotoSansKannada: { normal: 'NotoSansKannada-Regular.ttf', bold: 'NotoSansKannada-Bold.ttf', italics: 'NotoSansKannada-Regular.ttf', bolditalics: 'NotoSansKannada-Bold.ttf' },
  NotoSansTelugu: { normal: 'NotoSansTelugu-Regular.ttf', bold: 'NotoSansTelugu-Bold.ttf', italics: 'NotoSansTelugu-Regular.ttf', bolditalics: 'NotoSansTelugu-Bold.ttf' },
  NotoSansBengali: { normal: 'NotoSansBengali-Regular.ttf', bold: 'NotoSansBengali-Bold.ttf', italics: 'NotoSansBengali-Regular.ttf', bolditalics: 'NotoSansBengali-Bold.ttf' },
  NotoSansSymbols: { normal: 'NotoSansSymbols-Regular.ttf', bold: 'NotoSansSymbols-Regular.ttf', italics: 'NotoSansSymbols-Regular.ttf', bolditalics: 'NotoSansSymbols-Regular.ttf' },
  NotoSansSymbols2: { normal: 'NotoSansSymbols2-Regular.ttf', bold: 'NotoSansSymbols2-Regular.ttf', italics: 'NotoSansSymbols2-Regular.ttf', bolditalics: 'NotoSansSymbols2-Regular.ttf' },
  Poppins: { normal: 'Poppins-Regular.ttf', bold: 'Poppins-Bold.ttf', italics: 'Poppins-Italic.ttf', bolditalics: 'Poppins-BoldItalic.ttf' },
  Montserrat: { normal: 'Montserrat-Regular.ttf', bold: 'Montserrat-Bold.ttf', italics: 'Montserrat-Italic.ttf', bolditalics: 'Montserrat-BoldItalic.ttf' },
  OpenSans: { normal: 'OpenSans-Regular.ttf', bold: 'OpenSans-Bold.ttf', italics: 'OpenSans-Italic.ttf', bolditalics: 'OpenSans-BoldItalic.ttf' },
  NunitoSans: { normal: 'NunitoSans-Regular.ttf', bold: 'NunitoSans-Bold.ttf', italics: 'NunitoSans-Italic.ttf', bolditalics: 'NunitoSans-BoldItalic.ttf' },
  SourceSans3: { normal: 'SourceSans3-Regular.ttf', bold: 'SourceSans3-Bold.ttf', italics: 'SourceSans3-Italic.ttf', bolditalics: 'SourceSans3-BoldItalic.ttf' },
  Merriweather: { normal: 'Merriweather-Regular.ttf', bold: 'Merriweather-Bold.ttf', italics: 'Merriweather-Italic.ttf', bolditalics: 'Merriweather-BoldItalic.ttf' },
  LibreBaskerville: { normal: 'LibreBaskerville-Regular.ttf', bold: 'LibreBaskerville-Bold.ttf', italics: 'LibreBaskerville-Italic.ttf', bolditalics: 'LibreBaskerville-Regular.ttf' },
  Lora: { normal: 'Lora-Regular.ttf', bold: 'Lora-Bold.ttf', italics: 'Lora-Italic.ttf', bolditalics: 'Lora-BoldItalic.ttf' },
  // Microsoft's font may not be shipped in the installer: it is read from the Windows Fonts folder of the PC.
  // Its licence allows it to be embedded in PDFs. Where it is missing, reports fall back to Roboto.
  Calibri: { system: true, normal: 'calibri.ttf', bold: 'calibrib.ttf', italics: 'calibrii.ttf', bolditalics: 'calibriz.ttf' }
};

export class ReportCoreService {
  protected availableReportFonts = new Set<string>(['Roboto']);
  protected defaultReportFont = 'Roboto';
  protected pdfPrinter: any = null;
  protected pdfPrinterFonts: Record<string, any> = {};

  constructor(protected db: DatabaseService) {
    this.registerBundledReportFonts();
    this.ensureUploadedReportDefaultSettings();
  }

  protected registerBundledReportFonts() {
    const fontDirs = [
      // Installed/packaged Electron application: fonts are copied by
      // electron-builder to <resources>/fonts.
      app.isPackaged ? path.join(process.resourcesPath, 'fonts') : '',

      // Development build output (dist-electron/assets/fonts).
      path.join(__dirname, '..', 'assets', 'fonts'),

      // Source tree fallback used by npm run dev.
      path.join(__dirname, '..', '..', 'electron-main', 'assets', 'fonts')
    ].filter(Boolean);
    const windowsFonts = [path.join(process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows', 'Fonts')];
    const activeFonts: Record<string, any> = {};
    for (const [fontName, def] of Object.entries(REGISTERED_REPORT_FONTS)) {
      const activeDef = this.makeAvailableFontDefinition(def, def.system ? windowsFonts : fontDirs);
      if (activeDef) activeFonts[fontName] = activeDef;
    }
    this.defaultReportFont = activeFonts.Roboto ? 'Roboto' : (Object.keys(activeFonts)[0] || 'Roboto');
    this.availableReportFonts = new Set(Object.keys(activeFonts));
    this.pdfPrinterFonts = activeFonts;
    this.pdfPrinter = Object.keys(activeFonts).length ? new PdfPrinter(activeFonts) : null;
  }

  protected makeAvailableFontDefinition(def: any, fontDirs: string[]): any | null {
    const normal = this.resolveReportFontFile(String(def?.normal || ''), fontDirs);
    if (!normal) return null;
    const bold = this.resolveReportFontFile(String(def?.bold || ''), fontDirs) || normal;
    const italics = this.resolveReportFontFile(String(def?.italics || ''), fontDirs) || normal;
    const bolditalics = this.resolveReportFontFile(String(def?.bolditalics || ''), fontDirs) || bold || normal;
    return { normal, bold, italics, bolditalics };
  }

  protected resolveReportFontFile(fileName: string, fontDirs: string[]): string {
    if (!fileName) return '';
    for (const dir of fontDirs) {
      const filePath = path.join(dir, fileName);
      try {
        if (fs.existsSync(filePath)) return filePath;
      } catch { /* ignore missing/unreadable font */ }
    }
    return '';
  }

  protected async writePdfFile(doc: any, file: string): Promise<void> {
    if (!this.pdfPrinter) this.registerBundledReportFonts();
    if (!this.pdfPrinter || !Object.keys(this.pdfPrinterFonts || {}).length) {
      throw new Error('The bundled report fonts could not be loaded. Please reinstall LIMS.');
    }
    const existingDefault = doc?.defaultStyle || {};
    const safeFont = this.reportFont(existingDefault.font || this.defaultReportFont || 'Roboto');
    let docForPdf: any = {
      ...doc,
      // Never reuse a pdfmake images dictionary — leftover $$pdfmake$$N keys resolve as
      // relative files under the install folder (e.g. Program Files\LIMS Professional).
      images: undefined,
      defaultStyle: { ...existingDefault, font: safeFont }
    };

    // "Continued on next page…" is possible only when it still fits under the table.
    // If pdfmake pushes it alone onto the next page, drop that notice (never show an empty continue page).
    // Never JSON.stringify the doc — page-break tables / layout callbacks can be circular and crash IPC.
    if (this.contentHasContinuedNotice(docForPdf.content)) {
      docForPdf = await this.pruneOrphanContinuedNotices(docForPdf);
    }

    // Final safety: drop any internal pdfmake image ids left on nodes (from a prior probe).
    this.sanitizePdfImageNodes(docForPdf.content);
    docForPdf.images = undefined;

    await new Promise<void>((resolve, reject) => {
      const pdfDoc = this.pdfPrinter.createPdfKitDocument(docForPdf);
      const stream = fs.createWriteStream(file);
      stream.on('finish', () => resolve());
      stream.on('error', reject);
      pdfDoc.on('error', reject);
      pdfDoc.pipe(stream);
      pdfDoc.end();
    });
  }

  /**
   * The header prints inside the space reserved at the top of each page, and pdfmake silently drops whatever does
   * not fit. Lays the header out alone on a very tall page to get its real height, and returns the top margin the
   * pages need: the design's own value when the header fits, more only when it does not.
   */
  protected reportTopMarginFor(doc: any, header: any): number {
    const reserved = Number(doc.pageMargins[1]) || 0;
    try {
      if (!this.pdfPrinter) this.registerBundledReportFonts();
      const page = this.reportPageSizePt();
      const nodes: any[] = Array.isArray(header?.stack) ? header.stack : [];
      let bottom = 0;
      this.pdfPrinter.createPdfKitDocument({
        pageSize: { width: page.width, height: 5000 },
        pageMargins: [0, 0, 0, 0],
        defaultStyle: { ...doc.defaultStyle, font: this.reportFont(doc.defaultStyle?.font || this.defaultReportFont || 'Roboto') },
        styles: doc.styles,
        content: [header, { id: 'lims-header-end', text: ' ', fontSize: 1 }],
        pageBreakBefore: (node: any) => {
          if (node?.id === 'lims-header-end') bottom = Number(node.startPosition?.top) || 0;
          return false;
        }
      });
      const lastMargin = nodes[nodes.length - 1]?.margin;
      const spaceAfter = Array.isArray(lastMargin) ? Number(lastMargin[lastMargin.length === 2 ? 1 : 3]) || 0 : 0;
      if (bottom - Math.max(0, spaceAfter) <= reserved) return reserved;
      // The few extra points matter: a closing line that ends exactly at the limit is dropped too.
      return Math.max(reserved, Math.min(bottom + 4, page.height * 0.6));
    } catch (error) {
      console.error('[report] could not measure the header; using the design height', error);
      return reserved;
    }
  }

  /**
   * pdfmake rewrites image nodes to $$pdfmake$$N during layout. If those ids leak into
   * a second createPdfKitDocument pass, Node tries to open them as files under cwd
   * (Program Files when installed) → ENOENT Invalid image.
   */
  protected sanitizePdfImageNodes(nodes: any, seen?: Set<any>): void {
    if (!nodes || typeof nodes !== 'object') return;
    const visited = seen || new Set<any>();
    if (visited.has(nodes)) return;
    visited.add(nodes);
    if (Array.isArray(nodes)) {
      nodes.forEach((n: any) => this.sanitizePdfImageNodes(n, visited));
      return;
    }
    const img = nodes.image;
    if (typeof img === 'string') {
      const raw = img.trim();
      const ok = /^data:image\//i.test(raw)
        || (path.isAbsolute(raw) && (() => { try { return fs.existsSync(raw); } catch { return false; } })());
      if (!ok || /^\$\$pdfmake\$\$/i.test(raw)) {
        delete nodes.image;
        if (nodes.text == null) nodes.text = '';
      }
    }
    if (nodes.stack) this.sanitizePdfImageNodes(nodes.stack, visited);
    if (nodes.columns) this.sanitizePdfImageNodes(nodes.columns, visited);
    if (nodes.table?.body) this.sanitizePdfImageNodes(nodes.table.body, visited);
  }

  /** Safe walk — avoids JSON.stringify circular crashes on page-break PDFs. */
  protected contentHasContinuedNotice(nodes: any, seen?: Set<any>): boolean {
    if (!nodes || typeof nodes !== 'object') return false;
    const visited = seen || new Set<any>();
    if (visited.has(nodes)) return false;
    visited.add(nodes);
    if (Array.isArray(nodes)) {
      return nodes.some((n: any) => this.contentHasContinuedNotice(n, visited));
    }
    if (String(nodes.id || '').startsWith('lims-continued-')) return true;
    if (nodes.stack && this.contentHasContinuedNotice(nodes.stack, visited)) return true;
    if (nodes.columns && this.contentHasContinuedNotice(nodes.columns, visited)) return true;
    if (nodes.table?.body && this.contentHasContinuedNotice(nodes.table.body, visited)) return true;
    return false;
  }

  /** Deep-clone PDF content nodes so pdfmake layout cannot attach circular parent refs onto the live doc. */
  protected clonePdfContentNodes(nodes: any, seen?: WeakMap<object, any>): any {
    if (nodes == null || typeof nodes !== 'object') return nodes;
    if (typeof nodes === 'function') return undefined;
    const map = seen || new WeakMap<object, any>();
    if (map.has(nodes)) return map.get(nodes);
    if (Array.isArray(nodes)) {
      const arr: any[] = [];
      map.set(nodes, arr);
      for (const item of nodes) arr.push(this.clonePdfContentNodes(item, map));
      return arr;
    }
    const out: any = {};
    map.set(nodes, out);
    for (const key of Object.keys(nodes)) {
      const value = (nodes as any)[key];
      if (typeof value === 'function') continue;
      out[key] = this.clonePdfContentNodes(value, map);
    }
    return out;
  }

  /** Layout probe: remove continued notices that landed alone on a page. */
  protected async pruneOrphanContinuedNotices(doc: any): Promise<any> {
    const orphanIds = new Set<string>();
    const probePath = `${os.tmpdir()}${path.sep}lims-continued-probe-${Date.now()}.pdf`;
    const isRealBodyNode = (n: any) => {
      if (!n) return false;
      if (String(n.id || '').startsWith('lims-continued-')) return false;
      if (n.table) return true;
      if (n.image || n.canvas || n.svg || n.columns || n.ul || n.ol) return true;
      if (n.stack === true) return true;
      const text = String(n.text || '').trim();
      return !!text;
    };
    const previousNodesFromArgs = (followingOrHelpers: any, previousNodesOnPage: any): any[] => {
      // pdfmake 0.2+: pageBreakBefore(nodeInfo, { getPreviousNodesOnPage, ... })
      if (followingOrHelpers && typeof followingOrHelpers.getPreviousNodesOnPage === 'function') {
        try { return followingOrHelpers.getPreviousNodesOnPage() || []; } catch { return []; }
      }
      // Older pdfmake: pageBreakBefore(node, following, next, previous)
      if (Array.isArray(previousNodesOnPage)) return previousNodesOnPage;
      return [];
    };
    // Fully isolate the probe doc. pdfmake rewrites image: dataURL → $$pdfmake$$N
    // and must never touch the live content used for the real PDF write.
    const probeDoc = {
      ...doc,
      images: {},
      content: this.clonePdfContentNodes(doc.content),
      pageBreakBefore: (nodeInfo: any, followingOrHelpers?: any, _nodesOnNextPage?: any, previousNodesOnPage?: any) => {
        const id = String(nodeInfo?.id || '');
        if (!id.startsWith('lims-continued-')) return false;
        const previous = previousNodesFromArgs(followingOrHelpers, previousNodesOnPage);
        const hasPriorContent = previous.some(isRealBodyNode);
        // After layout, orphan continued text sits alone near the top of a new page.
        const ratio = Number(nodeInfo?.startPosition?.verticalRatio);
        const nearTop = Number.isFinite(ratio) && ratio < 0.1;
        if (!hasPriorContent || (nearTop && !previous.some((n: any) => !!n?.table))) {
          orphanIds.add(id);
        }
        return false;
      }
    };
    try {
      await new Promise<void>((resolve, reject) => {
        const pdfDoc = this.pdfPrinter.createPdfKitDocument(probeDoc);
        const stream = fs.createWriteStream(probePath);
        stream.on('finish', () => resolve());
        stream.on('error', reject);
        pdfDoc.on('error', reject);
        pdfDoc.pipe(stream);
        pdfDoc.end();
      });
    } catch {
      return doc;
    } finally {
      try { fs.unlinkSync(probePath); } catch { /* ignore */ }
    }
    if (!orphanIds.size) return doc;
    return {
      ...doc,
      images: undefined,
      content: this.stripNodesByIds(doc.content, orphanIds)
    };
  }

  protected stripNodesByIds(nodes: any, orphanIds: Set<string>): any {
    if (!Array.isArray(nodes)) return nodes;
    return nodes
      .filter((node: any) => !orphanIds.has(String(node?.id || '')))
      .map((node: any) => {
        if (!node || typeof node !== 'object') return node;
        const next = { ...node };
        if (Array.isArray(next.stack)) next.stack = this.stripNodesByIds(next.stack, orphanIds);
        if (Array.isArray(next.columns)) next.columns = this.stripNodesByIds(next.columns, orphanIds);
        return next;
      });
  }

  /**
   * Creates the final background-print PDF by rasterising each pdfMake page,
   * drawing the existing letterhead image first, and then painting the report
   * page with the canvas Multiply composite operation.
   *
   * This is intentionally used only by the report "with background" path.
   * The regular pdfMake PDF remains vector/searchable and unchanged.
   */
  protected async writePdfFileWithFlattenedMultiplyBackground(
    doc: any,
    file: string,
    backgroundImagePath: string,
    options: { fit?: string; opacity?: number; offsetXPt?: number; offsetYPt?: number; dpi?: number; coverPage?: boolean; onProgress?: (progress:any) => void } = {}
  ): Promise<void> {
    const { PDFDocument } = require('pdf-lib');
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : (_progress:any) => {};
    const { createCanvas, loadImage } = require('@napi-rs/canvas');
    const tempContentFile = `${file}.content-${Date.now()}.pdf`;

    try {
      // pdfMake still owns every part of the report layout. We only remove the
      // letterhead image from this intermediate document before compositing.
      onProgress({ stage:'preparing', stageLabel:'Preparing report', title:'Preparing your report', message:'Building the report layout...', current:0, total:0, progress:8, statusText:'Preparing' });
      await this.writePdfFile({ ...doc, background: undefined }, tempContentFile);

      // Load pdf.js at runtime so the CommonJS Electron TypeScript build does
      // not try to statically resolve the package's ESM-only .mjs entry.
      const importEsm = new Function(
        'specifier',
        'return import(specifier)'
      ) as (specifier: string) => Promise<any>;
      const pdfjs: any = await importEsm('pdfjs-dist/legacy/build/pdf.mjs');
      const sourceBytes = new Uint8Array(fs.readFileSync(tempContentFile));
      const loadingTask = pdfjs.getDocument({
        data: sourceBytes,
        disableWorker: true,
        useSystemFonts: true,
        isEvalSupported: false
      });
      const sourcePdf = await loadingTask.promise;
      onProgress({ stage:'rendering', stageLabel:'Rendering pages', title:'Creating high-quality pages', message:`Preparing ${sourcePdf.numPages} report page${sourcePdf.numPages === 1 ? '' : 's'}...`, current:0, total:sourcePdf.numPages, progress:15, statusText:'Rendering' });
      const outputPdf = await PDFDocument.create();
      const backgroundImage = await loadImage(backgroundImagePath);

      const dpi = Math.max(150, Math.min(600, Number(options.dpi || 300)));
      const renderScale = dpi / 72;
      const fit = String(options.fit || 'cover').toLowerCase();
      const opacity = Math.max(0.01, Math.min(1, Number(options.opacity ?? 1)));
      const offsetXPt = Number(options.offsetXPt || 0);
      const offsetYPt = Number(options.offsetYPt || 0);

      for (let pageNumber = 1; pageNumber <= sourcePdf.numPages; pageNumber++) {
        onProgress({ stage:'rendering', stageLabel:'Rendering pages', title:'Creating high-quality pages', message:`Rendering page ${pageNumber} of ${sourcePdf.numPages}...`, current:pageNumber, total:sourcePdf.numPages, progress:15 + Math.round((pageNumber / sourcePdf.numPages) * 30), statusText:'Rendering' });
        const sourcePage = await sourcePdf.getPage(pageNumber);
        const pointViewport = sourcePage.getViewport({ scale: 1 });
        const renderViewport = sourcePage.getViewport({ scale: renderScale });
        const widthPx = Math.max(1, Math.ceil(renderViewport.width));
        const heightPx = Math.max(1, Math.ceil(renderViewport.height));

        const reportCanvas:any = createCanvas(widthPx, heightPx);
        const reportContext:any = reportCanvas.getContext('2d');
        reportContext.fillStyle = '#ffffff';
        reportContext.fillRect(0, 0, widthPx, heightPx);

        await sourcePage.render({
          canvasContext: reportContext,
          viewport: renderViewport,
          canvas: reportCanvas
        }).promise;

        if (options.coverPage && pageNumber === 1) {
          const coverJpeg = await reportCanvas.encode('jpeg', 96);
          const embeddedCover = await outputPdf.embedJpg(coverJpeg);
          const coverOut = outputPdf.addPage([pointViewport.width, pointViewport.height]);
          coverOut.drawImage(embeddedCover, { x: 0, y: 0, width: pointViewport.width, height: pointViewport.height });
          sourcePage.cleanup();
          continue;
        }

        const mergedCanvas:any = createCanvas(widthPx, heightPx);
        const mergedContext:any = mergedCanvas.getContext('2d');
        mergedContext.fillStyle = '#ffffff';
        mergedContext.fillRect(0, 0, widthPx, heightPx);

        const imageWidth = Number(backgroundImage.width || 1);
        const imageHeight = Number(backgroundImage.height || 1);
        let drawWidth = widthPx;
        let drawHeight = heightPx;
        if (fit !== 'stretch') {
          const scale = fit === 'contain'
            ? Math.min(widthPx / imageWidth, heightPx / imageHeight)
            : Math.max(widthPx / imageWidth, heightPx / imageHeight);
          drawWidth = imageWidth * scale;
          drawHeight = imageHeight * scale;
        }

        const offsetXPx = offsetXPt * renderScale;
        const offsetYPx = offsetYPt * renderScale;
        mergedContext.save();
        mergedContext.globalAlpha = opacity;
        mergedContext.drawImage(
          backgroundImage,
          (widthPx - drawWidth) / 2 + offsetXPx,
          (heightPx - drawHeight) / 2 + offsetYPx,
          drawWidth,
          drawHeight
        );
        mergedContext.restore();

        onProgress({ stage:'blending', stageLabel:'Blending background', title:'Blending report pages', message:`Applying Multiply blend to page ${pageNumber} of ${sourcePdf.numPages}...`, current:pageNumber, total:sourcePdf.numPages, progress:45 + Math.round((pageNumber / sourcePdf.numPages) * 35), statusText:'Merging' });

        // This is the actual blend requested by the user. White report areas
        // disappear into the letterhead while dark text and borders remain.
        mergedContext.save();
        mergedContext.globalCompositeOperation = 'multiply';
        mergedContext.drawImage(reportCanvas, 0, 0, widthPx, heightPx);
        mergedContext.restore();

        // Multiply washes out mid-tone signature stamps (they show fine without BG).
        // Paint non-white report ink back on top so stamps/text stay visible on letterhead.
        try {
          const inkCanvas: any = createCanvas(widthPx, heightPx);
          const inkCtx: any = inkCanvas.getContext('2d');
          inkCtx.drawImage(reportCanvas, 0, 0, widthPx, heightPx);
          const imageData = inkCtx.getImageData(0, 0, widthPx, heightPx);
          const pixels = imageData.data;
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i + 3] < 8) continue;
            const lum = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
            if (lum >= 250) pixels[i + 3] = 0;
          }
          inkCtx.putImageData(imageData, 0, 0);
          mergedContext.save();
          mergedContext.globalCompositeOperation = 'source-over';
          mergedContext.drawImage(inkCanvas, 0, 0, widthPx, heightPx);
          mergedContext.restore();
        } catch (inkErr) {
          console.warn('[report] Signature ink restore after Multiply failed; keeping Multiply-only page.', inkErr);
        }

        // JPEG at 96% keeps print quality high while avoiding extremely large
        // multi-page PNG-based PDFs. The page itself is already flattened.
        const mergedJpeg = await mergedCanvas.encode('jpeg', 96);
        const embeddedImage = await outputPdf.embedJpg(mergedJpeg);
        const outputPage = outputPdf.addPage([pointViewport.width, pointViewport.height]);
        outputPage.drawImage(embeddedImage, {
          x: 0,
          y: 0,
          width: pointViewport.width,
          height: pointViewport.height
        });

        sourcePage.cleanup();
      }

      onProgress({ stage:'building', stageLabel:'Finalizing PDF', title:'Finalizing your report', message:'Building the final print-ready PDF...', current:sourcePdf.numPages, total:sourcePdf.numPages, progress:92, statusText:'Finalizing' });
      await sourcePdf.destroy();
      fs.writeFileSync(file, await outputPdf.save({ useObjectStreams: true }));
    } finally {
      try { if (fs.existsSync(tempContentFile)) fs.unlinkSync(tempContentFile); } catch { /* ignore cleanup failure */ }
    }
  }

  protected org() { const s=this.db.getSettings(); return { name:s['org.name']||'', address:s['org.address']||'', phone:s['org.phone']||'', email:s['org.email']||'', footer:s['report.footer']||'Disclaimer: As with any diagnostic test, results should be clinically correlated. Results may vary between laboratories and methods.', background:s['report.background']==='on' }; }

  protected ensureUploadedReportDefaultSettings() {
    const seedKey = 'report.simple.uploadedServiceDefaults.v12';
    try {
      if (this.db.getSetting(seedKey, '') === 'DONE') {
        this.ensurePatientHrLinesUseSettings();
        return;
      }
      const defaults: Record<string, string> = {
        'report.simple.pageSize': 'A4',
        'report.simple.orientation': 'portrait',
        'report.simple.marginLeftMm': '8.8',
        'report.simple.marginTopMm': '15',
        'report.simple.marginRightMm': '5.3',
        'report.simple.marginBottomMm': '2',
        'report.simple.headerFixedHeightMm': '45',
        'report.simple.footerFixedHeightMm': '18.8',
        'report.simple.headerMarginTopMm': '0',
        'report.simple.backgroundEnabled': 'false',
        'report.simple.backgroundColorEnabled': 'false',
        'report.simple.backgroundImageArea': 'full_page',
        'report.simple.backgroundImageBlendPreset': 'normal',
        'report.simple.backgroundImageFit': 'cover',
        'report.simple.backgroundImageMultiplyFlatten': 'false',
        'report.simple.backgroundImageOpacity': '1',
        'report.simple.backgroundImageWatermarkWidthPct': '62',
        'report.simple.backgroundImageOffsetXMm': '0',
        'report.simple.backgroundImageOffsetYMm': '0',
        'report.simple.watermarkTextEnabled': 'false',
        'report.simple.institutionName': '',
        'report.simple.institutionSubText': '',
        'report.simple.addressText': '96 C/1, Subramaniyar Kovil Street, (AJ Nagar)\n Adiramapattinam - 614 701',
        'report.simple.addressPlacement': 'header',
        'report.simple.headerLogoEnabled': 'false',
        'report.simple.headerLogoPath': '',
        'report.simple.headerLogoPlacement': 'center',
        'report.simple.headerLogoWidthMm': '70',
        'report.simple.headerLogoHeightMm': '53',
        'report.simple.headerShowBottomRule': 'true',
        'report.simple.headerRuleColor': '#222222',
        'report.simple.patientBottomRule': 'true',
        'report.simple.patientRuleColor': '#222222',
        'report.simple.hrLinesConfig': 'before-patient|0|0.7|#222222|2.1|0|100\nafter-patient|0|0.7|#222222|0|0|100',
        'report.simple.patientDetailsEnabled': 'true',
        'report.simple.patientDetailsPlacement': 'header',
        'report.simple.patientDetailsFields': 'patient_name,age,gender,consultant,collected,reported,mrn,specimen',
        'report.simple.patientDetailsShowLabels': 'true',
        'report.simple.patientDetailsColumns': '2',
        'report.simple.patientDetailsBorderEnabled': 'false',
        'report.simple.patientDetailsMarginTopMm': '0',
        'report.simple.patientDetailsMarginBottomMm': '4',
        'report.simple.patientDetailsColonText': ':',
        'report.simple.patientDetailsValueCase': 'as_entered',
        'report.simple.patientDetailsLabelsJson': '{"patient_name":"Patient Name","age_gender":"Age / Gender","consultant":"Referred By"}',
        'report.simple.patientDetailsOutsideBorder': 'false',
        'report.simple.patientDetailsTopBorder': 'true',
        'report.simple.patientDetailsBottomBorder': 'true',
        'report.simple.patientDetailsLeftBorder': 'true',
        'report.simple.patientDetailsRightBorder': 'true',
        'report.simple.patientDetailsInnerBorder': 'false',
        'report.simple.patientDetailsInnerHBorder': 'false',
        'report.simple.patientDetailsInnerVBorder': 'false',
        'report.simple.patientDetailsBorderColor': '#cccccc',
        'report.simple.patientDetailsBorderWidth': '0.4',
        'report.simple.patientDetailsBgColor': '#ffffff',
        'report.simple.patientDetailsLabelWidthMm': '26',
        'report.simple.patientDetailsRightLabelWidthMm': '26',
        'report.simple.patientDetailsRightColumnOffsetMm': '0',
        'report.simple.patientDetailsColumnGapMm': '5',
        'report.simple.patientDetailsSecondColumnMode': 'manual',
        'report.simple.patientDetailsSecondColumnWidthMm': '72',
        'report.simple.patientDetailsSecondColumnRightPaddingMm': '0',
        'report.simple.patientFirstLabelWidthPct': '16',
        'report.simple.patientFirstValueWidthPct': '28',
        'report.simple.patientColumnGapWidthPct': '14',
        'report.simple.patientSecondLabelWidthPct': '18',
        'report.simple.patientSecondValueWidthPct': '24',
        'report.simple.patientLeftColumnPercent': '44',
        'report.simple.patientRightColumnPercent': '42',
        'report.simple.patientColumnGapPercent': '14',
        'report.simple.patientColumnGapMm': '4',
        'report.simple.patientLeftLabelValueGapMm': '28',
        'report.simple.patientRightLabelValueGapMm': '28',
        'report.simple.patientRightColumnAlignment': 'right',
        'report.simple.patientTableInnerPaddingTopMm': '0',
        'report.simple.patientTableInnerPaddingRightMm': '0',
        'report.simple.patientTableInnerPaddingBottomMm': '0',
        'report.simple.patientTableInnerPaddingLeftMm': '0',
        'report.simple.patientBarcodeEnabled': 'false',
        'report.simple.patientBarcodeSource': 'patient_no',
        'report.simple.patientBarcodeXMm': '150',
        'report.simple.patientBarcodeYMm': '42',
        'report.simple.patientBarcodeWidthMm': '42',
        'report.simple.patientBarcodeHeightMm': '10',
        'report.simple.patientBarcodeTextEnabled': 'true',
        'report.simple.reportTitleEnabled': 'true',
        'report.simple.reportTitleText': 'LABORATORY REPORT',
        'report.simple.reportSubtitleText': 'Analyzed on Horiba Yumizen CA 40 [Semi Automated Biochemistry Analyzer]',
        'report.simple.reportTitleMarginBottomMm': '0.7',
        'report.simple.reportSubtitleMarginBottomMm': '1.4',
        'report.simple.mainBodyMarginTopMm': '0',
        'report.simple.mainBodyMarginBottomMm': '0',
        'report.simple.tableMarginTopMm': '2',
        'report.simple.tableMarginBottomMm': '0',
        'report.simple.tableMarginLeftMm': '0',
        'report.simple.tableMarginRightMm': '0',
        'report.simple.showSpecimenInTestName': 'true',
        'report.simple.specimenVisible': 'true',
        'report.simple.specimenPlacement': 'under-test',
        'report.simple.specimenPrefix': '',
        'report.simple.collectionVisible': 'false',
        'report.simple.showMethodInReference': 'true',
        'report.simple.referenceVisible': 'true',
        'report.simple.methodVisible': 'true',
        'report.simple.referencePlacement': 'right-column',
        'report.simple.methodPlacement': 'under-reference',
        'report.simple.methodPrefix': '',
        'report.simple.showSampleIdInTestName': 'false',
        'report.simple.colTestLabel': 'TEST NAME / SPECIMEN',
        'report.simple.colResultLabel': 'RESULT',
        'report.simple.colUnitLabel': 'UNIT',
        'report.simple.colReferenceLabel': 'REFERENCE RANGE / METHOD',
        'report.simple.tableArrowWidth': '20',
        'report.simple.tableArrowWidthMm': '7.1',
        'report.simple.tableSafetyMm': '0',
        'report.simple.tableParamPct': '34',
        'report.simple.tableAnalysedPct': '13',
        'report.simple.tableUnitPct': '10',
        'report.simple.tableRangePct': '43',
        'report.simple.tableColumnArrangement': 'test_specimen,result_flag,unit,reference_method',
        'report.simple.tableHeadingJoin': '',
        'report.simple.tableFlagsEnabled': 'true',
        'report.simple.tableShowFlagColumn': 'false',
        'report.simple.resultSpan': 'both',
        'report.simple.resultSpanJoinUnit': 'true',
        'report.simple.tableFlagMode': 'critical_flag_abnormal',
        'report.simple.highFlagText': 'H',
        'report.simple.lowFlagText': 'L',
        'report.simple.criticalHighFlagText': 'CH',
        'report.simple.criticalLowFlagText': 'CL',
        'report.simple.referenceSource': 'saved',
        'report.simple.tableTestSpecimenLabel': 'Test / Specimen',
        'report.simple.tableTestLabel': 'Test',
        'report.simple.tableSpecimenLabel': 'Specimen',
        'report.simple.tableResultFlagLabel': 'Result + Flag',
        'report.simple.tableResultLabel': 'Result',
        'report.simple.tableFlagLabel': 'Flag',
        'report.simple.tableUnitLabel': 'Unit',
        'report.simple.tableReferenceMethodLabel': 'Reference / Method',
        'report.simple.tableReferenceLabel': 'Reference',
        'report.simple.tableMethodLabel': 'Method',
        'report.simple.tableTestSpecimenPct': '34',
        'report.simple.tableTestPct': '28',
        'report.simple.tableSpecimenPct': '10',
        'report.simple.tableResultFlagPct': '13',
        'report.simple.tableResultPct': '13',
        'report.simple.tableFlagPct': '5',
        'report.simple.tableUnitWidthPct': '10',
        'report.simple.tableReferenceMethodPct': '43',
        'report.simple.tableReferencePct': '35',
        'report.simple.tableMethodPct': '8',
        'report.simple.tableTestSpecimenHeaderAlign': 'left',
        'report.simple.tableTestHeaderAlign': 'left',
        'report.simple.tableSpecimenHeaderAlign': 'left',
        'report.simple.tableResultFlagHeaderAlign': 'center',
        'report.simple.tableResultHeaderAlign': 'center',
        'report.simple.tableFlagHeaderAlign': 'center',
        'report.simple.tableUnitHeaderAlign': 'center',
        'report.simple.tableReferenceMethodHeaderAlign': 'right',
        'report.simple.tableReferenceHeaderAlign': 'right',
        'report.simple.tableMethodHeaderAlign': 'right',
        'report.simple.tableTestSpecimenBodyAlign': 'left',
        'report.simple.tableTestBodyAlign': 'left',
        'report.simple.tableSpecimenBodyAlign': 'left',
        'report.simple.tableResultFlagBodyAlign': 'center',
        'report.simple.tableResultBodyAlign': 'center',
        'report.simple.tableFlagBodyAlign': 'center',
        'report.simple.tableUnitBodyAlign': 'center',
        'report.simple.tableReferenceMethodBodyAlign': 'right',
        'report.simple.tableReferenceBodyAlign': 'right',
        'report.simple.tableMethodBodyAlign': 'right',
        'report.simple.tableTestSpecimenBodyVerticalCenter': 'false',
        'report.simple.tableTestBodyVerticalCenter': 'false',
        'report.simple.tableSpecimenBodyVerticalCenter': 'false',
        'report.simple.tableResultFlagBodyVerticalCenter': 'true',
        'report.simple.tableResultBodyVerticalCenter': 'true',
        'report.simple.tableFlagBodyVerticalCenter': 'true',
        'report.simple.tableUnitBodyVerticalCenter': 'true',
        'report.simple.tableReferenceMethodBodyVerticalCenter': 'false',
        'report.simple.tableReferenceBodyVerticalCenter': 'false',
        'report.simple.tableMethodBodyVerticalCenter': 'false',
        'report.simple.tablePaddingLeft': '6',
        'report.simple.tablePaddingRight': '6',
        'report.simple.tablePaddingTop': '4',
        'report.simple.tablePaddingBottom': '4',
        'report.simple.tablePaddingLeftMm': '2.1',
        'report.simple.tablePaddingRightMm': '2.1',
        'report.simple.tablePaddingTopMm': '1.4',
        'report.simple.tablePaddingBottomMm': '1.4',
        'report.simple.tableLineWidth': '0.3',
        'report.simple.tableOutsideBorder': 'true',
        'report.simple.tableTopBorder': 'true',
        'report.simple.tableBottomBorder': 'true',
        'report.simple.tableLeftBorder': 'true',
        'report.simple.tableRightBorder': 'true',
        'report.simple.tableInnerBorder': 'true',
        'report.simple.tableInnerHBorder': 'true',
        'report.simple.tableInnerVBorder': 'true',
        'report.simple.tableBorderWidth': '0.3',
        'report.simple.tableBorderColor': '#cccccc',
        'report.simple.tableHeaderBgColor': '#F7FAFF',
        'report.simple.groupHeaderBgColor': '#E6EEF9',
        'report.simple.sectionHeaderBgColor': '#F3F6FB',
        'report.simple.highColor': '#cc0000',
        'report.simple.lowColor': '#0000cc',
        'report.simple.resultFontSize': '12',
        'report.simple.resultAbnormalFontSize': '13',
        'report.simple.endReportEnabled': 'true',
        'report.simple.endReportText': '-------------------------- END OF REPORT --------------------------',
        'report.simple.endReportMarginTopMm': '7',
        'report.simple.endReportMarginBottomMm': '7',
        'report.simple.footerText': 'Disclaimer: As with any diagnostic test, results should be clinically correlated. Results may vary between laboratories and methods.',
        'report.simple.disclaimerPlacement': 'footer',
        'report.simple.disclaimerText': 'Disclaimer: As with any diagnostic test, results should be clinically correlated. Results may vary between laboratories and methods.',
        'report.simple.disclaimerAlignment': 'center',
        'report.simple.disclaimerWidthPct': '100',
        'report.simple.disclaimerOffsetXMm': '0',
        'report.simple.disclaimerOffsetYMm': '0',
        'report.simple.disclaimerMarginTopMm': '0',
        'report.simple.disclaimerMarginBottomMm': '0',
        'report.simple.disclaimerMarginLeftMm': '0',
        'report.simple.disclaimerMarginRightMm': '0',
        'report.simple.disclaimerBgColor': '#ffffff',
        'report.simple.disclaimerLineHeight': '1.05',
        'report.simple.disclaimerCharacterSpacing': '0',
        'report.simple.footerDisclaimerWidthPct': '82',
        'report.simple.footerPageNumberWidthPct': '18',
        'report.simple.footerColumnGapMm': '4',
        'report.simple.footerPageNumberAlignment': 'right',
        'report.simple.footerMarginBottomMm': '2',
        'report.simple.footerMarginLeftMm': '8.8',
        'report.simple.footerMarginRightMm': '5.3',
        'report.simple.pageNumbersEnabled': 'true',
        'report.simple.labSignEnabled': 'true',
        'report.simple.labSignLabel': 'Lab Technician Signature',
        'report.simple.labSignText': '',
        'report.simple.labSignAlignment': 'right',
        'report.simple.labSignRepeatMode': 'last-page-only',
        'report.simple.signatureAdvancedEnabled': 'false',
        'report.simple.signatureRowsJson': '[]',
        'report.simple.signatureRowTopMarginMm': '0',
        'report.simple.signatureRowBottomMarginMm': '2',
        'report.simple.signatureLine1Height': '1.05',
        'report.simple.signatureLine2Height': '1.05',
        'report.simple.signatureLine3Height': '1.05',
        'report.simple.signatureLine4Height': '1.05',
        'report.simple.signatureEmptyLineMode': 'reserve',
        'report.printDefaults.json': JSON.stringify({ withBackground: true, mergeMode: 'MERGE', singleTestPlacement: 'DEPARTMENT', signatures: {} }),
        'report.simple.otherSignEnabled': 'false',
        'report.simple.otherSignLabel': 'Authorized Signature',
        'report.simple.otherSignText': '',
        'report.simple.otherSignAlignment': 'left',
        'report.simple.otherSignMarginTopMm': '0',
        'report.simple.otherSignMarginBottomMm': '2',
        'report.simple.otherSignOffsetXMm': '0',
        'report.simple.otherSignOffsetYMm': '0',
        'report.simple.otherSignImageEnabled': 'false',
        'report.simple.otherSignImagePath': '',
        'report.simple.otherSignImageWidthMm': '28',
        'report.simple.otherSignImageHeightMm': '12',
        'report.simple.otherSignImageOffsetXMm': '0',
        'report.simple.otherSignImageOffsetYMm': '-4',
        'report.simple.defaultFontSize': '10',
        'report.simple.defaultColor': '#111111',
        'report.simple.patientLabelStyle.fontSize': '11',
        'report.simple.patientLabelStyle.bold': 'true',
        'report.simple.patientLabelStyle.italic': 'false',
        'report.simple.patientLabelStyle.color': '#111111',
        'report.simple.patientValueStyle.fontSize': '11',
        'report.simple.patientValueStyle.bold': 'false',
        'report.simple.patientValueStyle.italic': 'false',
        'report.simple.patientValueStyle.color': '#111111',
        'report.simple.patientDetailsShowTimeBilled': 'false',
        'report.simple.patientDetailsShowTimeCollected': 'false',
        'report.simple.patientDetailsShowTimeReported': 'false',
        'report.simple.patientDetailsFieldStylesJson': '{}',
        'report.simple.bodyTextStyle.fontFamily': 'Roboto',
        'report.simple.tableDataStyle.fontFamily': 'Roboto',
        'report.simple.testNameStyle.fontFamily': 'Roboto',
        'report.simple.specimenStyle.fontFamily': 'Roboto',
        'report.simple.referenceStyle.fontFamily': 'Roboto',
        'report.simple.methodStyle.fontFamily': 'Roboto',
        'report.simple.flagStyle.fontFamily': 'NotoSansSymbols',
        'report.simple.flagStyle.fontSize': '11',
        'report.simple.flagStyle.bold': 'true',
        'report.simple.flagStyle.italic': 'false',
        'report.simple.flagStyle.color': '#111111',
        'report.simple.tableHeaderStyle.fontSize': '10',
        'report.simple.tableHeaderStyle.bold': 'true',
        'report.simple.tableHeaderStyle.italic': 'false',
        'report.simple.tableHeaderStyle.color': '#1756AD',
        'report.simple.groupHeaderStyle.fontSize': '11',
        'report.simple.groupHeaderStyle.bold': 'true',
        'report.simple.groupHeaderStyle.italic': 'false',
        'report.simple.groupHeaderStyle.color': '#0F3E82',
        'report.simple.sectionHeaderStyle.fontSize': '10',
        'report.simple.sectionHeaderStyle.bold': 'true',
        'report.simple.sectionHeaderStyle.italic': 'false',
        'report.simple.sectionHeaderStyle.color': '#244C87',
        'report.simple.testNameStyle.fontSize': '11',
        'report.simple.testNameStyle.bold': 'true',
        'report.simple.testNameStyle.italic': 'false',
        'report.simple.testNameStyle.color': '#111111',
        'report.simple.highlightedParamStyle.fontFamily': 'Roboto',
        'report.simple.highlightedParamStyle.fontSize': '11',
        'report.simple.highlightedParamStyle.bold': 'true',
        'report.simple.highlightedParamStyle.italic': 'false',
        'report.simple.highlightedParamStyle.underline': 'false',
        'report.simple.highlightedParamStyle.color': '#111111',
        'report.simple.otherSignStyle.fontSize': '10',
        'report.simple.otherSignStyle.bold': 'true',
        'report.simple.otherSignStyle.italic': 'false',
        'report.simple.otherSignStyle.underline': 'false',
        'report.simple.otherSignStyle.color': '#111111',
        'report.simple.specimenStyle.fontSize': '9',
        'report.simple.specimenStyle.bold': 'false',
        'report.simple.specimenStyle.italic': 'true',
        'report.simple.specimenStyle.color': '#6e6e6e',
        'report.simple.referenceStyle.fontSize': '11',
        'report.simple.referenceStyle.bold': 'true',
        'report.simple.referenceStyle.italic': 'false',
        'report.simple.referenceStyle.color': '#111111',
        'report.simple.referenceStyle.align': 'right',
        'report.simple.methodStyle.fontSize': '8',
        'report.simple.methodStyle.bold': 'false',
        'report.simple.methodStyle.italic': 'true',
        'report.simple.methodStyle.color': '#777777',
        'report.simple.methodStyle.align': 'right',
        'report.simple.reportTitleStyle.fontSize': '11',
        'report.simple.reportTitleStyle.bold': 'true',
        'report.simple.reportTitleStyle.italic': 'false',
        'report.simple.reportTitleStyle.color': '#1756AD',
        'report.simple.reportTitleStyle.align': 'center',
        'report.simple.subtitleStyle.fontSize': '9',
        'report.simple.subtitleStyle.bold': 'false',
        'report.simple.subtitleStyle.italic': 'true',
        'report.simple.subtitleStyle.color': '#444444',
        'report.simple.subtitleStyle.align': 'center',
        'report.simple.footerStyle.fontSize': '9',
        'report.simple.footerStyle.bold': 'false',
        'report.simple.footerStyle.italic': 'false',
        'report.simple.footerStyle.color': '#111111',
        'report.simple.footerStyle.align': 'left',
        'report.simple.disclaimerStyle.fontSize': '9',
        'report.simple.disclaimerStyle.bold': 'false',
        'report.simple.disclaimerStyle.italic': 'false',
        'report.simple.disclaimerStyle.underline': 'false',
        'report.simple.disclaimerStyle.color': '#111111',
        'report.simple.disclaimerStyle.align': 'center',
        'report.simple.labSignStyle.fontSize': '10',
        'report.simple.labSignStyle.bold': 'true',
        'report.simple.labSignStyle.italic': 'false',
        'report.simple.labSignStyle.color': '#111111',
        'report.simple.labSignStyle.align': 'right',
        'report.simple.endReportStyle.fontSize': '10',
        'report.simple.endReportStyle.bold': 'true',
        'report.simple.endReportStyle.italic': 'false',
        'report.simple.endReportStyle.color': '#cc0000',
        'report.simple.endReportStyle.align': 'center'
      };
      Object.entries(defaults).forEach(([key, value]) => this.db.setSetting(key, value));
      this.db.setSetting(seedKey, 'DONE');
      this.ensurePatientHrLinesUseSettings();
    } catch {}
  }

  protected ensurePatientHrLinesUseSettings() {
    const migrationKey = 'report.simple.patientHrLinesMovedToHrConfig.v1';
    try {
      if (this.db.getSetting(migrationKey, '') === 'DONE') return;

      const current = String(this.db.getSetting('report.simple.hrLinesConfig', '') || '').trim();
      if (!current) {
        const cleanColor = (value: string, fallback: string) => /^#[0-9a-fA-F]{6}$/.test(String(value || '').trim()) ? String(value).trim() : fallback;
        const bool = (key: string, fallback: boolean) => {
          const raw = String(this.db.getSetting(key, fallback ? 'true' : 'false') || '').trim().toLowerCase();
          return raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on';
        };
        const lines: string[] = [];
        if (bool('report.simple.headerShowBottomRule', true)) {
          lines.push(`before-patient|0|0.7|${cleanColor(this.db.getSetting('report.simple.headerRuleColor', '#222222'), '#222222')}|2.1|0|100`);
        }
        if (bool('report.simple.patientBottomRule', true)) {
          lines.push(`after-patient|0|0.7|${cleanColor(this.db.getSetting('report.simple.patientRuleColor', '#222222'), '#222222')}|0|0|100`);
        }
        if (lines.length) this.db.setSetting('report.simple.hrLinesConfig', lines.join('\n'));
      }

      this.db.setSetting(migrationKey, 'DONE');
    } catch {}
  }


  protected layoutProfile: 'withBg' | 'noBg' = 'withBg';

  private isLayoutDualKey(suffix: string): boolean {
    const root = String(suffix || '').split('.')[0];
    const dualRoots = new Set([
      'pageSize', 'customWidthMm', 'customHeightMm', 'orientation',
      'marginTopMm', 'marginRightMm', 'marginBottomMm', 'marginLeftMm',
      'mainBodyMarginTopMm', 'mainBodyMarginBottomMm',
      'tableMarginTopMm', 'tableMarginBottomMm', 'tableMarginLeftMm', 'tableMarginRightMm',
      'tableSafetyMm', 'tablePaddingLeftMm', 'tablePaddingRightMm', 'tablePaddingTopMm', 'tablePaddingBottomMm',
      'headerFixedHeightMm', 'footerFixedHeightMm', 'headerLineGapMm', 'footerLineGapMm',
      'headerMarginTopMm', 'headerMarginBottomMm', 'footerMarginTopMm', 'footerMarginBottomMm', 'footerMarginLeftMm', 'footerMarginRightMm',
      'headerLogoEnabled', 'headerLogoPath', 'headerLogoWidthMm', 'headerLogoHeightMm', 'headerLogoPlacement', 'headerLogoOffsetXMm', 'headerLogoOffsetYMm',
      'institutionName', 'institutionSubText', 'institutionTextPlacement',
      'institutionNameOffsetXMm', 'institutionNameOffsetYMm', 'institutionSubTextOffsetXMm', 'institutionSubTextOffsetYMm',
      'headerTextAlignment', 'institutionNameStyle', 'institutionSubTextStyle',
      'addressText', 'addressPlacement', 'addressAlignment', 'addressStyle', 'addressLineGapMm',
      'addressOffsetXMm', 'addressOffsetYMm', 'addressMarginTopMm', 'addressMarginBottomMm',
      'footerText', 'footerTextAlignment', 'footerStyle', 'footerTextOffsetXMm', 'footerTextOffsetYMm', 'footerTextMarginTopMm', 'footerTextMarginBottomMm',
      'disclaimerPlacement', 'disclaimerText', 'disclaimerAlignment', 'disclaimerStyle', 'disclaimerBgColor', 'disclaimerWidthPct',
      'disclaimerOffsetXMm', 'disclaimerOffsetYMm', 'disclaimerMarginTopMm', 'disclaimerMarginBottomMm', 'disclaimerMarginLeftMm', 'disclaimerMarginRightMm',
      'disclaimerLineHeight', 'disclaimerCharacterSpacing',
      'footerDisclaimerWidthPct', 'footerPageNumberWidthPct', 'footerColumnGapMm', 'footerPageNumberAlignment'
    ]);
    return dualRoots.has(root);
  }

  protected reportSetting(key: string, fallback = ''): string {
    try {
      if (this.layoutProfile === 'noBg' && key.startsWith('report.simple.') && !key.startsWith('report.simple.noBg.')) {
        const suffix = key.slice('report.simple.'.length);
        if (this.isLayoutDualKey(suffix)) {
          const noBg = this.db.getSetting(`report.simple.noBg.${suffix}`, '');
          if (noBg !== '' && noBg != null) return String(noBg);
        }
      }
      return this.db.getSetting(key, fallback);
    } catch { return fallback; }
  }

  protected reportBool(key: string, fallback = false): boolean {
    const raw = String(this.reportSetting(key, fallback ? 'true' : 'false') || '').trim().toLowerCase();
    return raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on';
  }

  protected reportNumber(key: string, fallback: number, min?: number, max?: number): number {
    const n = Number(this.reportSetting(key, String(fallback)));
    let out = Number.isFinite(n) ? n : fallback;
    if (min !== undefined) out = Math.max(min, out);
    if (max !== undefined) out = Math.min(max, out);
    return out;
  }

  protected mmToPt(value: any, fallback = 0): number {
    const n = Number(value);
    return Number.isFinite(n) ? n * 2.8346456693 : fallback;
  }

  protected safeImagePath(value: any): string {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^data:image\//i.test(raw)) return raw;

    const resolvedFile = this.findReportImageFile(raw);
    if (!resolvedFile) return '';
    try {
      const ext = path.extname(resolvedFile).toLowerCase();
      const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
        : ext === '.png' ? 'image/png'
        : ext === '.webp' ? 'image/webp'
        : ext === '.gif' ? 'image/gif'
        : '';
      if (!mime) return '';
      return `data:${mime};base64,${fs.readFileSync(resolvedFile).toString('base64')}`;
    } catch {
      return '';
    }
  }

  /** Resolve a stored image path to a real file on this machine (portable across PCs). */
  protected findReportImageFile(value: any): string {
    const raw = String(value || '').trim();
    if (!raw || /^data:image\//i.test(raw)) return '';

    let filePath = raw.replace(/^file:\/\//i, '');
    try { filePath = decodeURIComponent(filePath); } catch {
      try { filePath = decodeURI(filePath); } catch { /* keep */ }
    }
    if (/^\/[a-zA-Z][:|]\//.test(filePath)) {
      filePath = filePath.replace(/^\/([a-zA-Z])\|/, '$1:').replace(/^\/([a-zA-Z]:)/, '$1');
    }
    if (process.platform === 'win32') filePath = filePath.replace(/\//g, path.sep);

    const baseName = path.basename(filePath);
    const baseLower = baseName.toLowerCase();
    const stem = baseName.replace(/-\d{10,}(\.[^.]+)?$/i, '').replace(/\.[^.]+$/i, '');
    const assetsDir = path.join(this.db.dataDir, 'report-assets');
    const candidates: string[] = [
      filePath,
      path.isAbsolute(filePath) ? filePath : path.join(process.cwd(), filePath),
      baseName ? path.join(assetsDir, baseName) : '',
      path.join(app.getPath('userData'), 'report-assets', baseName),
      path.join(this.db.dataDir, baseName),
      path.join(this.db.reportsDir, baseName),
      path.join(__dirname, '..', 'assets', 'images', baseName),
      path.join(__dirname, '..', '..', 'electron-main', 'assets', 'images', baseName)
    ];

    const pushMatchesFromDir = (dir: string, depth: number) => {
      if (!dir || depth < 0) return;
      try {
        if (!fs.existsSync(dir)) return;
        for (const name of fs.readdirSync(dir)) {
          const full = path.join(dir, name);
          let stat: fs.Stats;
          try { stat = fs.statSync(full); } catch { continue; }
          if (stat.isDirectory()) {
            if (depth > 0 && !/node_modules|\.git/i.test(name)) pushMatchesFromDir(full, depth - 1);
            continue;
          }
          const lower = name.toLowerCase();
          if (lower === baseLower) candidates.push(full);
          else if (stem && (lower.startsWith(`${stem.toLowerCase()}-`) || lower.startsWith(`${stem.toLowerCase()}.`))) candidates.push(full);
        }
      } catch { /* ignore */ }
    };

    pushMatchesFromDir(assetsDir, 1);
    pushMatchesFromDir(path.join(app.getPath('userData'), 'report-assets'), 1);
    pushMatchesFromDir(this.db.dataDir, 2);
    try {
      pushMatchesFromDir(app.getPath('desktop'), 1);
      pushMatchesFromDir(app.getPath('documents'), 1);
      pushMatchesFromDir(app.getPath('downloads'), 1);
      pushMatchesFromDir(app.getPath('pictures'), 1);
    } catch { /* some path APIs may fail */ }

    // Same folder as the stored path (file moved next to old location)
    try {
      const parent = path.dirname(filePath);
      if (parent && parent !== '.' && parent !== filePath) pushMatchesFromDir(parent, 0);
    } catch { /* ignore */ }

    const seen = new Set<string>();
    for (const candidate of candidates) {
      if (!candidate) continue;
      const key = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) continue;
        const ext = path.extname(candidate).toLowerCase();
        if (!['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) continue;
        return candidate;
      } catch { /* continue */ }
    }
    return '';
  }

  /** Persist repaired absolute paths into settings when a file was found under a new location. */
  protected repairStoredReportImagePath(settingKey: string, currentValue: string): string {
    const current = String(currentValue || '').trim();
    if (!current || /^data:image\//i.test(current)) return current;
    const found = this.findReportImageFile(current);
    if (!found) return current;
    if (path.resolve(found) === path.resolve(current)) return current;
    try {
      const assetsDir = path.join(this.db.dataDir, 'report-assets');
      fs.mkdirSync(assetsDir, { recursive: true });
      const dest = path.join(assetsDir, path.basename(found));
      if (path.resolve(dest) !== path.resolve(found)) {
        try { fs.copyFileSync(found, dest); } catch { /* keep found path */ }
      }
      const portable = fs.existsSync(dest) ? dest : found;
      this.db.setSetting(settingKey, portable);
      return portable;
    } catch {
      return found;
    }
  }

  protected repairSignatureImageSettings(): void {
    try {
      const assetsDir = path.join(this.db.dataDir, 'report-assets');
      fs.mkdirSync(assetsDir, { recursive: true });

      const pathExists = (value: string): boolean => {
        const raw = String(value || '').trim();
        if (!raw || /^data:image\//i.test(raw)) return !!raw;
        try { return fs.existsSync(raw) && fs.statSync(raw).isFile(); } catch { return false; }
      };

      const copyToAssets = (found: string): string => {
        if (!found) return '';
        try {
          const dest = path.join(assetsDir, path.basename(found));
          if (path.resolve(dest) !== path.resolve(found)) fs.copyFileSync(found, dest);
          return fs.existsSync(dest) ? dest : found;
        } catch {
          return found;
        }
      };

      // Only touch settings when the stored file is missing on this machine.
      const labPath = String(this.db.getSetting('report.simple.labSignImagePath', '') || '').trim();
      if (labPath && !pathExists(labPath)) {
        const repaired = this.repairStoredReportImagePath('report.simple.labSignImagePath', labPath);
        if (repaired && pathExists(repaired)) this.db.setSetting('report.simple.labSignImageEnabled', 'true');
      } else if (labPath && pathExists(labPath)) {
        this.db.setSetting('report.simple.labSignImageEnabled', 'true');
      }

      const otherPath = String(this.db.getSetting('report.simple.otherSignImagePath', '') || '').trim();
      if (otherPath && !pathExists(otherPath)) {
        const repaired = this.repairStoredReportImagePath('report.simple.otherSignImagePath', otherPath);
        if (repaired && pathExists(repaired)) this.db.setSetting('report.simple.otherSignImageEnabled', 'true');
      }

      const rawJson = String(this.db.getSetting('report.simple.signatureRowsJson', '[]') || '[]');
      let rows: any[] = [];
      try {
        const parsed = JSON.parse(rawJson);
        rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.signatures) ? parsed.signatures : [];
      } catch { rows = []; }
      if (!rows.length) return;

      let changed = false;
      rows = rows.map((row: any) => {
        if (!row || typeof row !== 'object') return row;
        const current = String(row.imagePath || row.signatureImagePath || '').trim();
        if (!current || pathExists(current)) return row;
        const found = this.findReportImageFile(current);
        if (!found) return row;
        const portable = copyToAssets(found);
        if (portable && portable !== current) {
          changed = true;
          return { ...row, imagePath: portable, imageEnabled: row.imageEnabled !== false };
        }
        return row;
      });

      if (changed) {
        this.db.setSetting('report.simple.signatureRowsJson', JSON.stringify(rows));
      }
    } catch { /* never block PDF for repair failures */ }
  }

  protected reportColor(key: string, fallback: string): string {
    const value = String(this.reportSetting(key, fallback) || fallback).trim();
    return /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
  }

  protected reportAlign(key: string, fallback: 'left'|'center'|'right' = 'left'): 'left'|'center'|'right' {
    const value = String(this.reportSetting(key, fallback) || fallback).toLowerCase();
    return value === 'center' || value === 'right' || value === 'left' ? value : fallback;
  }

  protected reportFont(value: any, fallback = 'Roboto'): string {
    const raw = String(value || fallback || 'Roboto').trim();
    const normalized = raw.toLowerCase().replace(/[\s_-]+/g, '');
    const aliases: Record<string, string> = {
      roboto: 'Roboto', helvetica: 'Roboto', arial: 'Roboto', calibri: 'Calibri', segoeui: 'Roboto', tahoma: 'Roboto', verdana: 'Roboto',
      inter: 'Inter', lato: 'Lato', notosans: 'NotoSans', noto: 'NotoSans', notoserif: 'NotoSerif',
      notosanstamil: 'NotoSansTamil', tamil: 'NotoSansTamil',
      notosansdevanagari: 'NotoSansDevanagari', devanagari: 'NotoSansDevanagari', hindi: 'NotoSansDevanagari', marathi: 'NotoSansDevanagari',
      notosansmalayalam: 'NotoSansMalayalam', malayalam: 'NotoSansMalayalam',
      notosanskannada: 'NotoSansKannada', kannada: 'NotoSansKannada',
      notosanstelugu: 'NotoSansTelugu', telugu: 'NotoSansTelugu',
      notosansbengali: 'NotoSansBengali', bengali: 'NotoSansBengali',
      notosanssymbols: 'NotoSansSymbols', symbols: 'NotoSansSymbols', arrow: 'NotoSansSymbols', arrows: 'NotoSansSymbols',
      notosanssymbols2: 'NotoSansSymbols2', symbols2: 'NotoSansSymbols2',
      poppins: 'Poppins', montserrat: 'Montserrat', opensans: 'OpenSans', nunito: 'NunitoSans', nunitosans: 'NunitoSans',
      sourcesans: 'SourceSans3', sourcesans3: 'SourceSans3', merriweather: 'Merriweather', librebaskerville: 'LibreBaskerville', baskerville: 'LibreBaskerville', lora: 'Lora'
    };
    const resolved = aliases[normalized] || this.defaultReportFont;
    return this.availableReportFonts.has(resolved) ? resolved : this.defaultReportFont;
  }

  protected reportDefaultFont(): string {
    const bodyFont = this.reportSetting('report.simple.bodyTextStyle.fontFamily', '');
    const defaultFont = this.reportSetting('report.simple.defaultFontFamily', 'Roboto');
    return this.reportFont(bodyFont || defaultFont || 'Roboto');
  }

  protected reportStyle(prefix: string, fallback: any = {}): any {
    const fontSize = this.reportNumber(`report.simple.${prefix}.fontSize`, Number(fallback.fontSize || 9), 4, 72);
    const bold = this.reportBool(`report.simple.${prefix}.bold`, fallback.bold === true);
    const italics = this.reportBool(`report.simple.${prefix}.italic`, fallback.italics === true);
    const color = this.reportColor(`report.simple.${prefix}.color`, String(fallback.color || '#111111'));
    const alignment = this.reportAlign(`report.simple.${prefix}.align`, fallback.alignment || 'left');
    const underline = this.reportBool(`report.simple.${prefix}.underline`, fallback.underline === true);
    const font = this.reportFont(this.reportSetting(`report.simple.${prefix}.fontFamily`, fallback.font || fallback.fontFamily || 'Roboto'));
    const out:any = { font, fontSize, bold, italics, color, alignment };
    if (underline) out.decoration = 'underline';
    return out;
  }

  protected htmlEntityDecode(value:any): string {
    return String(value || '')
      .replace(/&nbsp;/gi, '\u00A0')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(parseInt(dec, 10)));
  }

  protected htmlToPlainText(value:any): string {
    return this.htmlEntityDecode(String(value || '')
      .replace(/<br\b[^>]*>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|tr|table|ul|ol)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '• ')
      .replace(/<\/(li|td|th)>/gi, '  ')
      .replace(/<[^>]+>/g, ''))
      .split(/\r?\n/)
      .map(x => x.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }

  protected hasPrintableHtml(value:any): boolean {
    if (/<img\b[^>]*\bsrc\s*=\s*["']?data:image\//i.test(String(value || ''))) return true;
    return !!this.htmlToPlainText(value).trim();
  }

  protected htmlAttr(attrs:string, name:string): string {
    const re = new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
    const m = String(attrs || '').match(re);
    return m ? String(m[2] ?? m[3] ?? m[4] ?? '') : '';
  }

  protected htmlCssMap(attrs:string): Record<string,string> {
    const css:Record<string,string> = {};
    const style = this.htmlAttr(attrs, 'style');
    style.split(';').forEach(part => {
      const i = part.indexOf(':');
      if (i > -1) css[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
    });
    return css;
  }

  protected cssNumber(value:any): number | null {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw) return null;
    const n = parseFloat(raw.replace(/px|pt|em|rem|%|;/gi, '').trim());
    if (!Number.isFinite(n)) return null;
    if (raw.includes('em') || raw.includes('rem')) return n * 12;
    return n;
  }

  protected cssMmToPt(value:any, fallback = 0): number {
    const raw = String(value || '').trim().toLowerCase();
    const n = parseFloat(raw.replace(/px|pt|mm|cm|in|;/gi, '').trim());
    if (!Number.isFinite(n)) return fallback;
    if (raw.includes('mm')) return this.mmToPt(n, fallback);
    if (raw.includes('cm')) return this.mmToPt(n * 10, fallback);
    if (raw.includes('in')) return n * 72;
    if (raw.includes('px')) return n * 0.75;
    return n;
  }

  protected normalizePdfColor(value:any): string | undefined {
    const raw = String(value || '').trim();
    if (!raw || /^(inherit|initial|unset|transparent|none)$/i.test(raw)) return undefined;
    const named:Record<string,string> = {
      black:'#000000', white:'#ffffff', red:'#ff0000', green:'#008000', blue:'#0000ff', yellow:'#ffff00',
      gray:'#808080', grey:'#808080', orange:'#ffa500', purple:'#800080', pink:'#ffc0cb', brown:'#a52a2a',
      navy:'#000080', maroon:'#800000', teal:'#008080', cyan:'#00ffff', magenta:'#ff00ff', lime:'#00ff00'
    };
    const lower = raw.toLowerCase();
    if (named[lower]) return named[lower];
    if (/^#[0-9a-f]{3}$/i.test(raw)) return '#' + raw.slice(1).split('').map(c => c + c).join('').toLowerCase();
    if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toLowerCase();
    const rgb = raw.match(/rgba?\s*\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (rgb) {
      const alpha = rgb[4] === undefined ? 1 : Math.max(0, Math.min(1, parseFloat(rgb[4])));
      if (alpha <= 0.02) return undefined;
      const toHex = (x:string) => Math.max(0, Math.min(255, Math.round(parseFloat(x)))).toString(16).padStart(2, '0');
      return `#${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`;
    }
    return /^#[0-9a-f]+$/i.test(raw) ? raw : undefined;
  }

  protected cssLetterSpacing(value:any, fontSize:number): number | undefined {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw || raw === 'normal') return undefined;
    const n = parseFloat(raw.replace(/px|pt|em|rem|;/gi, '').trim());
    if (!Number.isFinite(n)) return undefined;
    if (raw.includes('em') || raw.includes('rem')) return n * Math.max(1, fontSize || 10);
    if (raw.includes('px')) return n * 0.75;
    if (raw.includes('pt')) return n;
    return n * 0.75;
  }

  protected cssLineHeight(value:any, fontSize:number): number | undefined {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw) return undefined;
    // `normal` (Word's "Single", the browser default) is the font's own line height, which is pdfmake's 1.
    if (raw === 'normal') return 1;
    const n = parseFloat(raw.replace(/px|pt|em|rem|%;/gi, '').trim());
    if (!Number.isFinite(n) || n <= 0) return undefined;
    if (raw.includes('%')) return n / 100;
    if (raw.includes('em') || raw.includes('rem')) return n;
    if (raw.includes('px') || raw.includes('pt')) return n / Math.max(1, fontSize || 12);
    return n;
  }

  protected htmlStyleFromAttrs(attrs:string, baseStyle:any = {}): any {
    const out:any = {};
    const css = this.htmlCssMap(attrs);
    const align = this.htmlAttr(attrs, 'align');
    const legacyColor = this.htmlAttr(attrs, 'color');
    const legacyBg = this.htmlAttr(attrs, 'bgcolor');
    const legacySize = this.htmlAttr(attrs, 'size');
    const face = this.htmlAttr(attrs, 'face') || css['font-family'];
    const className = this.htmlAttr(attrs, 'class');
    const color = this.normalizePdfColor(css['color'] || legacyColor);
    const bg = this.normalizePdfColor(css['background-color'] || css['background'] || legacyBg);
    let textAlign = css['text-align'] || align;
    if (!textAlign && /\bql-align-(center|right|justify)\b/i.test(className)) {
      textAlign = className.match(/\bql-align-(center|right|justify)\b/i)?.[1] || '';
    }
    let fontSize = this.cssNumber(css['font-size']);
    // Interpretations saved by the old Masters editor carry print points labelled px (12px printed at 12pt).
    // The narrative editor always saves pt, so px is read as-is and older text keeps its printed size.
    if (!fontSize && legacySize) {
      const legacy = parseInt(String(legacySize).replace(/[+\s]/g, ''), 10);
      const legacyMap:Record<number, number> = { 1:8, 2:10, 3:12, 4:14, 5:18, 6:24, 7:32 };
      if (Number.isFinite(legacy)) fontSize = legacyMap[Math.max(1, Math.min(7, legacy))] || null;
    }
    if (!fontSize && /\bql-size-small\b/i.test(className)) fontSize = Math.max(6, Number(baseStyle.fontSize || 9) - 2);
    if (!fontSize && /\bql-size-large\b/i.test(className)) fontSize = Number(baseStyle.fontSize || 9) + 3;
    if (!fontSize && /\bql-size-huge\b/i.test(className)) fontSize = Number(baseStyle.fontSize || 9) + 7;
    const fontWeight = String(css['font-weight'] || '').toLowerCase();
    const fontStyle = String(css['font-style'] || '').toLowerCase();
    const textDecoration = String(css['text-decoration-line'] || css['text-decoration'] || '').toLowerCase();
    if (color) out.color = color;
    if (bg) out.background = bg;
    if (['left','center','right','justify'].includes(String(textAlign || '').toLowerCase())) out.alignment = String(textAlign).toLowerCase();
    if (fontSize && fontSize >= 4 && fontSize <= 72) out.fontSize = fontSize;
    if (fontWeight === 'bold' || parseInt(fontWeight, 10) >= 600) out.bold = true;
    else if (fontWeight === 'normal' || fontWeight === '400') out.bold = false;
    if (fontStyle === 'italic' || fontStyle === 'oblique') out.italics = true;
    else if (fontStyle === 'normal') out.italics = false;
    if (textDecoration.includes('underline')) out.decoration = 'underline';
    if (textDecoration.includes('line-through')) out.decoration = 'lineThrough';
    if (face) out.font = this.narrativeFont(String(face).split(',')[0].replace(/["']/g, '').trim());
    const indentMatch = className.match(/\bql-indent-(\d+)\b/i);
    const sides = cssMarginSides(css);
    const paddingLeft = this.cssMmToPt(css['padding-left'] || sides.left || css['text-indent'], NaN);
    const indent = indentMatch ? Math.min(60, Math.max(0, parseInt(indentMatch[1], 10) * 18)) : (Number.isFinite(paddingLeft) ? paddingLeft : undefined);
    if (indent !== undefined) out._marginLeft = indent;
    const clampPad = (n: number) => Math.max(0, Math.min(72, n));
    const marginTop = this.cssMmToPt(sides.top, NaN);
    if (Number.isFinite(marginTop)) out._marginTop = clampPad(marginTop);
    const marginBottom = this.cssMmToPt(sides.bottom, NaN);
    if (Number.isFinite(marginBottom)) out._marginBottom = clampPad(marginBottom);
    const resolvedFontSize = Number(out.fontSize || baseStyle.fontSize || 10);
    const lineHeight = this.cssLineHeight(css['line-height'], resolvedFontSize);
    if (lineHeight) out.lineHeight = lineHeight;
    const letterSpacing = this.cssLetterSpacing(css['letter-spacing'], resolvedFontSize);
    if (letterSpacing !== undefined) out.characterSpacing = letterSpacing;
    return { ...baseStyle, ...out };
  }

  protected richTextFromHtml(html:any, baseStyle:any): any[] {
    const input = collapseNarrativeHtmlTextWhitespace(String(html || '')).replace(/<br\b[^>]*>/gi, '<br>');
    const parts = input.match(/<[^>]+>|[^<]+/g) || [];
    const stack:any[] = [{ ...baseStyle }];
    const out:any[] = [];
    const current = () => stack[stack.length - 1] || baseStyle;
    const pushText = (text:string, style:any) => {
      const decoded = this.htmlEntityDecode(text).replace(/\r/g, '');
      if (!decoded) return;
      if (style?.preserveLeadingSpaces) {
        const chunks = decoded.split('\n');
        chunks.forEach((chunk, idx) => {
          if (chunk) {
            const run:any = { text: chunk.replace(/\t/g, '    '), ...style };
            if (style.bold === false) delete run.bold;
            if (style.italics === false) delete run.italics;
            out.push(run);
          }
          if (idx < chunks.length - 1) out.push({ text:'\n', ...style });
        });
        return;
      }
      const normalized = decoded.replace(/[ \t\n\f]+/g, ' ');
      if (!normalized.replace(/\u00A0/g, ' ').trim() && !/\u00A0/.test(normalized)) {
        // A lone space between differently formatted words (`<b>a.</b> <u>b</u>`) is a real word gap, as in the
        // browser. Skip it only at the start of a line or after another space.
        const prevText = String(out[out.length - 1]?.text ?? '');
        if (!out.length || /[\s\n]$/.test(prevText)) return;
        const gap:any = { text: ' ', ...style };
        if (style.bold === false) delete gap.bold;
        if (style.italics === false) delete gap.italics;
        out.push(gap);
        return;
      }
      const run:any = { text: normalized, ...style };
      if (style.bold === false) delete run.bold;
      if (style.italics === false) delete run.italics;
      out.push(run);
    };
    for (const part of parts) {
      if (!part.startsWith('<')) { pushText(part, current()); continue; }
      const tagMatch = part.match(/^<\s*(\/)?\s*([a-z0-9]+)([^>]*)>/i);
      if (!tagMatch) continue;
      const closing = !!tagMatch[1];
      const tag = String(tagMatch[2] || '').toLowerCase();
      const attrs = String(tagMatch[3] || '');
      const selfClose = /\/\s*>$/.test(part) || ['br','hr','img','input','meta','link'].includes(tag);
      if (closing) { if (stack.length > 1) stack.pop(); continue; }
      if (tag === 'br') { out.push({ text:'\n', ...current() }); continue; }
      let next:any = { ...current(), ...this.htmlStyleFromAttrs(attrs, current()) };
      if (tag === 'b' || tag === 'strong') next.bold = true;
      if (tag === 'i' || tag === 'em') next.italics = true;
      if (tag === 'u' || tag === 'ins') next.decoration = 'underline';
      if (tag === 's' || tag === 'strike' || tag === 'del') next.decoration = 'lineThrough';
      if (tag === 'mark' && !next.background) next.background = '#fff59d';
      if (tag === 'a') { next.decoration = next.decoration || 'underline'; if (!next.color) next.color = '#1d4ed8'; }
      if (tag === 'blockquote') { next.italics = true; next._marginLeft = Number(next._marginLeft || 0) + 16; }
      if (tag === 'pre') { next.preserveLeadingSpaces = true; }
      if (tag === 'sup') { next.sup = true; next.fontSize = Math.max(5, Number(next.fontSize || baseStyle.fontSize || 9) - 2); }
      if (tag === 'sub') { next.sub = true; next.fontSize = Math.max(5, Number(next.fontSize || baseStyle.fontSize || 9) - 2); }
      if (/^h[1-6]$/.test(tag)) {
        // Default heading look, unless the heading carries its own weight/size (Word heading styles do).
        const css = this.htmlCssMap(attrs);
        if (!css['font-weight']) next.bold = true;
        if (!css['font-size']) next.fontSize = Math.max(Number(baseStyle.fontSize || 9) + (tag === 'h1' ? 6 : tag === 'h2' ? 5 : tag === 'h3' ? 4 : 3), Number(next.fontSize || 0));
      }
      if (!selfClose) stack.push(next);
    }
    const merged:any[] = [];
    for (const [idx, node] of out.entries()) {
      if (!node.text) continue;
      if (node.text === ' ' && (idx === out.length - 1 || String(out[idx + 1]?.text ?? '').startsWith('\n'))) continue;
      const clean = { ...node };
      delete clean._marginLeft;
      delete clean._marginTop;
      delete clean._marginBottom;
      const prev = merged[merged.length - 1];
      const a = { ...prev }; const b = { ...clean }; delete a.text; delete b.text;
      if (prev && JSON.stringify(a) === JSON.stringify(b)) prev.text += clean.text;
      else merged.push(clean);
    }
    return merged.length ? merged : [{ text:this.htmlToPlainText(html), ...baseStyle }];
  }

  protected blockStyleFromHtml(blockHtml:string, baseStyle:any): any {
    const open = String(blockHtml || '').match(/^\s*<\s*[a-z0-9]+([^>]*)>/i);
    return open ? this.htmlStyleFromAttrs(open[1] || '', baseStyle) : baseStyle;
  }

  protected blockMargin(style:any, fallback:[number,number,number,number] = [0,1,0,1]): [number,number,number,number] {
    const left = Number(style?._marginLeft || 0) || fallback[0];
    const top = style?._marginTop != null && Number.isFinite(Number(style._marginTop)) ? Number(style._marginTop) : fallback[1];
    const bottom = style?._marginBottom != null && Number.isFinite(Number(style._marginBottom)) ? Number(style._marginBottom) : fallback[3];
    return [left, top, fallback[2], bottom];
  }

  protected stripOuterTag(html:string): string {
    return String(html || '').replace(/^\s*<\s*[a-z0-9]+[^>]*>/i, '').replace(/<\/\s*[a-z0-9]+\s*>\s*$/i, '');
  }

  protected flattenNarrativePlainHtml(html:string): string {
    return flattenNarrativePlainHtml(html);
  }

  protected headingBlockStyle(chunk:string, baseStyle:any): any {
    const tag = String(chunk.match(/^\s*<(h[1-6]|blockquote|pre)\b/i)?.[1] || '').toLowerCase();
    const style:any = { ...this.blockStyleFromHtml(chunk, baseStyle) };
    const delta = headingFontDelta(tag);
    if (delta) {
      const open = String(chunk.match(/^\s*<h[1-6]\b([^>]*)>/i)?.[1] || '');
      const css = this.htmlCssMap(open);
      if (!css['font-weight']) style.bold = true;
      if (!css['font-size']) style.fontSize = Math.max(Number(baseStyle.fontSize || 9) + delta, Number(style.fontSize || 0));
    }
    if (tag === 'blockquote') style.italics = true;
    return style;
  }

  protected narrativeBlankLine(style:any): any {
    const fontSize = Math.max(8, Number(style?.fontSize || 10));
    return {
      text: ' ',
      fontSize,
      lineHeight: Number(style?.lineHeight || 1.15) || 1.15,
      margin: [0, 0, 0, 0]
    };
  }

  protected narrativePlainLineNodes(rich: any[], style: any): any[] {
    const lines: any[][] = [[]];
    for (const run of rich || []) {
      const parts = String(run?.text ?? '').split('\n');
      parts.forEach((part, idx) => {
        if (idx) lines.push([]);
        if (part) lines[lines.length - 1].push({ ...run, text: part });
      });
    }
    const printableLines: any[][] = [];
    const blanksBefore: number[] = [];
    let pendingBlanks = 0;
    for (const line of lines) {
      const printable = line.some((run) => String(run?.text || '').replace(/\u00A0/g, ' ').trim());
      if (!printable) {
        if (printableLines.length) pendingBlanks += 1;
        continue;
      }
      printableLines.push(line);
      blanksBefore.push(pendingBlanks);
      pendingBlanks = 0;
    }
    const nodes: any[] = [];
    const fontSize = Math.max(8, Number(style?.fontSize || 10));
    const lineHeight = Number(style?.lineHeight || 1.15) || 1.15;
    const lineBoxPad = Math.max(0, fontSize * (lineHeight - 1));
    const left = Number(style?._marginLeft || 0) || 0;
    const paraTop = style?._marginTop != null && Number.isFinite(Number(style._marginTop)) ? Number(style._marginTop) : 0;
    const paraBottom = style?._marginBottom != null && Number.isFinite(Number(style._marginBottom)) ? Number(style._marginBottom) : 0;
    printableLines.forEach((line, i) => {
      for (let n = 0; n < (blanksBefore[i] || 0); n++) nodes.push(this.narrativeBlankLine(style));
      const wrapper: any = { ...style };
      delete wrapper._marginLeft;
      delete wrapper._marginTop;
      delete wrapper._marginBottom;
      if (line.some((run) => run.bold === true)) delete wrapper.bold;
      if (line.some((run) => run.italics === true)) delete wrapper.italics;
      wrapper.lineHeight = lineHeight;
      const top = i === 0 ? paraTop : 0;
      const bottom = (i === printableLines.length - 1 ? paraBottom : 0) + lineBoxPad;
      wrapper.margin = [left, top, 0, bottom];
      nodes.push({ text: line, ...wrapper });
    });
    for (let n = 0; n < pendingBlanks; n++) nodes.push(this.narrativeBlankLine(style));
    return nodes;
  }

  protected narrativeCellText(cell: any): string {
    if (typeof cell?.text === 'string') return cell.text;
    if (Array.isArray(cell?.text)) return cell.text.map((run: any) => String(run?.text || '')).join('');
    if (Array.isArray(cell?.stack)) return cell.stack.map((node: any) => this.narrativeCellText(node)).join(' ');
    return '';
  }

  /** Width tables may use: page content width, or the enclosing table cell while building nested content. */
  protected narrativeWidthStack: number[] = [];

  protected narrativeAvailableWidthPt(): number {
    const top = this.narrativeWidthStack[this.narrativeWidthStack.length - 1];
    return Number.isFinite(top) && top > 0 ? top : this.reportPageContentWidthPt();
  }

  /** Cell width in pt from CSS width (pt/cm/mm/in/px) or the legacy width attribute (px). Percent widths are ignored. */
  protected narrativeCellWidthPt(attrs: string): number | null {
    const css = this.htmlCssMap(attrs);
    const raw = String(css['width'] || '').trim().toLowerCase();
    if (raw && !raw.includes('%') && raw !== 'auto') {
      const pt = this.cssMmToPt(raw, NaN);
      if (Number.isFinite(pt) && pt > 0) return pt;
    }
    const attr = String(this.htmlAttr(attrs, 'width') || '').trim();
    if (attr && !attr.includes('%')) {
      const px = parseFloat(attr);
      if (Number.isFinite(px) && px > 0) return px * 0.75;
    }
    return null;
  }

  protected parseInterpretationTables(html:string, baseStyle:any, opts: { centered?: boolean } = {}): any[] {
    const tables:any[] = [];
    const tableLineHeight = Number(baseStyle.lineHeight || 1.15) || 1.15;
    const tableStyle = { ...baseStyle, lineHeight: tableLineHeight };
    const cellPadX = 6;
    const cellPadY = 4.5;
    const cellMargin:[number,number,number,number] = [0, 0, 0, 0];
    const tableRegex = /<table([^>]*)>[\s\S]*?<\/table>/gi;
    let match:RegExpExecArray | null;
    while ((match = tableRegex.exec(String(html || '')))) {
      const tableHtml = match[0];
      const tableAttrs = match[1] || '';
      const tableCss = this.htmlCssMap(tableAttrs);
      let borderMode = (this.htmlAttr(tableAttrs, 'data-border-mode') || (/border\s*:\s*(0|none)/i.test(tableCss['border'] || '') ? 'none' : 'full')).toLowerCase();
      type RawCell = { isHeader: boolean; attrs: string; html: string; css: Record<string, string>; widthPt: number | null; colspan: number; pad: number[] };
      const rawRows: Array<{ attrs: string; cells: RawCell[] }> = [];
      const trRegex = /<tr([^>]*)>[\s\S]*?<\/tr>/gi;
      let trMatch:RegExpExecArray | null;
      while ((trMatch = trRegex.exec(tableHtml))) {
        const cells: RawCell[] = [];
        const cellRegex = /<(td|th)([^>]*)>([\s\S]*?)<\/\1>/gi;
        let cellMatch:RegExpExecArray | null;
        while ((cellMatch = cellRegex.exec(trMatch[0]))) {
          const attrs = cellMatch[2] || '';
          const css = this.htmlCssMap(attrs);
          const colspan = Math.max(1, parseInt(this.htmlAttr(attrs, 'colspan') || '1', 10) || 1);
          const pad = cssPaddingSides(css).map((side) => (side ? this.cssMmToPt(side, NaN) : NaN));
          cells.push({ isHeader: String(cellMatch[1]).toLowerCase() === 'th', attrs, html: cellMatch[3], css, widthPt: this.narrativeCellWidthPt(attrs), colspan, pad });
        }
        if (cells.length) rawRows.push({ attrs: trMatch[1] || '', cells });
      }
      if (!rawRows.length) continue;
      const maxCols = Math.max(...rawRows.map(r => r.cells.reduce((sum, c) => sum + c.colspan, 0)));
      const isEditorTable = /\bnarrative-table\b/i.test(this.htmlAttr(tableAttrs, 'class'));
      // Word's borderless (layout) tables: border="0" on the table and no border styles on any cell.
      if (!isEditorTable && !this.htmlAttr(tableAttrs, 'data-border-mode') && String(this.htmlAttr(tableAttrs, 'border')).trim() === '0'
        && rawRows.every((r) => r.cells.every((c) => cssBorderSides(c.css) === null))) borderMode = 'none';
      const declared = isEditorTable ? null : declaredTableColumnWidthsPt(rawRows.map((r) => r.cells), maxCols);
      const widthRow = declared ? rawRows.find((r) => r.cells.length === maxCols && r.cells.every((c) => c.colspan === 1 && Number(c.widthPt) > 0)) : undefined;
      const hasCellPadding = !isEditorTable && rawRows.some((r) => r.cells.some((c) => c.pad.some((n) => Number.isFinite(n))));
      const finitePad = (n: number, fallback: number) => (Number.isFinite(n) ? Math.max(0, Math.min(36, n)) : fallback);
      const padLeft = Array.from({ length: maxCols }, (_, i) => (hasCellPadding ? finitePad(widthRow?.cells[i]?.pad[3] ?? rawRows[0].cells[i]?.pad[3] ?? NaN, cellPadX) : cellPadX));
      const padRight = Array.from({ length: maxCols }, (_, i) => (hasCellPadding ? finitePad(widthRow?.cells[i]?.pad[1] ?? rawRows[0].cells[i]?.pad[1] ?? NaN, cellPadX) : cellPadX));
      const padTop = rawRows.map((r) => (hasCellPadding ? Math.max(...r.cells.map((c) => finitePad(c.pad[0], cellPadY))) : cellPadY));
      const padBottom = rawRows.map((r) => (hasCellPadding ? Math.max(...r.cells.map((c) => finitePad(c.pad[2], cellPadY))) : cellPadY));
      const lineWidth = borderMode === 'none' ? 0 : borderMode === 'outer' ? 0.7 : 0.5;
      const minContent = Array.from({ length: maxCols }, () => 0);
      if (declared) {
        const fontSize = Number(tableStyle.fontSize || 10);
        for (const r of rawRows) {
          let c = 0;
          for (const cell of r.cells) {
            if (cell.colspan === 1 && c < maxCols) {
              const bold = cell.isHeader || /<(b|strong|h[1-6])\b|font-weight\s*:\s*(bold|[6-9]00)/i.test(cell.html);
              minContent[c] = Math.max(minContent[c], longestWordWidthPt(this.htmlToPlainText(cell.html), fontSize, bold));
            }
            c += cell.colspan;
          }
        }
      }
      const fitted = declared ? fitDeclaredTableWidths(declared, padLeft.map((l, i) => l + padRight[i]), this.narrativeAvailableWidthPt(), lineWidth, minContent) : null;

      // Word sets borders per cell (layout tables have none, some cells only a bottom line). Follow them when declared.
      const explicitBorderMode = !!this.htmlAttr(tableAttrs, 'data-border-mode') || isEditorTable;
      const cellBorders = explicitBorderMode ? null : rawRows.map((r) => r.cells.map((c) => cssBorderSides(c.css)));
      const useCellBorders = !!cellBorders && cellBorders.some((r) => r.some((b) => b !== null));
      const rows:any[] = [];
      for (const [rowIndex, raw] of rawRows.entries()) {
        const rowStyle = this.htmlStyleFromAttrs(raw.attrs, tableStyle);
        const cells:any[] = [];
        let col = 0;
        for (const [cellIndex, cell] of raw.cells.entries()) {
          const cellStyle = this.htmlStyleFromAttrs(cell.attrs, { ...tableStyle, ...rowStyle });
          const runStyle = { ...cellStyle, bold: cell.isHeader ? true : cellStyle.bold };
          delete runStyle.background;
          const span = Math.min(cell.colspan, Math.max(1, maxCols - col));
          if (fitted) {
            let inner = 0;
            for (let k = col; k < col + span; k++) inner += fitted.widths[k] + (k > col ? padLeft[k] + padRight[k - 1] + lineWidth : 0);
            this.narrativeWidthStack.push(inner);
          }
          let content: any[];
          try { content = this.buildInterpretationContentNodes(cell.html, runStyle); }
          finally { if (fitted) this.narrativeWidthStack.pop(); }
          const node: any = {
            stack: content.length ? content : [{ text: ' ', ...runStyle }],
            margin: cellMargin,
            alignment: cellStyle.alignment || rowStyle.alignment || tableStyle.alignment || 'left',
            fillColor: cellStyle.background || rowStyle.background || undefined,
          };
          if (span > 1) node.colSpan = span;
          if (useCellBorders) {
            node.border = cellBorders![rowIndex][cellIndex] || [true, true, true, true];
            const color = cssBorderColor(cell.css);
            if (color) node.borderColor = [color, color, color, color];
          }
          cells.push(node);
          for (let k = 1; k < span; k++) cells.push({});
          col += span;
        }
        // A row taller than the page must be allowed to split, or pdfmake drops it.
        if (cells.length && this.narrativeHeightEstimatePt(cells, this.narrativeAvailableWidthPt() / maxCols) > 200) cells[0].breakableRow = true;
        if (cells.length) rows.push(cells);
      }
      if (rows.length) {
        rows.forEach(r => { while (r.length < maxCols) r.push({ text:' ', ...tableStyle, margin:cellMargin }); });
        // Tables made in the editor (old or new) show equal columns there, so print them equal.
        const equalColumns = isEditorTable || !!this.htmlAttr(tableAttrs, 'data-border-mode');
        const maxChars = Array.from({ length: maxCols }, (_, i) => Math.max(0, ...rows.map((row) => this.narrativeCellText(row[i]).replace(/\s+/g, ' ').trim().length)));
        const cellPad = {
          paddingLeft: (i:number) => padLeft[i] ?? cellPadX,
          paddingRight: (i:number) => padRight[i] ?? cellPadX,
          paddingTop: (i:number) => padTop[i] ?? cellPadY,
          paddingBottom: (i:number) => padBottom[i] ?? cellPadY,
        };
        const layout = borderMode === 'none' ? { ...cellPad, hLineWidth: () => 0, vLineWidth: () => 0 } : {
          hLineWidth: (i:number, node:any) => borderMode === 'outer' ? (i === 0 || i === node.table.body.length ? 0.7 : 0) : 0.5,
          vLineWidth: (i:number, node:any) => borderMode === 'outer' ? (i === 0 || i === node.table.widths.length ? 0.7 : 0) : 0.5,
          hLineColor: () => '#94a3b8',
          vLineColor: () => '#94a3b8',
          ...cellPad,
        };
        const tableNode:any = { table:{ headerRows: rows.length > 1 && !rows[0][0]?.breakableRow ? 1 : 0, dontBreakRows: true, keepWithHeaderRows: rows.length > 1 && !rows[0][0]?.breakableRow && !rows[1][0]?.breakableRow ? 1 : 0, widths: fitted ? fitted.widths : equalColumns ? Array(maxCols).fill('*') : narrativeTableColumnWidths(maxCols, maxChars), body:rows }, layout, margin:[0,2,0,3] };
        const width = String(tableCss['width'] || '').trim();
        const margin = String(tableCss['margin'] || '').toLowerCase();
        const tableAlignAttr = String(this.htmlAttr(tableAttrs, 'align') || '').toLowerCase();
        const align = margin.includes('auto') && margin.includes('0 8px auto') ? 'right'
          : (margin.includes('auto') || tableAlignAttr === 'center' || opts.centered ? 'center' : tableAlignAttr === 'right' ? 'right' : 'left');
        if (fitted) {
          // Word gave exact column widths: keep them, and centre/right-align the narrower table like Word does.
          const room = this.narrativeAvailableWidthPt();
          const slack = room - fitted.totalPt;
          if (slack > 1 && align === 'center') { tables.push({ columns:[{ width:'*', text:'' }, { width:fitted.totalPt, stack:[tableNode] }, { width:'*', text:'' }], columnGap:0 }); continue; }
          if (slack > 1 && align === 'right') { tables.push({ columns:[{ width:'*', text:'' }, { width:fitted.totalPt, stack:[tableNode] }], columnGap:0 }); continue; }
          tables.push(tableNode);
          continue;
        }
        if (width && width !== 'auto' && width !== '100%') {
          const spacer = width.endsWith('%') ? Math.max(0, Math.min(100, parseFloat(width))) : 100;
          if (spacer > 0 && spacer < 100) {
            const side = (100 - spacer) / 2;
            if (align === 'center') { tables.push({ columns:[{ width:`${side}%`, text:'' }, { width:`${spacer}%`, stack:[tableNode] }, { width:`${side}%`, text:'' }], columnGap:0 }); continue; }
            if (align === 'right') { tables.push({ columns:[{ width:`${100 - spacer}%`, text:'' }, { width:`${spacer}%`, stack:[tableNode] }], columnGap:0 }); continue; }
          }
        }
        tables.push(tableNode);
      }
    }
    return tables;
  }

  protected parseInterpretationList(listHtml:string, baseStyle:any, depth = 1): any[] {
    const open = String(listHtml || '').match(/<(ul|ol)([^>]*)>/i);
    const tag = String(open?.[1] || 'ul').toLowerCase();
    const attrs = open?.[2] || '';
    const css = this.htmlCssMap(attrs);
    const typeAttr = this.htmlAttr(attrs, 'type');
    const styleToken = `${css['list-style-type'] || ''} ${css['list-style'] || ''}`.toLowerCase();
    const kind = /upper-roman/.test(styleToken) || typeAttr === 'I' ? 'upper-roman'
      : /lower-roman/.test(styleToken) || typeAttr === 'i' ? 'lower-roman'
      : /upper-alpha|upper-latin/.test(styleToken) || typeAttr === 'A' ? 'upper-alpha'
      : /lower-alpha|lower-latin/.test(styleToken) || typeAttr === 'a' ? 'lower-alpha'
      : /circle/.test(styleToken) ? 'circle'
      : /square/.test(styleToken) ? 'square'
      : tag === 'ul' || /disc/.test(styleToken) ? 'disc'
      : 'decimal';
    const startRaw = parseInt(this.htmlAttr(attrs, 'start') || '1', 10);
    const start = Number.isFinite(startRaw) && startRaw > 0 ? startRaw : 1;
    const listStyle = this.blockStyleFromHtml(listHtml, baseStyle);
    const firstLiInner = String(listHtml.match(/<li[^>]*>([\s\S]*?)<\/li>/i)?.[1] || '');
    const sampleRun = this.richTextFromHtml(this.flattenNarrativePlainHtml(firstLiInner), listStyle).find((run: any) => String(run?.text || '').replace(/\s+/g, ''));
    const fontSize = Math.max(8, Number(sampleRun?.fontSize || listStyle.fontSize || baseStyle.fontSize || 12));
    const lineHeight = Number(sampleRun?.lineHeight || listStyle.lineHeight || baseStyle.lineHeight || 1.15) || 1.15;
    const indent = 18;
    const lineBoxPad = Math.max(0, fontSize * (lineHeight - 1));
    const itemStyle: any = {
      ...listStyle,
      font: sampleRun?.font || listStyle.font,
      fontSize,
      lineHeight,
    };
    const nodes:any[] = [];
    const nestedIndent = indent * depth;
    const shifted = (node: any, left: number) => {
      const margin = Array.isArray(node?.margin) ? node.margin : [0, 0, 0, 0];
      return { ...node, margin: [Number(margin[0] || 0) + left, margin[1] || 0, margin[2] || 0, margin[3] || 0] };
    };
    let index = 0;
    for (const item of splitListItems(listHtml)) {
      // Chrome's indent command puts a nested list directly inside the parent list.
      if (item.kind === 'list') {
        nodes.push(...this.parseInterpretationList(item.html, baseStyle, depth + 1));
        continue;
      }
      const liStyle = { ...itemStyle, ...this.htmlStyleFromAttrs(item.attrs, itemStyle), lineHeight };
      const marker = { text: this.listMarkerText(kind, start + index), ...liStyle, bold: liStyle.bold === true };
      index++;
      let marked = false;
      const pushText = (html: string) => {
        const lineNodes = this.narrativePlainLineNodes(this.richTextFromHtml(this.flattenNarrativePlainHtml(html), liStyle), liStyle);
        for (const node of lineNodes) {
          const body = Array.isArray(node.text) ? node.text : [{ text: String(node.text || ' '), ...liStyle }];
          nodes.push({ ...node, ...liStyle, text: marked ? body : [marker, ...body], margin: [nestedIndent, 0, 0, lineBoxPad] });
          marked = true;
        }
      };
      for (const part of splitListItemParts(item.html)) {
        if (part.kind === 'html') {
          if (this.hasPrintableHtml(part.html)) pushText(part.html);
          continue;
        }
        if (!marked) {
          nodes.push({ text: [marker, { text: ' ', ...liStyle }], ...liStyle, margin: [nestedIndent, 0, 0, lineBoxPad] });
          marked = true;
        }
        if (part.kind === 'list') {
          nodes.push(...this.parseInterpretationList(part.html, baseStyle, depth + 1));
          continue;
        }
        this.narrativeWidthStack.push(Math.max(60, this.narrativeAvailableWidthPt() - nestedIndent));
        try {
          const inner = part.kind === 'table' ? this.parseInterpretationTables(part.html, baseStyle) : this.narrativeImageRowNodes([part.html], baseStyle);
          nodes.push(...inner.map((node: any) => shifted(node, nestedIndent)));
        } finally { this.narrativeWidthStack.pop(); }
      }
      if (!marked) nodes.push({ text: [marker, { text: ' ', ...liStyle }], ...liStyle, margin: [nestedIndent, 0, 0, lineBoxPad] });
    }
    return nodes;
  }

  protected listMarkerText(kind: string, index: number): string {
    if (kind === 'disc') return '• ';
    if (kind === 'circle') return '○ ';
    if (kind === 'square') return '■ ';
    if (kind === 'upper-alpha') return `${this.alphaListMarker(index, true)}. `;
    if (kind === 'lower-alpha') return `${this.alphaListMarker(index, false)}. `;
    if (kind === 'upper-roman') return `${this.romanListMarker(index).toUpperCase()}. `;
    if (kind === 'lower-roman') return `${this.romanListMarker(index)}. `;
    return `${index}. `;
  }

  protected romanListMarker(index: number): string {
    const map: Array<[number, string]> = [
      [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'],
      [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
    ];
    let n = Math.max(1, Math.trunc(index));
    let out = '';
    for (const [value, token] of map) {
      while (n >= value) { out += token; n -= value; }
    }
    return out || 'i';
  }

  protected alphaListMarker(index: number, upper: boolean): string {
    let n = Math.max(1, Math.trunc(index));
    let out = '';
    const base = upper ? 65 : 97;
    while (n > 0) {
      n -= 1;
      out = String.fromCharCode(base + (n % 26)) + out;
      n = Math.floor(n / 26);
    }
    return out || (upper ? 'A' : 'a');
  }

  protected buildInterpretationContentNodes(html:any, baseStyle:any): any[] {
    const source = String(html || '');
    const nodes:any[] = [];

    const pushPlain = (raw:string) => {
      for (const headingChunk of splitNarrativeHeadingChunks(raw)) {
        for (const chunk of splitNarrativeFlowBlocks(headingChunk)) {
          const style = this.headingBlockStyle(chunk, baseStyle);
          if (!this.hasPrintableHtml(chunk)) {
            if (nodes.length) {
              const blanks = countNarrativeBlankLines(chunk);
              for (let i = 0; i < blanks; i++) nodes.push(this.narrativeBlankLine(style));
            }
            continue;
          }
          const prepared = this.flattenNarrativePlainHtml(chunk);
          const rich = this.richTextFromHtml(prepared, style);
          if (!rich.length) {
            if (nodes.length) {
              const blanks = countNarrativeBlankLines(chunk);
              for (let i = 0; i < blanks; i++) nodes.push(this.narrativeBlankLine(style));
            }
            continue;
          }
          const lineNodes = this.narrativePlainLineNodes(rich, style);
          if (!lineNodes.length) {
            if (nodes.length) {
              const blanks = countNarrativeBlankLines(chunk);
              for (let i = 0; i < blanks; i++) nodes.push(this.narrativeBlankLine(style));
            }
            continue;
          }
          nodes.push(...lineNodes);
        }
      }
    };

    const structuralRegex = /<table[^>]*>[\s\S]*?<\/table>|<(ul|ol)[^>]*>[\s\S]*?<\/\1>|<img\b[^>]*>|<hr\b[^>]*>/gi;
    const parts: Array<{ kind: 'html' | 'table' | 'list' | 'image' | 'hr'; html: string }> = [];
    let last = 0;
    let match:RegExpExecArray | null;
    while ((match = structuralRegex.exec(source))) {
      if (match.index > last) parts.push({ kind: 'html', html: source.slice(last, match.index) });
      let block = match[0];
      if (match[1]) {
        // Lists can be nested: take everything up to the matching end tag.
        block = balancedListHtml(source, match.index);
        structuralRegex.lastIndex = match.index + block.length;
      }
      if (/^\s*<table/i.test(block)) parts.push({ kind: 'table', html: block });
      else if (/^\s*<hr/i.test(block)) parts.push({ kind: 'hr', html: block });
      else if (/^\s*<img/i.test(block)) parts.push({ kind: 'image', html: block });
      else parts.push({ kind: 'list', html: block });
      last = structuralRegex.lastIndex;
    }
    if (last < source.length) parts.push({ kind: 'html', html: source.slice(last) });

    const imageBreak = (gap: string) => /<(br|p|div|h[1-6]|li|tr|table|ul|ol)\b/i.test(gap) || /<\/(p|div|h[1-6]|li|table|ul|ol)>/i.test(gap);

    let i = 0;
    while (i < parts.length) {
      const part = parts[i];
      if (part.kind === 'table') {
        // Word wraps centred tables in <div align="center"> (or <center>); the table itself carries no alignment.
        const prevHtml = i > 0 && parts[i - 1].kind === 'html' ? parts[i - 1].html : '';
        const wrapper = prevHtml.match(/<(div|p|center)\b([^>]*)>\s*$/i);
        const centered = !!wrapper && (wrapper[1].toLowerCase() === 'center'
          || /^center$/i.test(this.htmlAttr(wrapper[2] || '', 'align'))
          || /^center$/i.test(String(this.htmlCssMap(wrapper[2] || '')['text-align'] || '').trim()));
        nodes.push(...this.parseInterpretationTables(part.html, baseStyle, { centered }));
        i++;
        continue;
      }
      if (part.kind === 'hr') {
        if (/page-break/i.test(part.html)) nodes.push({ text: '', pageBreak: 'before' });
        else nodes.push({
          canvas: [{ type: 'line', x1: 0, y1: 0, x2: this.narrativeAvailableWidthPt(), y2: 0, lineWidth: 0.7, lineColor: '#94a3b8' }],
          margin: [0, 6, 0, 6],
        });
        i++;
        continue;
      }
      if (part.kind === 'list') {
        nodes.push(...this.parseInterpretationList(part.html, baseStyle));
        i++;
        continue;
      }
      const captioned = takeCaptionedImageCells(parts, i, (html) => this.htmlToPlainText(html));
      if (captioned && captioned.cells.length) {
        nodes.push(...this.narrativeCaptionedImageRowNodes(captioned.cells, baseStyle));
        i = captioned.next;
        continue;
      }
      if (part.kind === 'html') {
        let j = i + 1;
        while (j < parts.length && parts[j].kind === 'html' && !this.htmlToPlainText(parts[j].html).trim()) j += 1;
        if (j < parts.length && parts[j].kind === 'image') {
          const { lead, intro } = splitLastNarrativeIntro(part.html);
          if (lead) pushPlain(lead);
          const before = nodes.length;
          pushPlain(intro);
          const introNodes = nodes.splice(before);
          const row: string[] = [];
          i = j;
          while (i < parts.length) {
            const next = parts[i];
            if (next.kind === 'html' && !imageBreak(next.html) && !this.htmlToPlainText(next.html).trim()) {
              i++;
              continue;
            }
            if (next.kind === 'image') {
              row.push(next.html);
              i++;
              continue;
            }
            break;
          }
          const imgNodes = this.narrativeImageRowNodes(row, baseStyle);
          nodes.push({ unbreakable: true, stack: [...introNodes, ...imgNodes], margin: [0, 0, 0, 0] });
          continue;
        }
        pushPlain(part.html);
        i++;
        continue;
      }
      if (part.kind === 'image') {
        const row: string[] = [part.html];
        i++;
        while (i < parts.length) {
          const next = parts[i];
          if (next.kind === 'html' && !imageBreak(next.html) && !this.htmlToPlainText(next.html).trim()) {
            i++;
            continue;
          }
          if (next.kind === 'image') {
            row.push(next.html);
            i++;
            continue;
          }
          break;
        }
        nodes.push(...this.narrativeImageRowNodes(row, baseStyle).map((node) => ({ ...node, unbreakable: true })));
        continue;
      }
      pushPlain(part.html);
      i++;
    }
    return nodes;
  }

  protected narrativeImageSrc(raw: string): string {
    const src = this.htmlEntityDecode(String(raw || '').trim());
    if (!src || src.startsWith('placeholder:')) return '';
    // pdfmake embeds PNG and JPEG only; anything else throws and would fail the whole report.
    const data = src.match(/^data:image\/(?:png|jpe?g);base64,([a-z0-9+/=\s]+)$/i);
    if (!data) return '';
    const head = Buffer.from(data[1].slice(0, 64), 'base64');
    const isPng = head.length > 8 && head.readUInt32BE(0) === 0x89504e47;
    const isJpeg = head.length > 3 && head[0] === 0xff && head[1] === 0xd8;
    return isPng || isJpeg ? src : '';
  }

  protected narrativeImageWidthPt(tag: string, usablePt: number): number {
    const attrs = String(tag.match(/<img\b([^>]*)>/i)?.[1] || '');
    const css = this.htmlCssMap(attrs);
    const attrW = parseFloat(this.htmlAttr(attrs, 'width') || '');
    const styleW = this.cssNumber(css['width']);
    const px = Number.isFinite(attrW) && attrW > 0 ? attrW : (styleW || 220);
    const pt = Math.max(24, px * 0.75);
    return Math.min(usablePt, pt);
  }

  protected narrativeCaptionedImageRowNodes(cells: Array<{ caption: string; image: string }>, baseStyle: any = {}): any[] {
    const usable = this.narrativeAvailableWidthPt();
    const gap = 12;
    const built = cells.map((cell) => {
      const width = this.narrativeImageWidthPt(cell.image, usable);
      const capAlign = captionAlignment(cell.caption);
      const imgAlign = imageTagAlignment(cell.image);
      const attrs = String(cell.image.match(/<img\b([^>]*)>/i)?.[1] || '');
      const src = this.narrativeImageSrc(this.htmlAttr(attrs, 'src'));
      const capStyle: any = { ...baseStyle, alignment: 'center' };
      const rich = this.richTextFromHtml(this.flattenNarrativePlainHtml(cell.caption), capStyle);
      const imgNode = src
        ? { image: src, width, margin: [0, 2, 0, 0] }
        : { text: ' ', width };
      return {
        width,
        centerGroup: capAlign === 'center' || imgAlign === 'center' || cells.length >= 2,
        stack: [
          { text: rich.length ? rich : ' ', ...capStyle, alignment: 'center', margin: [0, 0, 0, 3] },
          imgNode,
        ],
      };
    });
    const columns = built.map((cell) => ({ width: cell.width, stack: cell.stack, unbreakable: true }));
    const centerGroup = built.some((cell) => cell.centerGroup);
    return [{
      unbreakable: true,
      stack: [{
        columns: centerGroup ? [{ width: '*', text: '' }, ...columns, { width: '*', text: '' }] : columns,
        columnGap: gap,
      }],
      margin: [0, 2, 0, 6],
    }];
  }

  protected narrativeImageRowNodes(tags: string[], _baseStyle: any = {}): any[] {
    const usable = this.narrativeAvailableWidthPt();
    const gap = 8;
    const items = tags.map((tag) => {
      const attrs = String(tag.match(/<img\b([^>]*)>/i)?.[1] || '');
      const src = this.narrativeImageSrc(this.htmlAttr(attrs, 'src'));
      const width = this.narrativeImageWidthPt(tag, usable);
      const align = imageTagAlignment(tag);
      const alignment = align === 'center' || align === 'right' ? align : undefined;
      if (!src) return null;
      return { image: src, width, margin: [0, 2, 0, 4], alignment };
    }).filter(Boolean) as any[];
    const rows: any[][] = [];
    let current: any[] = [];
    let used = 0;
    for (const item of items) {
      const w = Number(item.width) || usable;
      if (current.length && used + gap + w > usable + 0.5) {
        rows.push(current);
        current = [item];
        used = w;
      } else {
        current.push(item);
        used += (current.length > 1 ? gap : 0) + w;
      }
    }
    if (current.length) rows.push(current);
    return rows.map((row) => {
      if (row.length === 1) {
        const node = { ...row[0], margin: [0, 2, 0, 6] };
        if (node.alignment === 'center' || node.alignment === 'right') {
          const side = Math.max(0, usable - Number(node.width || 0));
          if (node.alignment === 'center') {
            const half = side / 2;
            return { columns: [{ width: half, text: '' }, { width: node.width, stack: [{ ...node, margin: [0, 0, 0, 0] }] }, { width: half, text: '' }], columnGap: 0, margin: [0, 2, 0, 6] };
          }
          return { columns: [{ width: side, text: '' }, { width: node.width, stack: [{ ...node, margin: [0, 0, 0, 0] }] }], columnGap: 0, margin: [0, 2, 0, 6] };
        }
        return node;
      }
      return {
        columns: this.centerNarrativeColumns(row.map((item) => ({ width: item.width, stack: [{ ...item, margin: [0, 0, 0, 0] }] })), usable, gap, row.some((item) => item.alignment === 'center')),
        columnGap: gap,
        margin: [0, 2, 0, 6],
      };
    });
  }

  protected centerNarrativeColumns(columns: any[], usable: number, gap: number, center: boolean): any[] {
    if (!center || !columns.length) return columns;
    const used = columns.reduce((sum, col) => sum + Number(col.width || 0), 0) + gap * Math.max(0, columns.length - 1);
    if (used >= usable - 1) return columns;
    return [{ width: '*', text: '' }, ...columns, { width: '*', text: '' }];
  }

  /** Word font names that have a close bundled match; everything else follows the report font rules. */
  protected narrativeFont(value: string): string {
    const key = String(value || '').toLowerCase().replace(/[\s_-]+/g, '');
    return this.reportFont(['cambria', 'georgia', 'times', 'timesnewroman', 'serif'].includes(key) ? 'NotoSerif' : value);
  }

  /** Rough printed height, used only to decide whether a row may split across pages. Images and tables count as tall. */
  protected narrativeHeightEstimatePt(nodes: any, widthPt: number): number {
    const list: any[] = Array.isArray(nodes) ? nodes : [nodes];
    let total = 0;
    for (const node of list) {
      if (!node || typeof node !== 'object') continue;
      if (node.image || node.table || node.columns || node.pageBreak) return Number.POSITIVE_INFINITY;
      if (node.stack) { total += this.narrativeHeightEstimatePt(node.stack, widthPt); continue; }
      const fontSize = Number(node.fontSize || 10);
      const chars = this.narrativeCellText(node).length;
      const lines = Math.max(1, Math.ceil((chars * fontSize * 0.6) / Math.max(20, widthPt)));
      const margin = Array.isArray(node.margin) ? Number(node.margin[1] || 0) + Number(node.margin[3] || 0) : 0;
      total += lines * fontSize * 1.25 * Number(node.lineHeight || 1) + margin;
    }
    return total;
  }

  protected buildInterpretationPdfNodes(html:any, sourceLabel:string): any[] {
    if (!this.hasPrintableHtml(html)) return [];
    const baseStyle = this.reportStyle('interpretationStyle', { fontSize:9, color:'#111111', alignment:'left' });
    const label = String(this.reportSetting('report.simple.interpretationLabel', 'Interpretation') || '').trim();
    const showLabel = this.reportBool('report.simple.interpretationShowLabel', true) && label;
    const stack:any[] = [];
    if (showLabel) stack.push({ text: sourceLabel ? `${label} - ${sourceLabel}` : label, ...baseStyle, bold:true, margin:[0,0,0,2] });
    const body = normalizeNestedParagraphs(String(html || ''));
    baseStyle.lineHeight = dominantNarrativeLineHeight(body, 1.15);
    // Interpretations print inside one results-table cell, so tables, images and lines use that inner width.
    this.narrativeWidthStack.push(this.interpretationWidthPt());
    try { stack.push(...this.buildInterpretationContentNodes(body, baseStyle)); }
    finally { this.narrativeWidthStack.pop(); }
    const bg = this.reportColor('report.simple.interpretationBgColor', '#ffffff');
    const showBorder = this.reportBool('report.simple.interpretationShowBorder', false);
    const top = this.mmToPt(this.reportNumber('report.simple.interpretationMarginTopMm', 1.5, 0, 30));
    const bottom = this.mmToPt(this.reportNumber('report.simple.interpretationMarginBottomMm', 2, 0, 30));
    // Keep interpretation page-break friendly. Do not wrap the whole
    // interpretation in an unbreakable object or a single nested table row;
    // long paragraphs/lists/tables must be allowed to continue onto the next page.
    const blockMargin = (node:any, first:boolean, last:boolean) => {
      const existing = Array.isArray(node?.margin) ? node.margin : [0, 0, 0, 0];
      return [existing[0] || 0, (first ? top : existing[1] || 0), existing[2] || 0, (last ? bottom : existing[3] || 0)];
    };
    const nodes = stack.length ? stack : [{ text:this.htmlToPlainText(html), ...baseStyle }];
    return nodes.map((node:any, index:number) => ({
      ...node,
      margin: blockMargin(node, index === 0, index === nodes.length - 1)
    }));
  }

  /** Inner width of the full-width results-table cell. The layout service subtracts the configured cell padding. */
  protected interpretationWidthPt(): number {
    return this.reportAvailableWidthPt();
  }

  /** One results-table cell for an interpretation. Short ones stay together; long ones may continue on the next page. */
  protected buildInterpretationCell(html:any, sourceLabel:string, colSpan:number): any {
    const stack = this.buildInterpretationPdfNodes(html, sourceLabel);
    const tall = this.narrativeHeightEstimatePt(stack, this.interpretationWidthPt()) > 200;
    return { stack, colSpan, ...(tall ? { breakableRow: true } : {}) };
  }

  protected interpretationAllowed(source:'test'|'profile'): boolean {
    if (!this.reportBool('report.simple.interpretationEnabled', false)) return false;
    const mode = String(this.reportSetting('report.simple.interpretationSource', 'both') || 'both').toLowerCase();
    return mode === 'both' || mode === source;
  }

  /** Applies the interpretation choices saved with this report in report typing on top of the Masters text. */
  protected withInterpretationOverrides(report: any): any {
    let map: any = {};
    try { map = JSON.parse(String(report?.interpretation_overrides_json || '{}')) || {}; } catch { map = {}; }
    if (!report || !Object.keys(map).length) return report;
    const items = (report.items || []).map((item: any) => {
      const profileId = Number(item?.source_profile_id || 0);
      const test = item?.test_id ? map[`test:${profileId}:${Number(item.test_id)}`] : null;
      const profile = profileId ? map[`profile:${profileId}`] : null;
      return {
        ...item,
        ...(test ? { interpretation_enabled: test.enabled === false ? 0 : 1, interpretation_text: test.text ?? item.interpretation_text } : {}),
        ...(profile ? { profile_interpretation_enabled: profile.enabled === false ? 0 : 1, profile_interpretation_text: profile.text ?? item.profile_interpretation_text } : {})
      };
    });
    return { ...report, items };
  }

  protected buildRemarksPdfNodes(text:any, kind: 'test' | 'profile' = 'test'): any[] {
    if (!this.hasPrintableHtml(text)) return [];
    const styleKey = kind === 'profile' ? 'profileRemarksStyle' : 'remarksStyle';
    const labelKey = kind === 'profile' ? 'report.simple.profileRemarksLabel' : 'report.simple.remarksLabel';
    const showLabelKey = kind === 'profile' ? 'report.simple.profileRemarksShowLabel' : 'report.simple.remarksShowLabel';
    const bgKey = kind === 'profile' ? 'report.simple.profileRemarksBgColor' : 'report.simple.remarksBgColor';
    const borderKey = kind === 'profile' ? 'report.simple.profileRemarksShowBorder' : 'report.simple.remarksShowBorder';
    const topKey = kind === 'profile' ? 'report.simple.profileRemarksMarginTopMm' : 'report.simple.remarksMarginTopMm';
    const bottomKey = kind === 'profile' ? 'report.simple.profileRemarksMarginBottomMm' : 'report.simple.remarksMarginBottomMm';
    const defaultLabel = kind === 'profile' ? 'Profile Remarks' : 'Remarks';
    const baseStyle = this.reportStyle(styleKey, { fontSize:9, color:'#111111', alignment:'left' });
    const label = String(this.reportSetting(labelKey, defaultLabel) || '').trim();
    const showLabel = this.reportBool(showLabelKey, true) && label;
    const stack:any[] = [];
    if (showLabel) stack.push({ text: label, ...baseStyle, bold:true, margin:[0,0,0,2] });
    stack.push({ text: this.htmlToPlainText(text), ...baseStyle });
    const bg = this.reportColor(bgKey, '#ffffff');
    const showBorder = this.reportBool(borderKey, false);
    const top = this.mmToPt(this.reportNumber(topKey, 1.5, 0, 30));
    const bottom = this.mmToPt(this.reportNumber(bottomKey, 2, 0, 30));
    void bg; void showBorder;
    const blockMargin = (node:any, first:boolean, last:boolean) => {
      const existing = Array.isArray(node?.margin) ? node.margin : [0, 0, 0, 0];
      return [existing[0] || 0, (first ? top : existing[1] || 0), existing[2] || 0, (last ? bottom : existing[3] || 0)];
    };
    return stack.map((node:any, index:number) => ({
      ...node,
      margin: blockMargin(node, index === 0, index === stack.length - 1)
    }));
  }

  protected remarksAllowed(): boolean {
    return this.reportBool('report.simple.remarksEnabled', true);
  }

  protected profileRemarksAllowed(): boolean {
    return this.reportBool('report.simple.profileRemarksEnabled', true);
  }

  protected parseProfileRemarksMap(raw:any): Record<string, string> {
    if (!raw) return {};
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        const key = String(k || '').trim();
        const text = String(v ?? '').trim();
        if (key && text) out[key] = text;
      }
      return out;
    }
    try {
      return this.parseProfileRemarksMap(JSON.parse(String(raw || '{}')));
    } catch {
      return {};
    }
  }

  protected includeCoverPageOption(options: any): boolean | undefined {
    const raw = options?.include_cover_page ?? options?.includeCoverPage;
    if (raw === undefined || raw === null || raw === '') return undefined;
    const text = String(raw).trim().toLowerCase();
    if (raw === false || raw === 0 || text === '0' || text === 'false' || text === 'no' || text === 'off') return false;
    if (raw === true || raw === 1 || text === '1' || text === 'true' || text === 'yes' || text === 'on') return true;
    return undefined;
  }

  protected reportCoverImage(includeCover?: boolean): string {
    const image = this.safeImagePath(this.reportSetting('report.simple.coverPageImagePath', ''));
    if (!image) return '';
    if (includeCover === false) return '';
    if (includeCover === true) return image;
    if (!this.reportBool('report.simple.coverPageEnabled', false)) return '';
    return image;
  }

  protected reportPageSizePt(): { width: number; height: number } {
    const size = this.reportPageSize();
    const landscape = String(this.reportSetting('report.simple.orientation', 'portrait')) === 'landscape';
    let width = 595.28;
    let height = 841.89;
    if (size && typeof size === 'object') {
      width = Number(size.width) || width;
      height = Number(size.height) || height;
    } else {
      const key = String(size || 'A4').toUpperCase();
      const map: Record<string, [number, number]> = {
        A4: [595.28, 841.89],
        A5: [419.53, 595.28],
        LETTER: [612, 792],
        LEGAL: [612, 1008]
      };
      const pair = map[key] || map.A4;
      width = pair[0];
      height = pair[1];
    }
    if (landscape && width < height) {
      const swap = width;
      width = height;
      height = swap;
    }
    return { width, height };
  }

  protected reportPageSize(): any {
    const size = String(this.reportSetting('report.simple.pageSize', 'A4') || 'A4').trim();
    if (size.toUpperCase() === 'CUSTOM') {
      return {
        width: this.mmToPt(this.reportNumber('report.simple.customWidthMm', 210, 50, 1000), 595.28),
        height: this.mmToPt(this.reportNumber('report.simple.customHeightMm', 297, 50, 1000), 841.89)
      };
    }
    return ['A4','A5','LETTER','LEGAL','Letter','Legal'].includes(size) ? size : 'A4';
  }

  protected reportPageMargins(): [number, number, number, number] {
    const pageLeftMm = this.reportNumber('report.simple.marginLeftMm', 8.8, 0, 100);
    const pageTopMm = this.reportNumber('report.simple.marginTopMm', 15, 0, 100);
    const pageRightMm = this.reportNumber('report.simple.marginRightMm', 5.3, 0, 100);
    const pageBottomMm = this.reportNumber('report.simple.marginBottomMm', 2, 0, 100);
    const headerReservedMm = this.reportNumber('report.simple.headerFixedHeightMm', 45, 0, 160);
    const footerReservedMm = this.reportNumber('report.simple.footerFixedHeightMm', 18.8, 0, 120);
    const patientInHeader = String(this.reportSetting('report.simple.patientDetailsPlacement', 'header')) === 'header'
      && this.reportBool('report.simple.patientDetailsEnabled', true);
    const patientGapMm = patientInHeader ? this.reportNumber('report.simple.patientDetailsGapMm', 0, 0, 100) : 0;
    return [
      this.mmToPt(pageLeftMm, 25),
      this.mmToPt(pageTopMm + headerReservedMm + patientGapMm, 170),
      this.mmToPt(pageRightMm, 15),
      this.mmToPt(pageBottomMm + footerReservedMm, 59)
    ];
  }

  protected reportPageWidthMm(): number {
    const size = String(this.reportSetting('report.simple.pageSize', 'A4') || 'A4').trim();
    const portrait: Record<string, { width: number; height: number }> = {
      A4: { width: 210, height: 297 },
      A5: { width: 148, height: 210 },
      LETTER: { width: 216, height: 279 },
      Letter: { width: 216, height: 279 },
      LEGAL: { width: 216, height: 356 },
      Legal: { width: 216, height: 356 }
    };
    const custom = size.toUpperCase() === 'CUSTOM';
    let widthMm = custom
      ? this.reportNumber('report.simple.customWidthMm', 210, 50, 1000)
      : (portrait[size]?.width || 210);
    let heightMm = custom
      ? this.reportNumber('report.simple.customHeightMm', 297, 50, 1000)
      : (portrait[size]?.height || 297);
    if (String(this.reportSetting('report.simple.orientation', 'portrait')) === 'landscape') {
      [widthMm, heightMm] = [heightMm, widthMm];
    }
    return widthMm;
  }

  protected reportAvailableWidthPt(): number {
    const widthMm = this.reportPageWidthMm();
    const left = this.reportNumber('report.simple.marginLeftMm', 8.8, 0, 100);
    const right = this.reportNumber('report.simple.marginRightMm', 5.3, 0, 100);
    const tableLeft = this.reportNumber('report.simple.tableMarginLeftMm', 0, 0, 100);
    const tableRight = this.reportNumber('report.simple.tableMarginRightMm', 0, 0, 100);
    const safety = this.reportNumber('report.simple.tableSafetyMm', 0, 0, 20);
    return Math.max(80, this.mmToPt(widthMm - left - right - tableLeft - tableRight - safety, 535));
  }

  protected reportPageContentWidthPt(): number {
    const widthMm = this.reportPageWidthMm();
    const left = this.reportNumber('report.simple.marginLeftMm', 8.8, 0, 100);
    const right = this.reportNumber('report.simple.marginRightMm', 5.3, 0, 100);
    return Math.max(80, this.mmToPt(widthMm - left - right, 555));
  }


}
