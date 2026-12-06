import {constants} from 'node:fs';
import {copyFile, link, mkdtemp, readdir, realpath, rm, stat, unlink} from 'node:fs/promises';
import {basename, extname, join} from 'node:path';

const extensions = new Set(['.djvu', '.pdf', '.fb2', '.epub']);
const unsafeCharacters = /[<>:"/\\|?*\u0000-\u001F\u007F]/gu;
const deviceName = /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])\s*(?:\.|$)/iu;
const suffix = / \(([1-9]\d*)\)$/u;

export function bookExtension(file) {
    const extension = extname(file).toLowerCase();
    return extensions.has(extension) ? extension : undefined;
}

export function cleanName(value) {
    return typeof value === 'string' ? value.replace(unsafeCharacters, ' ').replace(/\s+/gu, ' ').trim() : '';
}

export function validName(name) {
    return Boolean(name && name !== '.' && name !== '..' &&
        !/[. ]$/u.test(name) && !deviceName.test(name) &&
        ![...name.matchAll(unsafeCharacters)].length);
}

export function parsedName(file) {
    const stem = basename(file, extname(file)).replace(suffix, '');
    const unknown = /^unknown - \[(.+)\]$/u.exec(stem);
    if (unknown) return {unknown: true, originalStem: unknown[1]};
    const match = /^(.+) - (.+?) \[.+\]$/u.exec(stem);
    return match && {title: match[1]};
}

export async function directoryPath(path, label = 'directory') {
    const info = await stat(path, {throwIfNoEntry: false});
    if (!info?.isDirectory()) throw new Error(`${label} must be an existing directory: ${path}`);
    return realpath(path);
}

export async function entries(directory) {
    const result = await readdir(directory, {withFileTypes: true});
    return result.sort((a, b) => a.name.localeCompare(b.name) || (a.name < b.name ? -1 : Number(a.name > b.name)));
}

export async function moveBook(source, directory, requestedName, beforeMove = () => {}) {
    const extension = extname(requestedName);
    const stem = basename(requestedName, extension);
    const numbered = suffix.exec(stem);
    const base = numbered ? stem.slice(0, numbered.index) : stem;
    let index = numbered ? BigInt(numbered[1]) : 0n;
    let temporaryDir;
    let candidate = source;

    try {
        for (;;) {
            const name = `${base}${index ? ` (${index})` : ''}${extension}`;
            if (!validName(name)) throw new Error(`Invalid destination file name: ${name}`);
            const destination = join(directory, name);
            beforeMove(destination);
            try {
                await link(candidate, destination);
            } catch (error) {
                if (error.code === 'EEXIST') {
                    index++;
                    continue;
                }
                if (error.code !== 'EXDEV' || temporaryDir) throw error;
                temporaryDir = await mkdtemp(join(directory, '.jocasta-nu-'));
                candidate = join(temporaryDir, 'book');
                await copyFile(source, candidate, constants.COPYFILE_EXCL);
                continue;
            }

            try {
                await unlink(source);
            } catch (error) {
                throw new Error(`Destination created, but the original could not be removed: ${source}. ${error.message}`, {cause: error});
            }
            return destination;
        }
    } finally {
        if (temporaryDir) {
            await rm(temporaryDir, {recursive: true, force: true}).catch(error => {
                console.error(`Could not remove temporary files in ${temporaryDir}: ${error.message}`);
            });
        }
    }
}

export async function readTree(directory, depth = Infinity) {
    const tree = [];
    for (const entry of await entries(directory)) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            tree.push({name: entry.name, path, children: depth > 1 ? await readTree(path, depth - 1) : []});
        } else if (entry.isFile() && bookExtension(entry.name)) {
            tree.push({name: entry.name, path});
        }
    }
    return tree;
}
