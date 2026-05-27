import { useSlideStore } from '@/store/useSlideStore';
import { apiManager, isTier1 } from '@/services/apiQueue';
import { extractSafeJSON } from '@/utils/jsonExtractor';
import { uploadProjectTranscript, deductTokensAction, getUserTokensAction, rechargeTokensAction, refundTokensAction } from '@/actions/projectActions';
import { logger } from '@/utils/logger';
import { createPDFInstance, captureAndAddToPDF } from '@/utils/pdfExporter';
import { useState } from 'react';
import { ExportBuffer } from './ExportBuffer';
import { generateHTMLExportString } from '@/utils/htmlExporter';
import { ARBITRARY_SETTINGS } from '@/constants/arbitrarySettings';
import { ANALYSIS_METHOD_COSTS } from '@/constants/aiModels';

export default function ControlPanel() {
    const {
        pdfDoc, totalPages, pagesText, apiKey, setApiKey, slidesData, globalMetadata,
        isPipelineRunning, pipelineProgress, pipelineStatusTitle, pipelineStatusDetail,
        setPipelineStatus, setGlobalOverview, updateSlideData, activeProjectId,
        hasSourceTranscript, setHasSourceTranscript, analysisMode, setAnalysisMode,
        targetLanguage, setTargetLanguage, tokens, setTokens, aiProvider, setAiProvider
    } = useSlideStore();

    const [isExporting, setIsExporting] = useState(false);
    const [isExportingHTML, setIsExportingHTML] = useState(false);
    const [exportData, setExportData] = useState<{
        pageNum: number;
        slideImg: string | null;
        analysisText: string;
    } | null>(null);

    const handleExportPDF = async () => {
        if (totalPages === 0 || !pdfDoc) return;

        const confirmed = confirm(`전체 ${totalPages}장의 학습 리포트를 생성하시겠습니까? (약 ${Math.ceil(totalPages * 1.5)}초 소요)`);
        if (!confirmed) return;

        setIsExporting(true);
        setPipelineStatus(true, 0, "PDF 리포트 생성 중", "고해상도 이미지 렌더링 및 캡처 중...");

        try {
            const doc = createPDFInstance();

            for (let i = 0; i < totalPages; i++) {
                const pageNum = i + 1;
                setPipelineStatus(true, Math.floor((pageNum / totalPages) * 100), "리포트 생성 중", `${pageNum} / ${totalPages} 페이지 처리 중...`);

                // 1. 슬라이드 이미지 렌더링 (Scale 2.0 고해상도)
                const page = await pdfDoc.getPage(pageNum);
                const viewport = page.getViewport({ scale: 2.0 });
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                canvas.height = viewport.height;
                canvas.width = viewport.width;
                await page.render({ canvasContext: ctx!, viewport }).promise;
                const slideImg = canvas.toDataURL('image/jpeg', 0.95);

                const slideAnalysis = slidesData[pageNum]?.summary || "해당 슬라이드에 대한 분석 데이터가 아직 없습니다.";

                // 2. 버퍼 상태 업데이트 (ExportBuffer 렌더링 트리거)
                setExportData({
                    pageNum,
                    slideImg,
                    analysisText: slideAnalysis
                });

                // 3. React 렌더링 및 수식 로딩을 위해 잠시 대기 (속도 최적화: 800ms -> 250ms)
                await new Promise(resolve => setTimeout(resolve, 250));

                // 4. 버퍼 DOM 캡처 및 PDF 추가
                await captureAndAddToPDF(doc, 'pdf-export-buffer', i === 0);
            }

            doc.save("학습_정리_리포트.pdf");
            logger.success("프리미엄 학습 리포트가 성공적으로 생성되었습니다.");
        } catch (err: any) {
            logger.error(`PDF 생성 중 오류 발생: ${err.message}`);
            console.error(err);
        } finally {
            setIsExporting(false);
            setExportData(null);
            setPipelineStatus(false, 100, "완료", "리포트 생성이 종료되었습니다.");
        }
    };

    const handleExportHTML = async () => {
        if (totalPages === 0 || !pdfDoc) return;

        const confirmed = confirm(`전체 ${totalPages}장의 HTML 학습 리포트를 생성하시겠습니까?`);
        if (!confirmed) return;

        setIsExportingHTML(true);
        setPipelineStatus(true, 0, "HTML 리포트 생성 중", "고해상도 이미지 렌더링 및 HTML 변환 중...");

        try {
            const slidesList = [];

            for (let i = 0; i < totalPages; i++) {
                const pageNum = i + 1;
                setPipelineStatus(true, Math.floor((pageNum / totalPages) * 100), "HTML 리포트 생성 중", `${pageNum} / ${totalPages} 페이지 처리 중...`);

                // 1. 슬라이드 이미지 렌더링 (Scale 2.0 고해상도)
                const page = await pdfDoc.getPage(pageNum);
                const viewport = page.getViewport({ scale: 2.0 });
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                canvas.height = viewport.height;
                canvas.width = viewport.width;
                await page.render({ canvasContext: ctx!, viewport }).promise;
                const slideImg = canvas.toDataURL('image/jpeg', 0.95);

                const slideAnalysis = slidesData[pageNum]?.summary || "해당 슬라이드에 대한 분석 데이터가 아직 없습니다.";

                slidesList.push({
                    pageNum,
                    slideImg,
                    analysisText: slideAnalysis
                });
            }

            // Generate HTML content
            const projectNameText = activeProjectId ? `프로젝트 학습 리포트` : "학습 리포트";
            const htmlContent = generateHTMLExportString(
                projectNameText,
                slidesList,
                globalMetadata.overview
            );

            // Download file
            const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `${projectNameText.replace(/\s+/g, '_')}_정리.html`);
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            logger.success("프리미엄 HTML 학습 리포트가 성공적으로 생성되었습니다.");
        } catch (err: any) {
            logger.error(`HTML 생성 중 오류 발생: ${err.message}`);
            console.error(err);
        } finally {
            setIsExportingHTML(false);
            setPipelineStatus(false, 100, "완료", "리포트 생성이 종료되었습니다.");
        }
    };

    const triggerSequentialUpdate = async () => {
        if (totalPages === 0) {
            alert("먼저 PDF를 업로드하세요.");
            return;
        }

        const sData = useSlideStore.getState().slidesData;
        const currentMode = ARBITRARY_SETTINGS.FORCE_LITE_MODE ? 'lite' : analysisMode;
        
        // 미분석 슬라이드 뿐만 아니라 이전에 실패(⚠️ 또는 에러 문구)했던 슬라이드도 다시 일괄 분석 대상에 포함시킵니다.
        const pendingSlides = pagesText.filter(p => {
            const d = sData[p.page];
            if (!d) return true;
            if (d.status !== 'analyzed') return true;
            
            const hasError = d.summary.includes('⚠️') || 
                             d.summary.includes('실패했습니다') || 
                             d.summary.includes('오류가 발생했습니다') ||
                             d.summary.includes('실패') || 
                             d.summary.includes('파싱');
            return hasError;
        });

        if (pendingSlides.length === 0) {
            alert("모든 슬라이드가 이미 분석되어 있습니다. 추가 작업이 없습니다.");
            return;
        }

        const hasAnyTranscript = Object.values(sData).some(d => d.transcript && d.transcript.trim().length > 0);

        if (!hasAnyTranscript && currentMode === 'deep') {
            const proceedWithoutTranscript = confirm(
                "📌 매핑된 강의록 대본이 없습니다.\n\n" +
                "대본이 없으면 슬라이드 텍스트만으로 분석을 진행합니다.\n" +
                "(대본을 먼저 업로드하면 영상의 맥락과 교수님의 강조점이 분석에 반영되어 훨씬 정확해집니다.)\n\n" +
                "이대로 분석을 시작할까요?"
            );
            if (!proceedWithoutTranscript) {
                logger.info("강의록 업로드를 위해 분석이 취소되었습니다.");
                return;
            }
        }

        const perSlideCost = ANALYSIS_METHOD_COSTS[currentMode as 'lite' | 'deep'] || 10;
        const totalCost = pendingSlides.length * perSlideCost;

        const confirmMsg = `총 ${pendingSlides.length}장의 미분석 슬라이드를 분석합니다.\n[${currentMode === 'lite' ? '경제형 이미지 분석' : '프리미엄 텍스트 분석'} 모드]\n\n필요 토큰: ${totalCost}개 (잔여: ${tokens.remaining}개)\n\n파이프라인을 가동하시겠습니까?`;

        if (!confirm(confirmMsg)) {
            logger.info("파이프라인 가동이 취소되었습니다.");
            return;
        }

        // 토큰 차감 수행 및 잔여 토큰 확인
        if (tokens.remaining < totalCost) {
            alert(`잔여 토큰이 부족합니다.\n분석 필요 토큰: ${totalCost}개\n현재 잔여 토큰: ${tokens.remaining}개\n\n우측 하단의 충전 버튼을 통해 무료 토큰을 충전할 수 있습니다.`);
            logger.error(`토큰 부족으로 분석 중단 (필요: ${totalCost}, 보유: ${tokens.remaining})`);
            return;
        }

        setPipelineStatus(true, 0, "토큰 차감 중", "분석 토큰을 차감하고 있습니다...");
        try {
            const deductResult = await deductTokensAction(currentMode as 'lite' | 'deep', pendingSlides.length);
            if (deductResult && deductResult.success) {
                setTokens({
                    purchased: tokens.purchased,
                    remaining: deductResult.remaining
                });
                logger.success(`토큰 차감 완료: ${deductResult.deducted} 토큰 차감 (잔액: ${deductResult.remaining}개)`);
            }
        } catch (deductErr: any) {
            alert(`토큰 차감 오류: ${deductErr.message}`);
            logger.error(`토큰 차감 처리 중 오류가 발생했습니다: ${deductErr.message}`);
            setPipelineStatus(false, 0, "오류 발생", "토큰 차감 실패");
            return;
        }

        setPipelineStatus(true, 0, "진행중", "파이프라인 가동 중...");

        try {
            const existingOverview = useSlideStore.getState().globalMetadata.overview;
            const existingChapterMap = useSlideStore.getState().globalMetadata.chapterMap;
            let globalContext: string = "";
            let chapterMapStr: string = "";
            const currentMode = ARBITRARY_SETTINGS.FORCE_LITE_MODE ? 'lite' : analysisMode;

            if (currentMode === 'lite') {
                logger.info("Phase 1 스킵: Lite (이미지 분석) 모드 작동 중");
                setPipelineStatus(true, 10, "진행중", "경량 모드로 상세 분석을 준비합니다...");
            } else if (existingOverview && existingOverview !== "데이터 없음" && existingChapterMap) {
                // Phase 1 스킵 — 기존 캐시 사용
                globalContext = existingOverview;
                chapterMapStr = existingChapterMap;
                logger.info("Phase 1 스킵: 기존 문서 맥락 및 목차 지도 재사용");
                setPipelineStatus(true, 10, "진행중", "기존 맥락 데이터 재사용 중...");
            } else {
                // Phase 1 실행 — 전체 문맥 + Chapter Map 생성
                setPipelineStatus(true, 5, "진행중", "전체 문서 맥락 추출 중...");
                const allText = pagesText.map(p => `[Slide ${p.page}]\n${p.text}`).join('\n\n');

                const phase1Prompt = `당신은 방대한 교육 자료의 논리적 뼈대를 추출하는 '커리큘럼 설계 분석기'입니다. 
[분석 미션]
1. Core Objective: 가장 높은 층위의 교육 목적
2. Logical Flow: 서론-본론-결론의 논리 전개 방식
3. Architecture Mapping: 전체 흐름을 챕터 단위로 목차 매핑

[응답 규격 - CRITICAL]
오직 아래 스키마의 순수 JSON 본체만 반환하십시오. 마크다운 백틱 금지.
출력되는 모든 "globalContext"와 "core_concept" 및 기타 설명 텍스트는 반드시 **${targetLanguage}**로 작성되어야 합니다.
{
"globalContext": "여기에 전체 구조 관통 3문장 요약",
"chapters": [
  { "chapter_name": "챕터명", "slides": "시작~끝번호", "core_concept": "해당 챕터의 핵심 개념" }
]
}
\n[문서 전체 텍스트]\n${allText}`;

                const phase1Result = await apiManager.enqueue(phase1Prompt);
                const phase1Res = phase1Result.text;
                const cleanJsonStr = extractSafeJSON(phase1Res);
                const parsedPhase1 = JSON.parse(cleanJsonStr);

                globalContext = parsedPhase1.globalContext;
                const chapters = parsedPhase1.chapters || [];
                chapterMapStr = JSON.stringify(chapters, null, 2);

                // 사람이 읽기 좋은 형태로 변환하여 UI에 표시
                const chapterSummary = chapters.map((ch: any, i: number) =>
                    `${i + 1}. ${ch.chapter_name} (${ch.slides}) — ${ch.core_concept}`
                ).join('\n');
                const displayOverview = `${globalContext}\n\n📑 목차 흐름:\n${chapterSummary}`;
                setGlobalOverview(displayOverview, chapterMapStr);

                // chapterMap 캐시 저장
                useSlideStore.setState((state) => ({
                    globalMetadata: { ...state.globalMetadata, chapterMap: chapterMapStr }
                }));

                logger.success("Phase 1 (Global Context & Chapter Map) 도출 완료");
            }

            logger.info(`Phase 2 시작 모드: ${isTier1() ? "비동기 병렬 (Burst)" : "순차 대기열 (Sequential)"}`);

            let sharedCacheName: string | undefined = undefined;
            if (currentMode === 'deep') {
                try {
                    const sharedContextText = `[거시적 문맥 (목차 지도)]\n전체 요약: ${globalContext}\n전체 목차 흐름도(Chapter Map):\n${chapterMapStr}`;
                    const cacheRes = await fetch('/api/cache', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ text: sharedContextText, customKey: apiKey })
                    });
                    const cacheData = await cacheRes.json();
                    if (cacheData.cached && cacheData.cacheName) {
                        sharedCacheName = cacheData.cacheName;
                        logger.info(`Context Caching 적용 완료 (Token: ${cacheData.tokenCount})`);
                    } else {
                        logger.info(`Context Caching 스킵: ${cacheData.reason}`);
                    }
                } catch (err) {
                    logger.error("Context Caching 초기화 실패, 일반 모드로 진행합니다.");
                }
            }

            const handleSingleSlideRefund = async (pageNo: number) => {
                try {
                    const refundResult = await refundTokensAction(currentMode as 'lite' | 'deep', 1);
                    const currentTokens = useSlideStore.getState().tokens;
                    useSlideStore.getState().setTokens({
                        purchased: currentTokens.purchased,
                        remaining: refundResult.remaining
                    });
                    logger.success(`[Slide ${pageNo}] 분석 실패로 1개 슬라이드 분량 토큰 보상 완료 (+${refundResult.refunded} 토큰)`);
                } catch (refundErr: any) {
                    logger.error(`[Slide ${pageNo}] 토큰 보상 실패: ${refundErr.message}`);
                }
            };

            const processSingleSlide = async (slideObj: any) => {
                const currentIndex = pagesText.findIndex(p => p.page === slideObj.page);
                const prevSlide = currentIndex > 0 ? pagesText[currentIndex - 1] : null;
                const nextSlide = currentIndex < pagesText.length - 1 ? pagesText[currentIndex + 1] : null;
                const slideTranscript = useSlideStore.getState().slidesData[slideObj.page]?.transcript || '';

                let phase2Prompt = '';
                let imageBase64: string | undefined = undefined;

                if (currentMode === 'lite') {
                    const canvas = document.querySelector(`canvas[data-page="${slideObj.page}"]`) as HTMLCanvasElement;
                    if (canvas) {
                        imageBase64 = canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
                    }
                    phase2Prompt = `당신은 핵심만 간결하게 짚어주는 학습 요약기입니다.
첨부된 슬라이드 이미지를 분석하고 핵심 내용을 추출하십시오.
단, 이미지 내에 질문이나 연습문제가 포함되어 있다면 반드시 그에 대한 명확한 답변이나 풀이 과정을 요약에 포함시키십시오.

[응답 규격 - CRITICAL]
오직 아래의 단일 JSON 객체 구조만 반환하십시오.
출력되는 모든 "summary" 내용과 "relation" 텍스트는 반드시 **${targetLanguage}**로 작성되어야 합니다.
{
"slide_id": "SLIDE_${slideObj.page}_REF",
"summary": "반드시 구조화된 마크다운(제목, 글머리 기호, 굵은 글씨, 하이라이트 등)을 사용하여 가독성 높게 작성된 슬라이드 핵심 요약 및 문제 풀이",
"relation": "핵심 개념 키워드 나열"
}`;
                } else {
                    const contextPart = sharedCacheName
                        ? ""
                        : `[거시적 문맥 (목차 지도)]\n전체 요약: ${globalContext}\n전체 목차 흐름도(Chapter Map):\n${chapterMapStr}\n`;

                    phase2Prompt = `당신은 학술 자료의 기저 원리(First Principles)를 해부하고 교수님의 강의 의도를 분석하는 학습 보조 엔진입니다. 

${contextPart}
 위 거시적 문맥(목차 지도)을 바탕으로, 다음 [${slideObj.page}번] 슬라이드가 목차 상 어디에 위치하는지 파악하며 단 1장에 대해서만 심층 분석을 수행하세요.

[분석 및 서술 가이드라인]
1. 슬라이드 성격에 따른 분량 조절:
   - 제목, 목차, Q&A 등 정보량이 적은 슬라이드는 아주 간결하게 처리하십시오.
   - 정보가 집약된 본문 슬라이드는 강의록과 결합하여 심층 분석하십시오.
2. **교수 강조점 및 뉘앙스 분석 (강의록이 있는 경우)**:
   - 교수님이 특별히 목소리 높여 강조하거나 시간을 할애한 부분은 "중요"임을 명시하며 상세히 서술하십시오.
   - 반대로 "참고만 하라"거나 가볍게 언급한 부분은 비중을 낮춰 실질적인 학습 우선순위를 제시하십시오.
3. **추가 개념 설명 (명확한 구분)**:
   - 슬라이드(PPT)에는 언급되지 않았으나, 강의록을 통해 파악된 이해에 필수적인 개념적 배경이나 보완 지식이 있다면, 반드시 상세 분석 하단에 **"### 📚 추가 개념 설명"** 이라는 제목을 명시하고 그 아래에 상세히 서술하십시오.
4. **연습문제 풀이 (조건부 수행)**:
   - 슬라이드 내에 **실제 연습문제나 예제**가 포함되어 있는 경우, 단계별로 상세한 풀이 과정을 제공하십시오.
   - 단, 슬라이드에 명시적인 연습문제가 **확인되지 않는다면 절대 임의로 풀이를 생성하거나 지어내지 마십시오.**
5. Logical Reasoning & Principle: 이 개념이 왜 중요한지, 기저 원리가 무엇인지, 그리고 "목차 지도" 상에서 앞뒤 챕터와 어떤 논리적 연결고리를 갖는지 설명하십시오.

${prevSlide ? `[이전 슬라이드 ${prevSlide.page} 참고용 텍스트]\n${prevSlide.text}\n` : ''}
[현재 타겟 슬라이드 ${slideObj.page} 텍스트]
${slideObj.text}
${nextSlide ? `\n[다음 슬라이드 ${nextSlide.page} 참고용 텍스트]\n${nextSlide.text}\n` : ''}

${slideTranscript ? `[💥핵심 분석 소스: 교수님의 실제 수업 강의록]\n${slideTranscript}\n` : ''}

[응답 규격 - CRITICAL]
오직 아래의 단일 JSON 객체 구조만 반환하십시오.
출력되는 모든 "summary" 내용과 "relation" 텍스트는 반드시 **${targetLanguage}**로 작성되어야 합니다.
{
"slide_id": "SLIDE_${slideObj.page}_REF",
"summary": "반드시 구조화된 마크다운(## 제목, - 글머리 기호, **굵은 글씨**, > 인용구 등)을 사용하여 가독성 높게 작성된 심층 분석 텍스트 (추가 개념 필요 시 하단에 별도 섹션 포함)",
"relation": "학습 흐름(목차 지도) 속에서 이 슬라이드의 위치와 앞뒤 인과관계"
}`;
                }

                let result;
                try {
                    if (isTier1()) {
                        result = await apiManager.executeDirect(phase2Prompt, imageBase64, sharedCacheName);
                    } else {
                        result = await apiManager.enqueue(phase2Prompt, imageBase64, sharedCacheName);
                    }
                } catch (apiErr: any) {
                    logger.error(`[Slide ${slideObj.page}] API 호출 실패: ${apiErr.message}`);
                    // status를 pending(미완료)으로 롤백하여 다시 시도할 수 있게 처리
                    updateSlideData(slideObj.page, { 
                        status: 'pending', 
                        summary: `⚠️ 분석 중 API 호출에 실패했습니다. 다시 시도해 주세요.\n\n*(상세 정보: ${apiErr.message})*` 
                    });
                    await handleSingleSlideRefund(slideObj.page);
                    return;
                }

                try {
                    const cleanJson = extractSafeJSON(result.text);
                    const slideData = JSON.parse(cleanJson);
                    const usage = result.usage;

                    updateSlideData(slideObj.page, {
                        status: 'analyzed',
                        summary: slideData.summary,
                        relation: slideData.relation,
                        input_tokens: usage?.promptTokenCount,
                        output_tokens: usage?.candidatesTokenCount,
                        request: { prompt: phase2Prompt, imageBase64: imageBase64 ? "(omitted)" : undefined },
                        response: slideData,
                        method: currentMode
                    });
                    logger.success(`[Slide ${slideObj.page}] 분석 완료`);
                } catch (e: any) {
                    // JSON 파싱 실패 시, 복구 시도 (정규식 기반 강제 추출)
                    logger.warn(`[Slide ${slideObj.page}] 표준 JSON 파싱 실패, 강제 복구를 시도합니다.`);
                    try {
                        const rawText = result.text;
                        const summaryMatch = rawText.match(/"summary"\s*:\s*"([\s\S]*?)"\s*,\s*"relation"/);
                        const relationMatch = rawText.match(/"relation"\s*:\s*"([\s\S]*?)"/);

                        if (summaryMatch && relationMatch) {
                            const recoveredSummary = summaryMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
                            const recoveredRelation = relationMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');

                            updateSlideData(slideObj.page, {
                                status: 'analyzed',
                                summary: recoveredSummary,
                                relation: recoveredRelation,
                                method: currentMode
                            });
                            logger.success(`[Slide ${slideObj.page}] 텍스트 강제 복구 및 분석 완료`);
                        } else {
                            throw new Error("정규식 복구 실패");
                        }
                    } catch (recoveryErr: any) {
                        logger.error(`[Slide ${slideObj.page}] 파싱 및 복구 실패`, result.text);
                        // status를 pending(미완료)으로 롤백하여 다시 시도할 수 있게 처리
                        updateSlideData(slideObj.page, { 
                            status: 'pending', 
                            summary: `⚠️ 분석 결과를 구조화된 데이터로 파싱하는 데 실패했습니다. 다시 시도해 주세요.\n\n*(상세 정보: ${recoveryErr?.message || 'JSON 추출 오류'})*` 
                        });
                        await handleSingleSlideRefund(slideObj.page);
                    }
                }
            };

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

    const handleTranscriptUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (totalPages === 0) {
            alert("먼저 좌측 상단 패널에서 PDF를 업로드하여 전체 슬라이드 구조를 생성해주세요.");
            return;
        }

        const reader = new FileReader();
        reader.onload = async (ev) => {
            const text = ev.target?.result as string;
            const charCount = text.length;
            const preview = text.substring(0, 100).replace(/\n/g, ' ');

            const confirmed = confirm(
                `📄 대본 파일: ${file.name}\n` +
                `📏 길이: ${charCount.toLocaleString()}자\n` +
                `🔍 미리보기: "${preview}..."\n\n` +
                `이 대본을 ${totalPages}개 슬라이드에 AI 자동 매핑하시겠습니까?\n` +
                `(Gemini API 호출 1회, 예상 비용 100~200원)`
            );

            if (confirmed) {
                // 1. 서버에 원본 대본 파일 저장
                if (activeProjectId) {
                    const formData = new FormData();
                    formData.append('file', file);
                    uploadProjectTranscript(activeProjectId, formData)
                        .then(res => {
                            if (res.success) setHasSourceTranscript(true);
                        })
                        .catch(e => console.error("Transcript upload failed:", e));
                }

                // 2. AI 매핑 시작
                await runTranscriptMapping(text);
            }
        };
        reader.readAsText(file);
    };

    const runTranscriptMapping = async (text: string) => {
        try {
            setPipelineStatus(true, 10, "대본 파싱 중", "대본 분석 및 청크 분할 중...");

            // Chunking
            let chunks = text.split(/\n\n+/).map(t => t.trim()).filter(t => t.length > 10);
            if (chunks.length < 5) {
                const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];
                chunks = [];
                let currentChunk = "";
                for (let s of sentences) {
                    currentChunk += s + " ";
                    if (currentChunk.length > 300) {
                        chunks.push(currentChunk.trim());
                        currentChunk = "";
                    }
                }
                if (currentChunk.trim().length > 0) chunks.push(currentChunk.trim());
            }

            const transcriptData = chunks.map((c, idx) => `[청크 ${idx + 1}]\n${c}`).join('\n\n');
            const slideFullData = pagesText.map(p => `[Slide ${p.page}]\n${p.text}`).join('\n');

            const mappingPrompt = `당신은 강의 내용을 분석해 슬라이드에 타이밍을 맞춰주는 매핑 엔진입니다.
아래에 열거된 [교수 강의 대본 청크]들과 [프레젠테이션 슬라이드 내용]이 주어집니다.
대본의 내용을 파악하여, 각 대본 청크가 논리적으로 어느 슬라이드 페이지 번호에 해당하는지 매핑하십시오.
하나의 슬라이드가 여러 대본 청크를 가질 수 있습니다.

[응답 규격 - CRITICAL]
오직 순수 JSON 본체만 반환하십시오. 마크다운 백틱 금지. 거절 구문 금지.
{
  "mappings": {
    "1": [1, 2],
    "2": [3, 4, 5]
  }
}

[교수 강의 대본 청크]
${transcriptData}

[프레젠테이션 슬라이드 내용]
${slideFullData}`;

            setPipelineStatus(true, 40, "AI 대본 인덱스 매핑", `총 ${chunks.length}개의 대본 청크를 매핑 중입니다... (10~30초 소요)`);

            let res;
            if (isTier1()) {
                res = await apiManager.executeDirect(mappingPrompt);
            } else {
                res = await apiManager.enqueue(mappingPrompt);
            }

            const cleanJsonStr = extractSafeJSON(res.text);
            const parsed = JSON.parse(cleanJsonStr);
            const mappings = parsed.mappings || {};

            setPipelineStatus(true, 80, "매핑 병합 중", "매핑된 데이터를 슬라이드에 결합하고 있습니다.");

            for (const slidePageStr of Object.keys(mappings)) {
                const pageNum = parseInt(slidePageStr);
                const chunkIds = mappings[slidePageStr] || [];

                const mappedText = chunkIds
                    .map((id: number) => chunks[id - 1])
                    .filter((c: string) => c)
                    .join('\n\n');

                if (mappedText) {
                    updateSlideData(pageNum, { transcript: mappedText });
                }
            }

            setPipelineStatus(false, 100, "매핑 완료", "대본이 성공적으로 각 슬라이드에 연결되었습니다. 이제 상세 분석을 가동해보세요.");
            logger.success(`대본 매핑 완료 (총 ${chunks.length}개 청크 처리)`);
        } catch (error: any) {
            setPipelineStatus(false, 0, "오류 발생", error.message);
            logger.error(`대본 매핑 실패: ${error.message}`);
        }
    };

    return (
        <div className="w-1/3 border-r border-slate-200 p-4 flex flex-col bg-slate-50/50 overflow-y-auto custom-scrollbar">
            <h3 className="font-bold text-sm text-slate-800 mb-3 flex justify-between items-center shrink-0">
                <span><i className="fa-solid fa-gears text-slate-500 mr-2"></i>파이프라인 제어</span>
                <span id="global-status" className={`text-[10px] px-2 py-1 rounded-full font-medium ${isPipelineRunning ? 'bg-yellow-100 text-yellow-700 font-bold animate-pulse' : pipelineProgress === 100 ? 'bg-green-100 text-green-700 font-bold shadow-sm' : pipelineStatusTitle === "오류 발생" ? 'bg-red-100 text-red-700 font-bold shadow-sm' : 'bg-slate-200 text-slate-600'}`}>
                    {pipelineStatusTitle === "Standing by..." ? "대기중" : pipelineStatusTitle}
                </span>
            </h3>

            <div className="space-y-3 flex-1 pr-0.5">
                {/* 1. 교수 강의록(대본) 자동 매핑 */}
                <div className="bg-white p-3 rounded-xl border border-slate-200 relative shadow-sm">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center justify-between">
                        <span className="flex items-center">
                            <i className="fa-solid fa-microphone-lines mr-1.5 text-green-600"></i>교수 강의록(대본) 자동 매핑
                        </span>
                        {hasSourceTranscript && (
                            <span className="text-[9px] bg-green-100 text-green-700 px-1.5 py-0.5 rounded-md border border-green-200 flex items-center">
                                <i className="fa-solid fa-check-circle mr-1"></i>저장됨
                            </span>
                        )}
                    </label>
                    <p className="text-[10px] text-slate-500 mb-2 leading-tight">강의 스크립트(.txt)를 업로드하면 AI가 전체 맥락을 읽고 각 슬라이드에 정확히 매핑합니다.</p>
                    <input
                        type="file"
                        accept=".txt"
                        onChange={handleTranscriptUpload}
                        disabled={isPipelineRunning}
                        className="block w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2 file:rounded-lg file:border-0 file:text-[10px] file:font-semibold file:bg-green-100 file:text-green-800 hover:file:bg-green-200 cursor-pointer border border-slate-200 rounded-lg disabled:opacity-50"
                    />
                </div>


                {/* AI 엔진 및 모델 선택 */}
                <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1.5 flex items-center">
                        <i className="fa-solid fa-microchip text-indigo-600 mr-1.5 animate-pulse"></i>AI 엔진 및 모델 선택
                    </label>
                    <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-lg">
                        <button
                            type="button"
                            onClick={() => setAiProvider('gpt')}
                            disabled={isPipelineRunning}
                            className={`text-[10px] font-bold py-1.5 px-1 rounded-md transition-all ${
                                aiProvider === 'gpt'
                                    ? 'bg-white text-slate-800 shadow-sm border border-slate-200/50'
                                    : 'text-slate-500 hover:text-slate-800 disabled:opacity-50'
                            }`}
                        >
                            GPT-5-mini
                        </button>
                        <button
                            type="button"
                            onClick={() => setAiProvider('gemini')}
                            disabled={isPipelineRunning}
                            className={`text-[10px] font-bold py-1.5 px-1 rounded-md transition-all ${
                                aiProvider === 'gemini'
                                    ? 'bg-white text-slate-800 shadow-sm border border-slate-200/50'
                                    : 'text-slate-500 hover:text-slate-800 disabled:opacity-50'
                            }`}
                        >
                            Gemini 3
                        </button>
                        <button
                            type="button"
                            onClick={() => setAiProvider('gemma')}
                            disabled={isPipelineRunning}
                            className={`text-[10px] font-bold py-1.5 px-1 rounded-md transition-all ${
                                aiProvider === 'gemma'
                                    ? 'bg-white text-indigo-600 shadow-sm border border-slate-200/50 font-black'
                                    : 'text-slate-500 hover:text-slate-800 disabled:opacity-50'
                            }`}
                        >
                            Gemma 4
                        </button>
                    </div>
                </div>

                {/* 2. AI 출력 언어 설정 & 분석 모드 토글 (공간 극대화 Grid Layout) */}
                <div className="grid grid-cols-2 gap-2">
                    <div className="flex flex-col justify-between bg-white p-2.5 rounded-xl border border-slate-200 shadow-sm">
                        <span className="text-[10px] font-bold text-slate-500 mb-1 flex items-center">
                            <i className="fa-solid fa-language text-emerald-500 mr-1.5"></i>
                            AI 출력 언어
                        </span>
                        <select
                            value={targetLanguage}
                            onChange={(e) => setTargetLanguage(e.target.value)}
                            disabled={isPipelineRunning}
                            className="text-[11px] font-bold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-1 w-full focus:outline-none focus:ring-1 focus:ring-emerald-500 disabled:opacity-50"
                        >
                            <option value="한국어">한국어</option>
                            <option value="영어">영어 (English)</option>
                            <option value="몽골어">몽골어 (Монгол)</option>
                            <option value="카자흐어">카자흐어 (Қазақша)</option>
                            <option value="중국어">중국어 (中文)</option>
                        </select>
                    </div>

                    <div className="flex flex-col justify-between bg-white p-2.5 rounded-xl border border-slate-200 shadow-sm">
                        <span className="text-[10px] font-bold text-slate-500 mb-1 flex items-center">
                            <i className={`fa-solid ${analysisMode === 'deep' ? 'fa-brain text-indigo-500' : 'fa-bolt text-blue-500'} mr-1.5`}></i>
                            분석 모드
                        </span>
                        <div className="flex items-center justify-between mt-1">
                            <span className="text-[10px] font-bold text-slate-700">{analysisMode === 'deep' ? '프리미엄' : '경제형'}</span>
                            <button
                                onClick={() => setAnalysisMode(analysisMode === 'deep' ? 'lite' : 'deep')}
                                disabled={isPipelineRunning}
                                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none shrink-0 ${analysisMode === 'lite' ? 'bg-blue-500' : 'bg-indigo-500'}`}
                            >
                                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${analysisMode === 'lite' ? 'translate-x-6' : 'translate-x-1'}`} />
                            </button>
                        </div>
                    </div>
                </div>

                {/* 3. 나의 잔여 토큰 */}
                <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-3 rounded-xl border border-indigo-500/20 shadow-lg relative overflow-hidden group">
                    <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(99,102,241,0.15),transparent_60%)]"></div>
                    <div className="relative flex justify-between items-center">
                        <div className="flex items-center space-x-2.5">
                            <div className="bg-amber-500/20 p-2 rounded-lg border border-amber-500/30 flex items-center justify-center animate-pulse">
                                <i className="fa-solid fa-coins text-amber-400 text-base"></i>
                            </div>
                            <div>
                                <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">나의 잔여 토큰</p>
                                <p className="text-base font-black text-transparent bg-clip-text bg-gradient-to-r from-amber-200 via-yellow-300 to-amber-200">
                                    {(tokens?.remaining ?? 0).toLocaleString()} <span className="text-[10px] font-semibold text-slate-300">Tokens</span>
                                </p>
                            </div>
                        </div>
                        <button
                            onClick={async () => {
                                const confirmRecharge = confirm("🪙 [무료 데모 충전] 무료 기본 토큰 1,400개를 추가로 충전하시겠습니까?");
                                if (!confirmRecharge) return;
                                try {
                                    const res = await rechargeTokensAction(1400);
                                    if (res && res.success) {
                                        setTokens({
                                            purchased: res.purchased,
                                            remaining: res.remaining
                                        });
                                        logger.success(`토큰 충전 성공 (충전: +1,400개, 잔액: ${res.remaining}개)`);
                                        alert(`🎉 토큰 충전이 완료되었습니다!\n현재 잔여 토큰: ${res.remaining}개`);
                                    }
                                } catch (err: any) {
                                    alert(`토큰 충전 중 오류 발생: ${err.message}`);
                                }
                            }}
                            className="bg-indigo-600/80 hover:bg-indigo-500 border border-indigo-400/30 text-white text-[10px] font-bold px-2.5 py-1.5 rounded-lg shadow-sm transition-all hover:scale-105 active:scale-95"
                        >
                            <i className="fa-solid fa-plus mr-1"></i>충전
                        </button>
                    </div>
                </div>

                {/* 4. 전체 분석 진행률 */}
                <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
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

                {/* 5. 분석 파이프라인 가동 버튼 (btn-update) */}
                <button
                    onClick={triggerSequentialUpdate}
                    id="btn-update"
                    className={`w-full text-white font-bold py-3 px-4 rounded-xl text-xs transition-all shadow-md flex justify-center items-center disabled:opacity-50 disabled:grayscale ${analysisMode === 'lite' ? 'bg-gradient-to-r from-blue-500 to-cyan-500 hover:from-blue-600 hover:to-cyan-600' : 'bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700'}`}
                    disabled={isPipelineRunning}
                >
                    {isPipelineRunning ? (
                        <div className="loader mr-2 !border-white !border-t-transparent" style={{ border: '3px solid #f3f3f3', borderTop: '3px solid #3b82f6', borderRadius: '50%', width: '16px', height: '16px', animation: 'spin 1s linear infinite', display: 'inline-block', borderColor: 'transparent', borderTopColor: 'white' }}></div>
                    ) : (
                        <i className="fa-solid fa-play mr-2"></i>
                    )}
                    {isPipelineRunning ? " 파이프라인 가동 중..." : (analysisMode === 'lite' ? " 경량(이미지) 분석 파이프라인 가동" : " 프리미엄(텍스트) 분석 파이프라인 가동")}
                </button>

                {/* 6. 통합 학습 리포트 내보내기 버튼 */}
                <div className="grid grid-cols-2 gap-2">
                    <button
                        onClick={handleExportPDF}
                        disabled={isPipelineRunning || isExporting || isExportingHTML || totalPages === 0}
                        className="bg-white border border-slate-200 text-slate-700 font-bold py-2.5 px-3 rounded-xl text-xs transition-all shadow-sm flex justify-center items-center hover:bg-slate-50 disabled:opacity-50"
                    >
                        {isExporting ? (
                            <div className="loader mr-2 !border-slate-400 !border-t-transparent" style={{ border: '2px solid #ccc', borderTop: '2px solid #666', borderRadius: '50%', width: '12px', height: '12px', animation: 'spin 1s linear infinite', display: 'inline-block' }}></div>
                        ) : (
                            <i className="fa-solid fa-file-pdf mr-2 text-red-500"></i>
                        )}
                        {isExporting ? "PDF 변환 중..." : "PDF 리포트"}
                    </button>
                    <button
                        onClick={handleExportHTML}
                        disabled={isPipelineRunning || isExporting || isExportingHTML || totalPages === 0}
                        className="bg-white border border-slate-200 text-slate-700 font-bold py-2.5 px-3 rounded-xl text-xs transition-all shadow-sm flex justify-center items-center hover:bg-slate-50 disabled:opacity-50"
                    >
                        {isExportingHTML ? (
                            <div className="loader mr-2 !border-slate-400 !border-t-transparent" style={{ border: '2px solid #ccc', borderTop: '2px solid #666', borderRadius: '50%', width: '12px', height: '12px', animation: 'spin 1s linear infinite', display: 'inline-block' }}></div>
                        ) : (
                            <i className="fa-solid fa-file-code mr-2 text-indigo-500"></i>
                        )}
                        {isExportingHTML ? "HTML 변환 중..." : "HTML 리포트"}
                    </button>
                </div>
            </div>

            {/* PDF 캡처를 위한 숨겨진 렌더링 버퍼 (짤림 방지를 위해 absolute 및 zIndex 최적화) */}
            <div style={{ position: 'absolute', left: '-9999px', top: 0, zIndex: -100 }}>
                {isExporting && exportData && (
                    <ExportBuffer
                        projectName="학습 요약 리포트"
                        pageNum={exportData.pageNum}
                        slideImg={exportData.slideImg}
                        analysisText={exportData.analysisText}
                        globalOverview={globalMetadata.overview}
                        isPdfMode={true}
                    />
                )}
            </div>
        </div>
    );
}
