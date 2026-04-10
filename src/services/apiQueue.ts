import { useSlideStore } from '@/store/useSlideStore';

const CONFIG = {
    IS_TIER_1: true // Set to true to bypass the 4.5s queue delay and do async burst
};

class ApiQueueManager {
    private queue: any[] = [];
    private isProcessing = false;
    private cooldownMs = 4500; // 상세 분석용 안전 쿨다운 (사용자 요청 유지)
    private lastRequestTime = 0;

    /**
     * 상세 분석 전용 대기열 (4.5초 간격 유지)
     */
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

    /**
     * Q&A 전용 스트리밍 (쿨다운 바이패스)
     */
    async stream(prompt: string, onChunk: (chunk: string) => void): Promise<string> {
        const customKey = useSlideStore.getState().apiKey;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 60000);

        try {
            const response = await fetch('/api/generate/stream', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt, customKey }),
                signal: controller.signal
            });

            if (!response.ok) throw new Error("Streaming API Error");

            const reader = response.body?.getReader();
            if (!reader) throw new Error("ReadableStream not supported");

            let fullText = "";
            const decoder = new TextDecoder();

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                const chunk = decoder.decode(value);
                const lines = chunk.split('\n');
                for (const line of lines) {
                    if (!line.trim() || line.startsWith('[') || line.startsWith(']')) continue;
                    const cleanLine = line.replace(/^,/, '').trim();
                    if (!cleanLine) continue;
                    
                    try {
                        const json = JSON.parse(cleanLine);
                        const textPart = json.candidates?.[0]?.content?.parts?.[0]?.text;
                        if (textPart) {
                            fullText += textPart;
                            onChunk(fullText);
                        }
                    } catch (e) {}
                }
            }
            return fullText;
        } finally {
            clearTimeout(timeoutId);
        }
    }

    async executeDirect(prompt: string): Promise<string> {
        return await this.executeFetch(prompt);
    }

    private async executeFetch(prompt: string): Promise<string> {
        const customKey = useSlideStore.getState().apiKey;
        
        let attempts = 0;
        const maxRetries = 5;

        while (attempts < maxRetries) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 45000); // 타임아웃 45초로 소폭 상향

            try {
                const response = await fetch('/api/generate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ prompt, customKey }),
                    signal: controller.signal
                });

                clearTimeout(timeoutId);

                if (!response.ok) {
                    const errData = await response.json().catch(() => ({ error: "AI 서버에 일시적인 장애가 발생했습니다." }));
                    
                    if ([429, 500, 503].includes(response.status)) {
                        throw new Error(`[Retryable] ${errData.error || response.status}`);
                    }
                    throw new Error(errData.error || "HTTP Error");
                }
                
                const data = await response.json();
                return data.text;
            } catch (err: any) {
                clearTimeout(timeoutId);
                attempts++;

                if (err.name === 'AbortError') {
                    console.warn(`[API] 요청 타임아웃 (${attempts}/${maxRetries})`);
                    if (attempts >= maxRetries) {
                        throw new Error("AI 응답 시간이 너무 길어 중단되었습니다. 작업량이 많을 수 있으니 잠시 후 다시 요청해 주세요.");
                    }
                } else if (err.message.includes('[Retryable]') && attempts < maxRetries) {
                    const delay = Math.pow(2, attempts) * 1500 + Math.random() * 500;
                    console.warn(`[API 서버 혼잡] ${err.message}. ${Math.round(delay)}ms 후 자동 재시도 중... (${attempts}/${maxRetries}/Active:${this.runningCount})`);
                    await new Promise(r => setTimeout(r, delay));
                } else {
                    const finalMessage = err.message.replace('[Retryable] ', '');
                    throw new Error(finalMessage || "서버 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.");
                }
            }
        }
        throw new Error("현재 AI 모델에 대한 수요가 매우 높아 응답이 어렵습니다. 잠시 후 다시 시도해 주십시오.");
    }
    
    getQueueLength() {
        return this.queue.length;
    }
}

export const apiManager = new ApiQueueManager();
export const isTier1 = () => CONFIG.IS_TIER_1;
