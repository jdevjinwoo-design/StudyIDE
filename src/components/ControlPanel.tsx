'use client';
import { useSlideStore } from '@/store/useSlideStore';
import { apiManager, isTier1 } from '@/services/apiQueue';
import { extractSafeJSON } from '@/utils/jsonExtractor';
import { logger } from '@/utils/logger';

export default function ControlPanel() {
    const {
        pdfDoc, totalPages, pagesText, apiKey, setApiKey,
        isPipelineRunning, pipelineProgress, pipelineStatusTitle, pipelineStatusDetail,
        setPipelineStatus, setGlobalOverview, updateSlideData
    } = useSlideStore();

    const triggerSequentialUpdate = async () => {
        if (totalPages === 0) {
            alert("먼저 PDF를 업로드하세요.");
            return;
        }

        setPipelineStatus(true, 0, "진행중", "파이프라인 가동 중...");

        try {
            setPipelineStatus(true, 5, "진행중", "전체 문서 맥락 추출 중...");
            const allText = pagesText.map(p => `[Slide ${p.page}]\n${p.text}`).join('\n\n');

            const phase1Prompt = `당신은 방대한 교육 자료의 논리적 뼈대를 추출하는 '커리큘럼 설계 분석기'입니다. 
[분석 미션]
1. Core Objective: 가장 높은 층위의 교육 목적
2. Logical Flow: 서론-본론-결론의 논리 전개 방식
3. Architecture Mapping: 전체 맥락을 3문장 이내로 정리

[응답 규격 - CRITICAL]
오직 아래 스키마의 순수 JSON 본체만 반환하십시오. 마크다운 백틱 금지.
{
"globalContext": "여기에 전체 구조 관통 3문장 요약"
}
\n[문서 전체 텍스트]\n${allText}`;

            let phase1Res = await apiManager.enqueue(phase1Prompt);
            const cleanJsonStr = extractSafeJSON(phase1Res);
            const globalContext = JSON.parse(cleanJsonStr).globalContext;
            setGlobalOverview(globalContext);
            logger.success("Phase 1 (Global Context) 도출 완료");

            logger.info(`Phase 2 시작 모드: ${isTier1() ? "비동기 병렬 (Burst)" : "순차 대기열 (Sequential)"}`);

            const processSingleSlide = async (slideObj: any) => {
                const phase2Prompt = `당신은 학술 자료의 기저 원리(First Principles)를 해부하는 분석 엔진입니다. 

[분석 미션]
전체 문맥: ${globalContext}

위 맥락을 바탕으로 다음 [${slideObj.page}번] 슬라이드 단 1장에 대해서만 심층 분석을 수행하세요.
1. Logical Reasoning: 이 개념이 슬라이드에서 갖는 의의와 의미를 설명할 것.
2. Deep Analysis: 슬라이드의 내용을 바탕으로 내용을 상세분석할 것. 해당 슬라이드 내용의 특성을 분석하여 이에 맞는 deep analysis 를 제공할 것. 분량은 슬라이드의 정보량에 맞게 조절하시오. 연습문제가 있다면 문제별로 풀이방법을 제시하시오. 풀이방법은 최대한 pdf 내용에 입각하여 설명하시오.
3. Principle: PPT 내 개념이 왜 존재하고 기저에서 어떻게 작동하는지 설명할 것.
 

[슬라이드 ${slideObj.page} 텍스트]
${slideObj.text}

[응답 규격 - CRITICAL]
오직 아래의 단일 JSON 객체 구조만 반환하십시오.
{
"page": ${slideObj.page},
"summary": "마크다운 형식을 포함한 상세 분석 텍스트",
"relation": "전체 흐름 상 이 슬라이드의 역할"
}`;

                let res;
                if (isTier1()) {
                    res = await apiManager.executeDirect(phase2Prompt);
                } else {
                    res = await apiManager.enqueue(phase2Prompt);
                }

                try {
                    const cleanJson = extractSafeJSON(res);
                    const slideData = JSON.parse(cleanJson);
                    updateSlideData(slideData.page, {
                        status: 'analyzed',
                        summary: slideData.summary,
                        relation: slideData.relation
                    });
                    logger.success(`[Slide ${slideData.page}] 분석 완료`);
                } catch (e: any) {
                    logger.error(`[Slide ${slideObj.page}] 파싱 실패`, res);
                }
            };

            const pendingSlides = pagesText.filter(p => useSlideStore.getState().slidesData[p.page]?.status !== 'analyzed');
        
            if (pendingSlides.length === 0) {
                setPipelineStatus(false, 100, "분석 완료", "모든 슬라이드가 이미 분석되어 있습니다. 추가 작업이 없습니다.");
                return;
            }

            if (isTier1()) {
                setPipelineStatus(true, 50, "진행중", `총 ${pendingSlides.length}장 동시 연산 중... (기존 완료 항목 스킵)`);
                const promises = pendingSlides.map(p => processSingleSlide(p));
                await Promise.all(promises);
            } else {
                for (let i = 0; i < pendingSlides.length; i++) {
                    const slideObj = pendingSlides[i];
                    setPipelineStatus(true, 10 + Math.floor(((i + 1) / pendingSlides.length) * 90), "진행중", `미분석 항목 ${i + 1} / ${pendingSlides.length} 번 처리 중... (전체 중 ${slideObj.page}번 슬라이드)`);
                    await processSingleSlide(slideObj);
                }
            }

            setPipelineStatus(false, 100, "분석 완료", "총 처리 완료: 모든 슬라이드 분석이 종료되었습니다.");
            logger.success(`총 ${pendingSlides.length}장 맞춤형 분석 처리 종료`);

        } catch (error: any) {
            logger.error(`프로세스 실패: ${error.message}`);
            setPipelineStatus(false, 0, "오류 발생", "파이프라인이 중단되었습니다.");
        }
    };

    return (
        <div className="w-1/3 border-r border-slate-200 p-5 flex flex-col bg-slate-50/50 overflow-hidden">
            <h3 className="font-bold text-sm text-slate-800 mb-4 flex justify-between items-center shrink-0">
                <span><i className="fa-solid fa-gears text-slate-500 mr-2"></i>파이프라인 제어</span>
                <span id="global-status" className={`text-[10px] px-2 py-1 rounded-full font-medium ${isPipelineRunning ? 'bg-yellow-100 text-yellow-700 font-bold animate-pulse' : pipelineProgress === 100 ? 'bg-green-100 text-green-700 font-bold shadow-sm' : pipelineStatusTitle === "오류 발생" ? 'bg-red-100 text-red-700 font-bold shadow-sm' : 'bg-slate-200 text-slate-600'}`}>
                    {pipelineStatusTitle === "Standing by..." ? "대기중" : pipelineStatusTitle}
                </span>
            </h3>

            <div className="space-y-4 flex-1 pr-2 overflow-y-auto">
                <div>
                    <input
                        type="password"
                        id="api-key-input"
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg p-2.5 text-xs focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none shadow-sm"
                        placeholder="Google Gemini API Key"
                    />
                </div>

                <div>
                    <div className="flex justify-between items-center mb-1.5">
                        <span className="text-[10px] font-bold text-slate-500">전체 분석 진행률</span>
                        <div className="text-right">
                            <span id="progress-text" className="text-[10px] font-bold text-blue-600">{Math.floor(pipelineProgress)}%</span>
                        </div>
                    </div>
                    <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden shadow-inner mb-1">
                        <div id="progress-bar" className="bg-blue-600 h-2 rounded-full transition-all duration-300" style={{ width: `${pipelineProgress}%` }}></div>
                    </div>
                    <div id="progress-detail" className="text-[10px] text-slate-500 text-right truncate">{isPipelineRunning ? pipelineStatusDetail : (pipelineProgress === 100 ? "완료" : "대기 중")}</div>
                </div>
            </div>

            <button
                onClick={triggerSequentialUpdate}
                id="btn-update"
                className="mt-auto w-full shrink-0 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold py-3 px-4 rounded-xl text-sm transition-all shadow-md flex justify-center items-center disabled:opacity-50 disabled:grayscale"
                disabled={isPipelineRunning}
            >
                {isPipelineRunning ? (
                    <div className="loader mr-2 !border-white !border-t-transparent" style={{ border: '3px solid #f3f3f3', borderTop: '3px solid #3b82f6', borderRadius: '50%', width: '16px', height: '16px', animation: 'spin 1s linear infinite', display: 'inline-block', borderColor: 'transparent', borderTopColor: 'white' }}></div>
                ) : (
                    <i className="fa-solid fa-play mr-2"></i>
                )}
                {isPipelineRunning ? " 파이프라인 가동 중..." : " 순차적 상세 분석 파이프라인 가동"}
            </button>
        </div>
    );
}
