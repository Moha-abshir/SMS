import { toast } from 'react-toastify';
import printStyles from './printDocument.css?raw';

interface PrintOptions {
  landscape?: boolean;
  pageSize?: 'A5';
  table?: boolean;
  heading?: string;
  details?: string;
}

const printFrameId = 'sms-print-iframe';

export async function printElement(
  elementOrId: string | HTMLElement,
  title: string,
  options: PrintOptions = {},
) {
  const element = typeof elementOrId === 'string' ? document.getElementById(elementOrId) : elementOrId;
  if (!element) {
    toast.error('The document is not ready to print.');
    return;
  }

  document.getElementById(printFrameId)?.remove();

  // A separate document keeps workspace layouts and browser page URLs out of the print job.
  const pageSize = options.pageSize ?? 'A4';
  const width = pageSize === 'A5' ? (options.landscape ? 794 : 559) : (options.landscape ? 1122 : 794);
  const frame = document.createElement('iframe');
  frame.id = printFrameId;
  frame.title = 'Print document';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:1px;border:0;pointer-events:none`;
  document.body.appendChild(frame);

  const printWindow = frame.contentWindow;
  const printDocument = frame.contentDocument;
  if (!printWindow || !printDocument) {
    frame.remove();
    toast.error('Could not open the print preview.');
    return;
  }

  printDocument.open();
  printDocument.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
  printDocument.close();
  printDocument.documentElement.lang = document.documentElement.lang || 'en';
  printDocument.title = title;

  const base = printDocument.createElement('base');
  base.href = document.baseURI;
  printDocument.head.appendChild(base);

  const stylesLoaded = Array.from(document.head.querySelectorAll('style, link[rel="stylesheet"]'), (source) => {
    const style = printDocument.importNode(source, true);
    const loaded = style.tagName === 'LINK'
      ? new Promise<void>((resolve) => {
        style.addEventListener('load', () => resolve(), { once: true });
        style.addEventListener('error', () => resolve(), { once: true });
      })
      : Promise.resolve();
    printDocument.head.appendChild(style);
    return loaded;
  });

  const documentStyle = printDocument.createElement('style');
  documentStyle.textContent = `@page { size: ${pageSize} ${options.landscape ? 'landscape' : 'portrait'}; margin: 0; }\n${printStyles}`;
  printDocument.head.appendChild(documentStyle);

  const paper = printDocument.createElement('main');
  paper.className = options.table ? 'print-paper print-table' : 'print-paper';
  const content = printDocument.importNode(element, true);
  content.classList.add('print-content');

  if (options.heading) {
    const header = printDocument.createElement('header');
    header.className = 'print-heading';
    const heading = printDocument.createElement('h1');
    heading.textContent = options.heading;
    header.appendChild(heading);
    if (options.details) {
      const details = printDocument.createElement('p');
      details.textContent = options.details;
      header.appendChild(details);
    }
    paper.appendChild(header);
  }

  const images = Array.from(content.querySelectorAll('img'), (image) => {
    image.loading = 'eager';
    return image;
  });
  paper.appendChild(content);
  printDocument.body.appendChild(paper);

  let assetTimeout: number | undefined;
  try {
    await Promise.race([
      Promise.all([...stylesLoaded, ...images.map((image) => image.decode().catch(() => {}))])
        .then(() => printDocument.fonts.ready),
      new Promise((resolve) => { assetTimeout = window.setTimeout(resolve, 3000); }),
    ]);
    if (!frame.isConnected) return;

    printWindow.addEventListener('afterprint', () => frame.remove(), { once: true });
    printWindow.focus();
    printWindow.print();
  } catch {
    frame.remove();
    toast.error('Could not open the print preview.');
  } finally {
    window.clearTimeout(assetTimeout);
  }
}
