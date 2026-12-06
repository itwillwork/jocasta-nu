#!/usr/bin/env node
import {parseArgs} from 'node:util';

const commands = {
    setup: {
        parameters: '',
        description: 'Download the local model and OCR data into the user cache. Progress goes to stderr.',
        example: '',
        async run() {
            const {setup} = await import('./cli-resources.mjs');
            await setup();
            return 0;
        },
    },
    normalize: {
        parameters: '<file>',
        description: 'Identify and rename a DjVu, PDF, FB2, or EPUB file in place. Progress goes to stderr.',
        example: './in/scan.pdf',
        async run(file) {
            const {normalize} = await import('./normalize-books.mjs');
            return normalize(file);
        },
    },
    'normalize-dir': {
        parameters: '<directory>',
        description: 'Normalize books in the specified directory one at a time. Progress and totals go to stderr.',
        example: './in',
        async run(directory) {
            const {normalizeDirectory} = await import('./normalize-books.mjs');
            return normalizeDirectory(directory);
        },
    },
    sort: {
        parameters: '<in> <out>',
        description: 'Move normalized books from in into topic directories under out. Both directories must exist. Progress and totals go to stderr.',
        example: './in ./out',
        async run(input, output) {
            const {sortBooks} = await import('./library-catalog.mjs');
            return sortBooks(input, output);
        },
    },
    reorganize: {
        parameters: '<out>',
        description: 'Reclassify books throughout an existing catalog and remove directories emptied by the moves. Progress and totals go to stderr.',
        example: './out',
        async run(output) {
            const {reorganizeBooks} = await import('./library-catalog.mjs');
            return reorganizeBooks(output);
        },
    },
    tree: {
        parameters: '<directory>',
        description: 'Print the recursive directory and book tree to stdout.',
        example: './out',
        async run(directory) {
            const {printTree} = await import('./library-catalog.mjs');
            return printTree(directory);
        },
    },
};

function invocation(name, parameters) {
    return ['npx', 'jocasta-nu', name, parameters].filter(Boolean).join(' ');
}

function help(name) {
    if (name) {
        const {parameters, description, example} = commands[name];
        console.log(`Usage: ${invocation(name, parameters)}

${description}

Options:
  -h, --help  Show this help.

Example: ${invocation(name, example)}`);
        return;
    }

    console.log(`Usage: npx jocasta-nu <command> [arguments]

Organize a local collection of books.

Commands:
${Object.entries(commands).map(([command, {parameters, description}]) =>
    `  ${[command, parameters].filter(Boolean).join(' ')}  ${description}`).join('\n')}

Command help:
${Object.keys(commands).map(command => `  ${invocation(command, '--help')}`).join('\n')}

First run:
  1. Run setup with network access to cache the local model and OCR data.
     npx jocasta-nu setup
  2. Create ./in and ./out. Put your books in ./in.
  3. Normalize, sort and view the collection:
     npx jocasta-nu normalize-dir ./in
     npx jocasta-nu sort ./in ./out
     npx jocasta-nu tree ./out

For a single book, use normalize instead of normalize-dir.`);
}

async function main() {
    const [name, ...args] = process.argv.slice(2);
    if (!name || name === '--help' || name === '-h') {
        help();
        return 0;
    }
    if (!Object.hasOwn(commands, name)) {
        console.error(`Unknown command: ${name}. Use npx jocasta-nu --help.`);
        return 2;
    }

    const command = commands[name];
    let parsed;
    try {
        parsed = parseArgs({
            args,
            allowPositionals: true,
            options: {help: {type: 'boolean', short: 'h'}},
        });
    } catch (error) {
        console.error(error.message);
        return 2;
    }
    if (parsed.values.help) {
        help(name);
        return 0;
    }
    if (parsed.positionals.length !== (command.parameters.match(/</gu)?.length ?? 0)) {
        console.error(`Usage: ${invocation(name, command.parameters)}`);
        return 2;
    }
    return command.run(...parsed.positionals);
}

try {
    process.exitCode = await main();
} catch (error) {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
}
