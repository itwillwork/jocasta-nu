import {readFile} from 'node:fs/promises';
import {posix} from 'node:path';
import {unzipSync} from 'fflate';
import {SaxesParser} from 'saxes';

const limit = 500;
const ignoredTags = new Set(['head', 'script', 'style', 'binary']);

function decode(bytes) {
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const encoding = buffer[0] === 0xff && buffer[1] === 0xfe
        ? 'utf-16le'
        : buffer[0] === 0xfe && buffer[1] === 0xff
          ? 'utf-16be'
          : /<\?xml[^>]+encoding\s*=\s*["']([^"']+)/iu.exec(buffer.toString('latin1', 0, 256))?.[1] ?? 'utf-8';
    return new TextDecoder(encoding).decode(buffer);
}

function parse(bytes, handlers) {
    const parser = new SaxesParser({xmlns: true});
    for (const [event, handler] of Object.entries(handlers)) parser.on(event, handler);
    parser.write(decode(bytes)).close();
}

function bodyText(bytes, remaining) {
    let depth = 0;
    let ignored = 0;
    const text = [];
    let length = 0;
    const add = value => {
        if (!depth || ignored || length >= remaining * 2) return;
        const fragment = value.trim().slice(0, remaining * 2 - length);
        if (!fragment) return;
        text.push(fragment);
        length += fragment.length + 1;
    };
    parse(bytes, {
        opentag({local}) {
            if (local === 'body') depth++;
            if (ignoredTags.has(local)) ignored++;
        },
        closetag({local}) {
            if (local === 'body') depth--;
            if (ignoredTags.has(local)) ignored--;
        },
        text: add,
        cdata: add,
    });
    return [...text.join(' ').replace(/\s+/gu, ' ')].slice(0, remaining).join('');
}

function entry(archive, name) {
    const files = unzipSync(archive, {
        filter: file => file.name === name && file.originalSize <= 32 * 1024 * 1024,
    });
    if (!Object.hasOwn(files, name)) throw new Error(`Missing or oversized EPUB entry: ${name}`);
    return files[name];
}

export async function readEbook(file, extension) {
    const bytes = await readFile(file);
    if (extension === '.fb2') return bodyText(bytes, limit);

    let packagePath;
    parse(entry(bytes, 'META-INF/container.xml'), {
        opentag({local, attributes}) {
            if (local === 'rootfile') packagePath ??= attributes['full-path']?.value;
        },
    });
    if (!packagePath) throw new Error('Missing EPUB package document.');

    const manifest = new Map();
    const spine = [];
    parse(entry(bytes, packagePath), {
        opentag({local, attributes}) {
            if (local === 'item' && attributes.id && attributes.href) {
                manifest.set(attributes.id.value, attributes.href.value);
            }
            if (local === 'itemref' && attributes.idref && attributes.linear?.value !== 'no') {
                spine.push(attributes.idref.value);
            }
        },
    });
    let text = '';
    for (const id of spine) {
        const href = manifest.get(id);
        if (!href) continue;
        const name = posix.join(posix.dirname(packagePath), decodeURIComponent(href.split(/[?#]/u, 1)[0]));
        const fragment = bodyText(entry(bytes, name), limit - [...text].length - Number(Boolean(text)));
        if (fragment) text = text ? `${text} ${fragment}` : fragment;
        if ([...text].length >= limit - 1) break;
    }
    return text;
}
