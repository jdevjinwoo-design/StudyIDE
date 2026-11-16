/**
 * "천천히 분석": OpenAI Batch API로 슬라이드 분석을 제출하고(입력·출력 50% 할인),
 * 나중에 결과를 가져와 반영합니다. 토큰 차감은 호출자가 제출 전에 수행하고,
 * 제출 실패·분석 실패분의 환불 장수는 이 모듈이 계산해 돌려줍니다.
 */
import { useSlideStore, type BatchJob } from '@/store/useSlideStore';
import { authHeaders } from '@/services/apiQueue';
import { prepareSlideRequest, applySlideResult } from '@/services/slideAnalyzer';
import { saveBatchJob } from '@/actions/projectActions';
import type { AnalysisMode } from '@/constants/arbitrarySettings';
import { logger } from '@/utils/logger';

// 서버리스 요청 본문 한도(약 4MB)를 넘지 않도록 묶음을 나눕니다.
const MAX_CHUNK_BYTES = 2_800_000;
const MAX_CHUNK_ITEMS = 25;

const customId = (page: number) => `slide-${page}`;
const pageOf = (id: string) => parseInt(id.replace('slide-', ''), 10);

async function batchHeaders() {
    const headers = await authHeaders();
    const customKey = useSlideStore.getState().apiKey;
    return customKey ? { ...headers, 'x-custom-key': customKey } : headers;
}

export interface SubmitResult {
    submittedPages: number[];
    failedPages: number[];
}

/**
 * 슬라이드들을 배치로 제출합니다. 일부 묶음만 실패하면 성공한 묶음은 그대로 진행하고
 * 실패한 슬라이드 번호를 failedPages로 돌려줍니다(호출자가 환불).
 */
export async function submitBatchAnalysis(
    pages: number[],
    mode: AnalysisMode,
    onProgress: (done: number, total: number, phase: 'prepare' | 'upload') => void
): Promise<SubmitResult> {
    const projectId = useSlideStore.getState().activeProjectId;
    if (!projectId) throw new Error("프로젝트가 열려 있지 않습니다.");

    const failedPages: number[] = [];
    const chunks: { items: any[]; pages: number[]; bytes: number }[] = [];
    let current = { items: [] as any[], pages: [] as number[], bytes: 0 };

    for (let i = 0; i < pages.length; i++) {
        const page = pages[i];
        try {
            const request = await prepareSlideRequest(page, mode);
            const item = { customId: customId(page), prompt: request.prompt, imageBase64: request.imageBase64, json: true };
            const bytes = request.prompt.length * 3 + (request.imageBase64?.length || 0) + 200;
            if (current.items.length > 0 && (current.bytes + bytes > MAX_CHUNK_BYTES || current.items.length >= MAX_CHUNK_ITEMS)) {
                chunks.push(current);
                current = { items: [], pages: [], bytes: 0 };
            }
            current.items.push(item);
            current.pages.push(page);
            current.bytes += bytes;
        } catch (err: any) {
            logger.error(`[Slide ${page}] 배치 요청 준비 실패: ${err?.message}`);
            failedPages.push(page);
        }
        onProgress(i + 1, pages.length, 'prepare');
    }
    if (current.items.length > 0) chunks.push(current);

    const job: BatchJob = { mode, createdAt: new Date().toISOString(), batches: [] };
    const headers = await batchHeaders();
    for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        try {
            const res = await fetch('/api/batch', {
                method: 'POST',
                headers,
                body: JSON.stringify({ items: chunk.items, customKey: useSlideStore.getState().apiKey || undefined })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.batchId) throw new Error(data.error || `HTTP ${res.status}`);
            job.batches.push({ id: data.batchId, pages: chunk.pages });
            // 묶음을 하나 제출할 때마다 저장: 도중에 탭이 닫혀도 이미 제출된 묶음을 잃지 않음
            await saveBatchJob(projectId, job);
            useSlideStore.getState().setBatchJob({ ...job, batches: [...job.batches] });
        } catch (err: any) {
            logger.error(`배치 묶음 ${i + 1}/${chunks.length} 제출 실패: ${err?.message}`);
            failedPages.push(...chunk.pages);
        }
        onProgress(i + 1, chunks.length, 'upload');
    }

    return { submittedPages: job.batches.flatMap(b => b.pages), failedPages };
}

export interface CheckResult {
    /** 아직 처리 중인 슬라이드 수 */
    remaining: number;
    /** 이번 확인에서 새로 반영된 슬라이드 수 */
    applied: number;
    /** 이번 확인에서 실패로 확정된 슬라이드 수 (호출자가 환불) */
    failed: number;
    mode: AnalysisMode;
    statusText: string;
}

let checking = false;

/** 진행 중인 배치의 상태를 확인하고, 끝난 묶음의 결과를 슬라이드에 반영합니다. */
export async function checkBatchJob(): Promise<CheckResult | null> {
    const { batchJob, activeProjectId } = useSlideStore.getState();
    if (!batchJob || !activeProjectId || checking) return null;
    checking = true;

    try {
        const headers = await batchHeaders();
        let job = batchJob;
        let applied = 0;
        let failed = 0;
        const statuses: string[] = [];

        for (const batch of batchJob.batches) {
            let data: any;
            try {
                const res = await fetch(`/api/batch?id=${encodeURIComponent(batch.id)}`, { headers });
                data = await res.json().catch(() => ({}));
                if (res.status === 404) {
                    // 배치가 사라졌거나 다른 계정의 것: 더 기다려도 결과가 오지 않으므로 실패로 확정
                    data = { done: true, status: 'failed', results: [] };
                } else if (!res.ok) {
                    throw new Error(data.error || `HTTP ${res.status}`);
                }
            } catch (err: any) {
                // 일시적 조회 실패: 작업은 그대로 두고 다음 확인 때 다시 시도
                logger.warn(`배치 상태 조회 실패 (${batch.id}): ${err?.message}`);
                statuses.push('조회 실패');
                continue;
            }

            if (!data.done) {
                const c = data.counts;
                statuses.push(c?.total ? `${c.completed}/${c.total}` : data.status);
                continue;
            }

            // 결과 반영 전에 작업 목록에서 먼저 제거·저장 → 같은 결과를 두 번 처리(이중 환불)하지 않도록
            job = { ...job, batches: job.batches.filter(b => b.id !== batch.id) };
            await saveBatchJob(activeProjectId, job.batches.length > 0 ? job : null);
            if (useSlideStore.getState().activeProjectId !== activeProjectId) return null;
            useSlideStore.getState().setBatchJob(job.batches.length > 0 ? job : null);

            const succeeded = new Set<number>();
            for (const result of (data.results || []) as any[]) {
                const page = pageOf(result.customId);
                if (!batch.pages.includes(page) || !result.text) continue;
                try {
                    applySlideResult(page, batchJob.mode, result.text, result.usage, { batch: true });
                    succeeded.add(page);
                } catch (err: any) {
                    logger.error(`[Slide ${page}] 배치 결과 파싱 실패: ${err?.message}`);
                }
            }
            applied += succeeded.size;
            failed += batch.pages.length - succeeded.size;
            if (data.status !== 'completed') {
                logger.warn(`배치 ${batch.id} 종료 상태: ${data.status}${data.batchError ? ` (${data.batchError})` : ''}`);
            }
        }

        const remaining = job.batches.reduce((sum, b) => sum + b.pages.length, 0);
        return { remaining, applied, failed, mode: batchJob.mode, statusText: statuses.join(', ') };
    } finally {
        checking = false;
    }
}

/** 진행 중인 배치 취소 요청. 실제 종료와 환불은 이후 checkBatchJob에서 확정됩니다. */
export async function cancelBatchJob(): Promise<void> {
    const { batchJob } = useSlideStore.getState();
    if (!batchJob) return;
    const headers = await batchHeaders();
    await Promise.all(batchJob.batches.map(async (batch) => {
        const res = await fetch(`/api/batch?id=${encodeURIComponent(batch.id)}`, { method: 'DELETE', headers });
        if (!res.ok && res.status !== 404) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || `HTTP ${res.status}`);
        }
    }));
}
