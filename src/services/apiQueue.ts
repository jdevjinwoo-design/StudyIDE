import { useSlideStore } from '@/store/useSlideStore';

const CONFIG = {
    IS_TIER_1: true // Set to true to bypass the 4.5s queue delay and do async burst
};

class ApiQueueManager {
    private queue: any[] = [];
    private isProcessing = false;
    private cooldownMs = 4500;
    private lastRequestTime = 0;

    async enqueue(prompt: string): Promise<string> {
        return new Promise((resolve, reject) => {
            this.queue.push({ prompt, resolve, reject });
            this.processQueue();
        });
    }

    private async processQueue() {
        if (this.isProcessing || this.queue.length === 0) return;
        this.isProcessing = true;
        
        const wait = Math.max(0, this.cooldownMs - (Date.now() - this.lastRequestTime));
        if (wait > 0) await new Promise(r => setTimeout(r, wait));
        
        const task = this.queue.shift();
        this.lastRequestTime = Date.now();
        
        try {
            const res = await this.executeFetch(task.prompt);
            task.resolve(res);
        } catch (e) {
            task.reject(e);
        } finally {
            this.isProcessing = false;
            this.processQueue();
        }
    }

    async executeDirect(prompt: string): Promise<string> {
        return await this.executeFetch(prompt);
    }

    private async executeFetch(prompt: string): Promise<string> {
        const customKey = useSlideStore.getState().apiKey;
        
        let attempts = 0;
        const maxRetries = 3;

        while (attempts < maxRetries) {
            try {
                const response = await fetch('/api/generate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ prompt, customKey })
                });

                if (!response.ok) {
                   const errData = await response.json();
                   if (response.status === 429 || response.status === 503) {
                       throw new Error(`Retryable: ${errData.error || response.status}`);
                   }
                   throw new Error(errData.error || "HTTP Error");
                }
                
                const data = await response.json();
                return data.text;
            } catch (err: any) {
                attempts++;
                if (err.message.includes('Retryable') && attempts < maxRetries) {
                    const delay = Math.pow(2, attempts) * 1000;
                    await new Promise(r => setTimeout(r, delay));
                } else {
                    throw err;
                }
            }
        }
        throw new Error("Max retries exceeded");
    }
    
    getQueueLength() {
        return this.queue.length;
    }
}

export const apiManager = new ApiQueueManager();
export const isTier1 = () => CONFIG.IS_TIER_1;
