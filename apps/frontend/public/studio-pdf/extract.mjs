// Loaded only after the user chooses a PDF. Keep all parsing in the browser.
import { getDocument, GlobalWorkerOptions } from './pdf.min.mjs';
GlobalWorkerOptions.workerSrc = '/studio-pdf/pdf.worker.min.mjs';
window.postQueenReadPdf = async (file) => {
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    useWorkerFetch: false,
    disableFontFace: true,
    stopAtErrors: true,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 150) throw new RangeError();
    let result = '';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const text = await page.getTextContent();
      result += text.items.map((it) => it.str || '').join(' ') + '\n';
      page.cleanup();
      if (result.length > 300000) throw new RangeError();
    }
    return result;
  } finally {
    await task.destroy();
  }
};
