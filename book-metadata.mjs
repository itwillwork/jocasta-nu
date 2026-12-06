import {fileURLToPath, pathToFileURL} from 'node:url';
import {readFile} from 'node:fs/promises';
import {createWorker} from 'tesseract.js';
import {cache, runBookMetadata} from './book-metadata-common.mjs';

export async function readPages(file, getOcr, onPage) {
    let ownWorker;
    const acquireOcr = getOcr ?? (async () => {
        ownWorker ??= await createWorker(['rus', 'eng'], 1, {cachePath: cache});
        return ownWorker;
    });
    const {getDocument} = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdfPackage = import.meta.resolve('pdfjs-dist/package.json');
    const assetPath = name => `${fileURLToPath(new URL(name, pdfPackage))}/`;
    const loadingTask = getDocument({
        data: new Uint8Array(await readFile(file)),
        standardFontDataUrl: assetPath('./standard_fonts'),
        wasmUrl: assetPath('./wasm'),
    });
    const pages = [];

    try {
        const document = await loadingTask.promise;
        for (let number = 1; number <= Math.min(5, document.numPages); number++) {
            const page = await document.getPage(number);
            const {items} = await page.getTextContent();
            let text = items.map(item => (item.str ?? '') + (item.hasEOL ? '\n' : ' ')).join('').trim();

            if (!/[\p{L}\p{N}]/u.test(text)) {
                const worker = await acquireOcr();
                const viewport = page.getViewport({scale: 2});
                const {canvas, context} = document.canvasFactory.create(
                    Math.ceil(viewport.width), Math.ceil(viewport.height),
                );
                await page.render({canvasContext: context, viewport}).promise;
                const result = await worker.recognize(canvas.toBuffer('image/png'));
                text = result.data.text.trim();
            }

            pages.push(text);
            page.cleanup();
            if (await onPage?.(text)) break;
        }
        return pages;
    } finally {
        await Promise.all([ownWorker?.terminate(), loadingTask.destroy()]);
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    runBookMetadata(readPages, 'book-metadata.mjs', 'pdf').catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
