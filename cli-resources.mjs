import {stat, mkdir, rename, rm} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pipeline as streamPipeline} from 'node:stream/promises';
import {createWriteStream} from 'node:fs';
import {createGunzip} from 'node:zlib';

const cache = join(homedir(), '.cache', 'jocasta-nu');
const modelId = 'onnx-community/Qwen2.5-1.5B-Instruct';
const languages = ['rus', 'eng'];
const setupHint = 'Run npx jocasta-nu setup to prepare local resources.';

export async function loadModel(download = false) {
    const {env, pipeline} = await import('@huggingface/transformers');
    env.cacheDir = join(cache, 'models');
    env.allowRemoteModels = download;
    try {
        return await pipeline('text-generation', modelId, {
            device: 'cpu',
            dtype: 'q4',
            local_files_only: !download,
        });
    } catch (error) {
        throw new Error(`Could not load the local model. ${setupHint} ${error.message}`, {cause: error});
    }
}

export async function loadOcr() {
    const {createWorker} = await import('tesseract.js');
    const directory = join(cache, 'ocr');
    try {
        for (const language of languages) {
            if (!(await stat(join(directory, `${language}.traineddata`))).size) {
                throw new Error(`Missing OCR data for ${language}.`);
            }
        }
        let reportInitializationError;
        const failure = new Promise((_, reject) => { reportInitializationError = reject; });
        const worker = await Promise.race([
            createWorker(languages, 1, {
                cachePath: directory,
                langPath: directory,
                cacheMethod: 'readOnly',
                gzip: false,
                errorHandler: error => reportInitializationError?.(error),
            }),
            failure,
        ]);
        reportInitializationError = undefined;
        return worker;
    } catch (error) {
        throw new Error(`Could not initialize OCR. ${setupHint} ${error.message ?? error}`, {cause: error});
    }
}

export async function setup() {
    console.error('Preparing the local language model...');
    const model = await loadModel(true);
    await model.dispose();

    const directory = join(cache, 'ocr');
    await mkdir(directory, {recursive: true});
    for (const language of languages) {
        const path = join(directory, `${language}.traineddata`);
        if ((await stat(path, {throwIfNoEntry: false}))?.size) continue;
        console.error(`Downloading OCR data for ${language}...`);
        const url = `https://cdn.jsdelivr.net/npm/@tesseract.js-data/${language}/4.0.0_best_int/${language}.traineddata.gz`;
        const response = await fetch(url);
        if (!response.ok || !response.body) {
            throw new Error(`Could not download OCR data for ${language} (HTTP ${response.status}).`);
        }
        const temporary = `${path}.${randomUUID()}.tmp`;
        try {
            await streamPipeline(response.body, createGunzip(), createWriteStream(temporary, {flags: 'wx'}));
            if (!(await stat(temporary)).size) throw new Error(`Empty OCR data for ${language}.`);
            await rename(temporary, path);
        } finally {
            await rm(temporary, {force: true});
        }
    }
    console.error('Local model and OCR are ready.');
}

export async function askModel(model, system, prompt, maxTokens) {
    const [{generated_text: answer}] = await model([
        {role: 'system', content: system},
        {role: 'user', content: prompt},
    ], {max_new_tokens: maxTokens, do_sample: false, return_full_text: false});
    return Array.isArray(answer) ? answer.at(-1)?.content : answer;
}
