/**
 * 슬라이드 분석 실행 로직 (일괄 분석 / 개별 재분석 공용).
 * 토큰 차감·환불은 호출자가 담당하고, 여기서는 AI 호출과 결과 반영만 수행합니다.
 */
import { useSlideStore } from '@/store/useSlideStore';
import { apiManager, CancelledError } from '@/services/apiQueue';
import { getSlideImageBase64 } from '@/utils/slideImage';
import { buildSlideAnalysisPrompt, parseSlideAnalysis, buildGlobalContextPrompt } from '@/lib/ai/prompts';
import { extractSafeJSON } from '@/utils/jsonExtractor';
import type { AnalysisMode } from '@/constants/arbitrarySettings';
import { logger } from '@/utils/logger';

export type AnalyzeResult = { ok: true } | { ok: false; cancelled: boolean; error: string };

export const isFailedSummary = (summary?: string) => !!summary && summary.startsWith('⚠️');

export async function analyzeSlide(page: number, mode: AnalysisMode): Promise<AnalyzeResult> {
    const store = useSlideStore.getState();
    const { pagesText, targetLanguage, globalMetadata, aiProvider } = store;
    const index = pagesText.findIndex(p => p.page === page);
    const slideText = index >= 0 ? pagesText[index].text : '';
    const previous = store.slidesData[page];

    store.updateSlideData(page, { status: 'pending', summary: '분석 중...' }, { persist: false });

    const fail = (error: string, cancelled = false): AnalyzeResult => {
        // 이전에 성공한 분석이 있으면 그대로 복원하고, 없을 때만 오류 문구를 표시 (DB에는 저장하지 않음)
        const hadGoodResult = previous?.status === 'analyzed' && !isFailedSummary(previous.summary);
        useSlideStore.getState().updateSlideData(page, hadGoodResult
            ? { status: 'analyzed', summary: previous!.summary, relation: previous!.relation }
            : { status: 'pending', summary: cancelled ? '상세 분석이 필요합니다.' : `⚠️ 분석에 실패했습니다. 다시 시도해 주세요.\n\n*(상세 정보: ${error})*` },
            { persist: false });
        return { ok: false, cancelled, error };
    };

    try {
        const imageBase64 = await getSlideImageBase64(page);
        if (!imageBase64 && !slideText.trim()) {
            return fail("슬라이드 이미지와 텍스트를 모두 읽을 수 없습니다. PDF가 로드되었는지 확인해 주세요.");
        }

        const prompt = buildSlideAnalysisPrompt({
            mode,
            page,
            targetLanguage: targetLanguage || '한국어',
            slideText,
            prevText: index > 0 ? pagesText[index - 1].text : undefined,
            nextText: index >= 0 && index < pagesText.length - 1 ? pagesText[index + 1].text : undefined,
            transcript: useSlideStore.getState().slidesData[page]?.transcript,
            globalContext: globalMetadata.overview,
            chapterMap: globalMetadata.chapterMap,
            hasImage: !!imageBase64
        });

        const result = await apiManager.enqueue(prompt, { imageBase64, json: true });
        const parsed = parseSlideAnalysis(result.text);

        useSlideStore.getState().updateSlideData(page, {
            status: 'analyzed',
            summary: parsed.summary,
            relation: parsed.relation,
            input_tokens: result.usage?.promptTokenCount,
            output_tokens: result.usage?.candidatesTokenCount,
            // 프롬프트 전문 대신 재현에 필요한 메타데이터만 보관 (DB·로컬 캐시 용량 절약)
            request: { provider: aiProvider, mode, hasImage: !!imageBase64, promptChars: prompt.length },
            response: undefined,
            method: mode
        });
        return { ok: true };
    } catch (err: any) {
        if (err instanceof CancelledError) return fail(err.message, true);
        logger.error(`[Slide ${page}] 분석 실패: ${err?.message}`);
        return fail(err?.message || '알 수 없는 오류');
    }
}

/**
 * deep 모드용 강의 전체 맥락(요약 + 목차 지도). 이미 있으면 재사용하고 없을 때만 1회 호출합니다.
 */
export async function ensureGlobalContext(): Promise<void> {
    const { globalMetadata, pagesText, targetLanguage } = useSlideStore.getState();
    if (globalMetadata.overview && globalMetadata.overview !== '데이터 없음' && globalMetadata.chapterMap) {
        logger.info("전체 맥락: 기존 문서 맥락 및 목차 지도 재사용");
        return;
    }

    const allText = pagesText.map(p => `[Slide ${p.page}]\n${p.text}`).join('\n\n');
    const result = await apiManager.enqueue(buildGlobalContextPrompt(allText, targetLanguage || '한국어'), { json: true });
    const parsed = JSON.parse(extractSafeJSON(result.text));

    const chapters = Array.isArray(parsed.chapters) ? parsed.chapters : [];
    const chapterSummary = chapters.map((ch: any, i: number) =>
        `${i + 1}. ${ch.chapter_name} (${ch.slides}) — ${ch.core_concept}`
    ).join('\n');
    const displayOverview = `${parsed.globalContext || ''}\n\n📑 목차 흐름:\n${chapterSummary}`;

    useSlideStore.getState().setGlobalOverview(displayOverview, JSON.stringify(chapters, null, 2));
    logger.success("전체 맥락(Global Context & Chapter Map) 도출 완료");
}
