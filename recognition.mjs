import {fork} from 'node:child_process';
import {performance} from 'node:perf_hooks';

const recognitionLimitSeconds = 60;

export class RecognitionTimeout extends Error {
    constructor() {
        super(`Recognition timed out after ${recognitionLimitSeconds} seconds.`);
    }
}

export class Recognition {
    child;

    request(payload, onIdentifying, limit) {
        const child = this.child;
        return new Promise((resolve, reject) => {
            let timer;
            let remaining = limit;
            let started;
            let finished = false;

            const finish = (callback, value) => {
                if (finished) return;
                finished = true;
                clearTimeout(timer);
                child.off('message', onMessage);
                child.off('error', onError);
                child.off('exit', onExit);
                callback(value);
            };
            const onError = error => finish(reject, error);
            const onExit = (code, signal) =>
                onError(new Error(`Recognition process exited (${signal ?? `code ${code}`}).`));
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

            child.on('message', onMessage);
            child.once('error', onError);
            child.once('exit', onExit);
            resume();
            child.send(payload, error => {
                if (error) onError(error);
            });
        });
    }

    async prepare() {
        if (this.child) return;
        this.child = fork(new URL('./recognition-worker.mjs', import.meta.url), {
            stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        });
        try {
            await this.request({type: 'prepare'});
        } catch (error) {
            await this.close();
            throw error;
        }
    }

    async read(file, extension, onIdentifying) {
        try {
            return await this.request({type: 'read', file, extension}, onIdentifying, recognitionLimitSeconds * 1000);
        } catch (error) {
            await this.close();
            throw error;
        }
    }

    async close() {
        const child = this.child;
        this.child = undefined;
        if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
        await new Promise((resolve, reject) => {
            child.once('exit', resolve);
            child.once('error', reject);
            child.kill('SIGKILL');
        });
    }
}
