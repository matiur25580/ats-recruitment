const { PDFParse } = require('pdf-parse');

export interface PdfInspection {
  valid: boolean;
  pageCount?: number;
  extractedTextLength?: number;
}

const MAX_PDF_PAGES = 50;
const MAX_EXTRACTED_TEXT_CHARS = 50_000;
const PDF_PARSE_TIMEOUT_MS = 5_000;

const hasPdfEnvelope = (buffer: Buffer): boolean => {
  if (buffer.length < 16 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') return false;
  const tail = buffer.subarray(Math.max(0, buffer.length - 1024)).toString('latin1');
  return tail.includes('%%EOF');
};

/**
 * Checks the PDF envelope and asks the PDF parser to inspect its document
 * structure and extract bounded text before any remote storage or AI call.
 * This is structural validation, not antivirus or malware scanning.
 */
export const inspectPdfBuffer = async (buffer: Buffer): Promise<PdfInspection> => {
  if (!hasPdfEnvelope(buffer)) return { valid: false };

  const parser = new PDFParse({ data: buffer });
  let timeout: NodeJS.Timeout | undefined;
  try {
    const inspection = await Promise.race([
      (async () => {
        const info = await parser.getInfo();
        const pageCount = Number(info?.total ?? info?.pages?.length);
        if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > MAX_PDF_PAGES) {
          return { valid: false } as PdfInspection;
        }

        const extracted = await parser.getText();
        const text = typeof extracted?.text === 'string' ? extracted.text : '';
        if (text.length > MAX_EXTRACTED_TEXT_CHARS) return { valid: false } as PdfInspection;

        return { valid: true, pageCount, extractedTextLength: text.length } as PdfInspection;
      })(),
      new Promise<PdfInspection>((resolve) => {
        timeout = setTimeout(() => resolve({ valid: false }), PDF_PARSE_TIMEOUT_MS);
      }),
    ]);
    return inspection;
  } catch {
    return { valid: false };
  } finally {
    if (timeout) clearTimeout(timeout);
    try { await parser.destroy(); } catch { /* parser cleanup is best effort */ }
  }
};
