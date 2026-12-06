import {performance} from 'node:perf_hooks';
import {Worker} from 'node:worker_threads';

export class RecognitionTimeout extends Error {
    constructor() {
        super('Recognition timed out after 5 seconds.');
    }
}

export class Recognition {
    worker;

    request(payload, onIdentifying, limit) {
        const worker = this.worker;
        return new Promise((resolve, reject) => {
            let timer;
            let remaining = limit;
            let started;

            const finish = (callback, value) => {
                clearTimeout(timer);
                worker.off('message', onMessage);
                worker.off('error', onError);
                worker.off('exit', onExit);
                callback(value);
            };
            const onError = error => finish(reject, error);
            const onExit = code => onError(new Error(`Recognition worker exited (code ${code}).`));
            const resume = () => {
                if (remaining === undefined) return;
                started = performance.now();
                timer = setTimeout(() => onError(new RecognitionTimeout()), remaining);
            };
            const onMessage = ({type, value, preparation}) => {
                if (type === 'done') finish(resolve, value);
                if (type === 'error') {
                    const error = new Error(value);
                    error.preparation = preparation;
                    onError(error);
                }
                if (type === 'pause') {
                    clearTimeout(timer);
                    remaining -= performance.now() - started;
                    if (remaining <= 0) onError(new RecognitionTimeout());
                }
                if (type === 'resume') resume();
                if (type === 'identifying') onIdentifying();
            };

            worker.on('message', onMessage);
            worker.once('error', onError);
            worker.once('exit', onExit);
            resume();
            worker.postMessage(payload);
        });
    }

    async prepare() {
        if (this.worker) return;
        this.worker = new Worker(new URL('./recognition-worker.mjs', import.meta.url));
        try {
            await this.request({type: 'prepare'});
        } catch (error) {
            await this.close();
            throw error;
        }
    }

    async read(file, extension, onIdentifying) {
        try {
            return await this.request({type: 'read', file, extension}, onIdentifying, 5000);
        } catch (error) {
            await this.close();
            throw error;
        }
    }

    async close() {
        const worker = this.worker;
        this.worker = undefined;
        await worker?.terminate();
    }
}
