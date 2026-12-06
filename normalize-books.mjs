import {lstat} from 'node:fs/promises';
import {basename, dirname, extname, join, resolve} from 'node:path';
import {bookExtension, cleanName, directoryPath, entries, moveBook, parsedName} from './book-files.mjs';
import {Recognition, RecognitionTimeout} from './recognition.mjs';

function authorName(value) {
    const name = cleanName(value);
    const parts = name.split(' ');
    const initials = parts.filter(word => /^(?:\p{L}\.)+$/u.test(word));
    if (initials.length) {
        const surname = parts.filter(word => !initials.includes(word)).join(' ');
        return surname && `${surname} ${initials.join('')}`;
    }
    if (parts.length <= 1) return name;
    const surname = parts.pop();
    return `${surname} ${parts.map(part => `${[...part][0]}.`).join('')}`;
}

async function normalizeFile(file, recognition) {
    const extension = bookExtension(file);
    if (!extension || !(await lstat(file)).isFile()) {
        throw new Error(`Expected a regular DjVu, PDF, FB2, or EPUB file: ${file}`);
    }
    if (parsedName(file)) {
        console.error(`Skipped: ${file}`);
        return 'skipped';
    }

    console.error(`1/4 Opening file: ${file}`);
    await recognition.prepare();
    console.error('2/4 Extracting text from the opening pages');
    let metadata;
    try {
        metadata = await recognition.read(file, extension, () => console.error('3/4 Identifying the title and author'));
    } catch (error) {
        if (!(error instanceof RecognitionTimeout)) throw error;
        console.error(error.message);
    }

    const title = cleanName(metadata?.title);
    const authors = Array.isArray(metadata?.authors) ? metadata.authors.map(authorName) : [];
    const identified = Boolean(title && authors.length && authors.every(Boolean));
    const stem = cleanName(basename(file, extname(file))) || 'book';
    const description = identified ? `${title} - ${authors.join(', ')}` : 'unknown -';
    const target = `${description} [${stem}]${extname(file)}`;
    const destination = await moveBook(file, dirname(file), target,
        path => console.error(`4/4 Renaming to: ${basename(path)}`));
    if (!identified) console.error(`Could not determine the title and author: ${destination}`);
    return identified ? 'processed' : 'error';
}

export async function normalize(file) {
    const recognition = new Recognition();
    try {
        return await normalizeFile(resolve(file), recognition) === 'error' ? 1 : 0;
    } finally {
        await recognition.close();
    }
}

export async function normalizeDirectory(path) {
    const directory = await directoryPath(path);
    const books = (await entries(directory)).filter(entry => entry.isFile() && bookExtension(entry.name));
    const counts = {processed: 0, skipped: 0, error: 0};
    const recognition = new Recognition();
    try {
        for (const [index, book] of books.entries()) {
            const file = join(directory, book.name);
            try {
                counts[await normalizeFile(file, recognition)]++;
            } catch (error) {
                counts.error++;
                console.error(`Error processing ${file}: ${error.message}`);
            }
            console.error(`${index + 1}/${books.length} - processed`);
        }
    } finally {
        await recognition.close();
    }
    console.error(`Renamed: ${counts.processed}, skipped: ${counts.skipped}, errors: ${counts.error}`);
    return counts.processed ? 0 : 1;
}
