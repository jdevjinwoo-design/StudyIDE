import { useSlideStore } from '@/store/useSlideStore';
import { apiManager } from '@/services/apiQueue';
import { analyzeSlide, ensureGlobalContext, isFailedSummary } from '@/services/slideAnalyzer';
import { submitBatchAnalysis, checkBatchJob, cancelBatchJob } from '@/services/batchAnalysis';
import { buildTranscriptMappingPrompt, resolveTranscriptRanges } from '@/lib/ai/prompts';
import { uploadProjectTranscript, deductTokensAction, getUserTokensAction, rechargeTokensAction, refundTokensAction } from '@/actions/projectActions';
import { logger } from '@/utils/logger';
import { createPDFInstance, captureAndAddToPDF } from '@/utils/pdfExporter';
import { useState, useEffect, useCallback } from 'react';
import { ExportBuffer } from './ExportBuffer';
import { generateHTMLExportString } from '@/utils/htmlExporter';
import { ARBITRARY_SETTINGS, getEffectiveMode } from '@/constants/arbitrarySettings';
import { ANALYSIS_METHOD_COSTS } from '@/constants/aiModels';

export default function ControlPanel({ wide = false }: { wide?: boolean }) {
    const {
        pdfDoc, totalPages, pagesText, slidesData, globalMetadata,
        isPipelineRunning, pipelineProgress, pipelineStatusTitle, pipelineStatusDetail,
        setPipelineStatus, updateSlideData, activeProjectId,
        hasSourceTranscript, setHasSourceTranscript, analysisMode, setAnalysisMode,
        targetLanguage, setTargetLanguage, tokens, setTokens, aiProvider, setAiProvider, batchJob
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
                const slideImg = canvas.toDataURL('image/jpeg', 0.9);

                const slideAnalysis = slidesData[pageNum]?.summary || "해당 슬라이드에 대한 분석 데이터가 아직 없습니다.";

                // 2. 버퍼 상태 업데이트 (ExportBuffer 렌더링 트리거)
                setExportData({
                    pageNum,
                    slideImg,
                    analysisText: slideAnalysis
                });

                // 3. React 커밋 대기 (이미지 디코딩·폰트·레이아웃 대기는 captureAndAddToPDF 내부에서 처리)
                await new Promise(resolve => setTimeout(resolve, 100));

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
                const slideImg = canvas.toDataURL('image/jpeg', 0.9);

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

    // "천천히 분석": OpenAI Batch API (AI 원가 50% 할인, 최대 24시간). 기본값은 즉시 분석.
    const [slowMode, setSlowMode] = useState(false);
    const [batchStatusText, setBatchStatusText] = useState('');
    const [isCheckingBatch, setIsCheckingBatch] = useState(false);
    const canUseSlowMode = aiProvider === 'gpt';
    const useSlowMode = slowMode && canUseSlowMode;
    const batchPageCount = batchJob ? batchJob.batches.reduce((sum, b) => sum + b.pages.length, 0) : 0;

    const refundSlides = useCallback(async (mode: 'lite' | 'deep', count: number, reason: string) => {
        if (count <= 0) return;
        try {
            const refundResult = await refundTokensAction(mode, count);
            const store = useSlideStore.getState();
            store.setTokens({ purchased: store.tokens.purchased, remaining: refundResult.remaining });
            logger.success(`${reason}: ${count}장 분량 토큰 환불 완료 (+${refundResult.refunded} 토큰)`);
        } catch (refundErr: any) {
            logger.error(`토큰 환불 실패 (${count}장 분량): ${refundErr.message}`);
        }
    }, []);

    const pollBatch = useCallback(async () => {
        setIsCheckingBatch(true);
        try {
            const result = await checkBatchJob();
            if (!result) return;
            if (result.applied > 0) logger.success(`천천히 분석 결과 ${result.applied}장 반영 완료`);
            await refundSlides(result.mode, result.failed, "천천히 분석에서 완료되지 못한 슬라이드");
            setBatchStatusText(result.remaining > 0 ? (result.statusText || '처리 중') : '');
        } catch (err: any) {
            logger.warn(`천천히 분석 상태 확인 실패: ${err.message}`);
        } finally {
            setIsCheckingBatch(false);
        }
    }, [refundSlides]);

    // 진행 중인 배치가 있으면 프로젝트를 열 때 한 번, 이후 1분마다 완료 여부를 확인
    const hasBatchJob = !!batchJob;
    useEffect(() => {
        if (!hasBatchJob) return;
        pollBatch();
        const timer = setInterval(pollBatch, 60000);
        return () => clearInterval(timer);
    }, [hasBatchJob, pollBatch]);

    const handleCancelBatch = async () => {
        if (!confirm("천천히 분석을 취소할까요?\n이미 완료된 슬라이드는 반영되고, 나머지 분량의 토큰은 환불됩니다. (취소 확정까지 몇 분 걸릴 수 있습니다)")) return;
        try {
            await cancelBatchJob();
            logger.info("천천히 분석 취소를 요청했습니다. 확정되면 자동으로 환불됩니다.");
            setBatchStatusText('취소 처리 중');
            pollBatch();
        } catch (err: any) {
            alert(`취소 요청 실패: ${err.message}`);
        }
    };

    const currentMode = getEffectiveMode(analysisMode);
    const modeLabel = currentMode === 'lite' ? '경제형 (핵심 요약)' : '프리미엄 (심층 분석)';

    const triggerSequentialUpdate = async () => {
        if (totalPages === 0 || !pdfDoc) {
            alert("먼저 PDF를 업로드하세요.");
            return;
        }

        const sData = useSlideStore.getState().slidesData;

        // 미분석 슬라이드와, 이전에 실패했던 슬라이드를 일괄 분석 대상으로 삼습니다.
        const pendingSlides = pagesText.filter(p => {
            const d = sData[p.page];
            return !d || d.status !== 'analyzed' || isFailedSummary(d.summary);
        });

        if (pendingSlides.length === 0) {
            alert("모든 슬라이드가 이미 분석되어 있습니다. 추가 작업이 없습니다.");
            return;
        }

        const hasAnyTranscript = Object.values(sData).some(d => d.transcript && d.transcript.trim().length > 0);
        const perSlideCost = ANALYSIS_METHOD_COSTS[currentMode] || 10;
        const totalCost = pendingSlides.length * perSlideCost;

        if (batchJob) {
            alert("천천히 분석이 진행 중입니다. 완료되거나 취소한 뒤에 다시 시도해 주세요.");
            return;
        }

        const confirmMsg =
            `총 ${pendingSlides.length}장의 미분석 슬라이드를 분석합니다.\n[${modeLabel}${useSlowMode ? ' · 천천히 분석' : ''}]\n` +
            (useSlowMode ? `결과는 보통 수십 분~수 시간, 최대 24시간 안에 도착합니다. 창을 닫아도 되고, 프로젝트를 다시 열면 자동으로 반영됩니다.\n` : '') +
            `강의록: ${hasAnyTranscript ? '반영됨' : '없음 (슬라이드만으로 분석 — 강의록을 먼저 올리면 교수님 강조점이 반영됩니다)'}\n\n` +
            `필요 토큰: ${totalCost}개 (잔여: ${tokens.remaining}개)\n\n분석을 시작할까요?`;
        if (!confirm(confirmMsg)) return;

        if (tokens.remaining < totalCost) {
            alert(`잔여 토큰이 부족합니다.\n분석 필요 토큰: ${totalCost}개\n현재 잔여 토큰: ${tokens.remaining}개\n\n충전 버튼을 통해 무료 토큰을 충전할 수 있습니다.`);
            return;
        }

        setPipelineStatus(true, 0, "토큰 차감 중", "분석 토큰을 차감하고 있습니다...");
        try {
            const deductResult = await deductTokensAction(currentMode, pendingSlides.length);
            setTokens({ purchased: tokens.purchased, remaining: deductResult.remaining });
            logger.success(`토큰 차감 완료: ${deductResult.deducted} 토큰 (잔액: ${deductResult.remaining}개)`);
        } catch (deductErr: any) {
            alert(`토큰 차감 오류: ${deductErr.message}`);
            logger.error(`토큰 차감 처리 중 오류가 발생했습니다: ${deductErr.message}`);
            setPipelineStatus(false, 0, "오류 발생", "토큰 차감 실패");
            return;
        }

        let failedCount = 0;
        try {
            if (currentMode === 'deep') {
                setPipelineStatus(true, 2, "진행중", "전체 문서 맥락 추출 중...");
                try {
                    await ensureGlobalContext();
                } catch (ctxErr: any) {
                    // 전체 맥락 없이도 슬라이드별 분석은 가능하므로 중단하지 않음
                    logger.warn(`전체 맥락 추출 실패, 슬라이드 단독 분석으로 진행합니다: ${ctxErr.message}`);
                }
            }

            if (useSlowMode) {
                const total = pendingSlides.length;
                // 제출 단계에서 예외가 나면 아무것도 제출되지 않은 것이므로 전량 환불 대상으로 잡아 둠
                failedCount = total;
                const result = await submitBatchAnalysis(pendingSlides.map(p => p.page), currentMode, (done, all, phase) => {
                    setPipelineStatus(true, phase === 'prepare' ? 5 + Math.floor((done / all) * 60) : 65 + Math.floor((done / all) * 35),
                        "제출 중", phase === 'prepare' ? `요청 준비 ${done} / ${all}장` : `업로드 ${done} / ${all}묶음`);
                });
                failedCount = result.failedPages.length;
                if (result.submittedPages.length === 0) throw new Error("천천히 분석 제출에 실패했습니다.");
                setPipelineStatus(false, 100, "제출 완료", `${result.submittedPages.length} / ${total}장 제출됨`);
                logger.success(`천천히 분석 제출 완료: ${result.submittedPages.length}장. 완료되면 자동으로 반영됩니다.`);
                return;
            }

            let doneCount = 0;
            const total = pendingSlides.length;
            setPipelineStatus(true, 5, "진행중", `0 / ${total}장 완료`);

            // 동시 실행 수 제한·재시도는 apiManager 대기열이 담당합니다.
            await Promise.all(pendingSlides.map(async (p) => {
                const result = await analyzeSlide(p.page, currentMode);
                doneCount++;
                if (!result.ok) failedCount++;
                else logger.success(`[Slide ${p.page}] 분석 완료`);
                setPipelineStatus(true, 5 + Math.floor((doneCount / total) * 95), "진행중",
                    `${doneCount} / ${total}장 완료${failedCount > 0 ? ` (실패·중단 ${failedCount})` : ''}`);
            }));

            const successCount = total - failedCount;
            setPipelineStatus(false, 100, failedCount > 0 ? "일부 완료" : "분석 완료", `${successCount} / ${total}장 분석 완료`);
            logger.success(`총 ${successCount} / ${total}장 분석 처리 종료`);
        } catch (error: any) {
            logger.error(`프로세스 실패: ${error.message}`);
            setPipelineStatus(false, 0, "오류 발생", "분석이 중단되었습니다.");
        } finally {
            // 실패·중단된 슬라이드 분량은 한 번에 모아 환불 (동시 환불로 인한 잔액 유실 방지)
            await refundSlides(currentMode, failedCount, "분석되지 않은 슬라이드");
        }
    };

    const handleCancelPipeline = () => {
        const cancelled = apiManager.cancelPending();
        logger.warn(`분석 중단 요청: 대기 중이던 ${cancelled}건을 취소했습니다. 이미 요청된 슬라이드는 완료됩니다.`);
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
                `(AI 호출 1회. 이미 분석한 슬라이드는 '재분석'해야 강의록이 반영됩니다.)`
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

            const mappingPrompt = buildTranscriptMappingPrompt(transcriptData, slideFullData);

            setPipelineStatus(true, 40, "AI 대본 인덱스 매핑", `총 ${chunks.length}개의 대본 청크를 매핑 중입니다... (10~30초 소요)`);

            const res = await apiManager.enqueue(mappingPrompt, { json: true });
            const ranges = resolveTranscriptRanges(res.text, chunks.length);
            if (Object.keys(ranges).length === 0) throw new Error("대본과 슬라이드를 연결하지 못했습니다.");

            setPipelineStatus(true, 80, "매핑 병합 중", "매핑된 데이터를 슬라이드에 결합하고 있습니다.");

            // 이전 매핑을 지우고 새 매핑으로 교체
            for (const p of pagesText) {
                const range = ranges[p.page];
                const mappedText = range ? chunks.slice(range[0] - 1, range[1]).join('\n\n') : '';
                const prev = useSlideStore.getState().slidesData[p.page]?.transcript || '';
                if (mappedText !== prev) updateSlideData(p.page, { transcript: mappedText });
            }

            setPipelineStatus(false, 100, "매핑 완료", "대본이 각 슬라이드에 연결되었습니다. 이제 분석을 시작해 보세요.");
            logger.success(`대본 매핑 완료 (총 ${chunks.length}개 청크 처리)`);
        } catch (error: any) {
            setPipelineStatus(false, 0, "오류 발생", error.message);
            logger.error(`대본 매핑 실패: ${error.message}`);
        }
    };

    return (
        <div className={`${wide ? 'w-full' : 'w-1/3'} border-r border-slate-200 p-4 flex flex-col bg-slate-50/50 overflow-y-auto custom-scrollbar`}>
            <h3 className="font-bold text-sm text-slate-800 mb-3 flex justify-between items-center shrink-0">
                <span><i className="fa-solid fa-gears text-slate-500 mr-2"></i>파이프라인 제어</span>
                <span id="global-status" className={`text-[10px] px-2 py-1 rounded-full font-medium ${isPipelineRunning ? 'bg-yellow-100 text-yellow-700 font-bold animate-pulse' : pipelineProgress === 100 ? 'bg-green-100 text-green-700 font-bold shadow-sm' : pipelineStatusTitle === "오류 발생" ? 'bg-red-100 text-red-700 font-bold shadow-sm' : 'bg-slate-200 text-slate-600'}`}>
                    {pipelineStatusTitle === "Standing by..." ? "대기중" : pipelineStatusTitle}
                </span>
            </h3>

            <div className={`flex-1 pr-0.5 ${wide ? 'grid grid-cols-3 gap-3 items-start content-start' : 'space-y-3'}`}>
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
                    <p className="text-[10px] text-slate-500 mb-2 leading-tight">강의 스크립트(.txt)를 업로드하면 AI가 각 슬라이드 구간에 매핑하고, 분석·질문·퀴즈에 교수님 설명이 반영됩니다.</p>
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
                            GPT-6 Luna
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
                            <i className={`fa-solid ${currentMode === 'deep' ? 'fa-brain text-indigo-500' : 'fa-bolt text-blue-500'} mr-1.5`}></i>
                            분석 모드 <span className="ml-1 font-medium text-slate-400">({ANALYSIS_METHOD_COSTS[currentMode]}토큰/장)</span>
                        </span>
                        <div className="flex items-center justify-between mt-1">
                            <span className="text-[10px] font-bold text-slate-700">{currentMode === 'deep' ? '프리미엄' : '경제형'}</span>
                            {!ARBITRARY_SETTINGS.FORCE_LITE_MODE && (
                                <button
                                    onClick={() => setAnalysisMode(analysisMode === 'deep' ? 'lite' : 'deep')}
                                    disabled={isPipelineRunning}
                                    title="경제형: 핵심 요약 / 프리미엄: 강의 전체 맥락과 앞뒤 슬라이드까지 반영한 심층 분석"
                                    aria-label="분석 모드 전환"
                                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none shrink-0 disabled:opacity-50 ${currentMode === 'deep' ? 'bg-indigo-500' : 'bg-blue-500'}`}
                                >
                                    <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${currentMode === 'deep' ? 'translate-x-6' : 'translate-x-1'}`} />
                                </button>
                            )}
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

                {/* 진행 중인 천천히 분석 */}
                {batchJob && (
                    <div className="bg-amber-50 p-3 rounded-xl border border-amber-200 shadow-sm">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-amber-800 flex items-center min-w-0">
                                <i className="fa-solid fa-hourglass-half mr-1.5"></i>
                                <span className="truncate">천천히 분석 진행 중 · {batchPageCount}장</span>
                            </span>
                            <div className="flex gap-1 shrink-0">
                                <button onClick={pollBatch} disabled={isCheckingBatch} className="text-[10px] font-bold px-2 py-1 rounded-lg bg-white border border-amber-200 text-amber-800 hover:bg-amber-100 disabled:opacity-50">
                                    {isCheckingBatch ? '확인 중...' : '지금 확인'}
                                </button>
                                <button onClick={handleCancelBatch} className="text-[10px] font-bold px-2 py-1 rounded-lg bg-white border border-red-200 text-red-600 hover:bg-red-50">
                                    취소
                                </button>
                            </div>
                        </div>
                        <p className="text-[10px] text-amber-700 mt-1 leading-tight">
                            {new Date(batchJob.createdAt).toLocaleString()} 제출{batchStatusText ? ` · 진행 ${batchStatusText}` : ''} · 창을 닫아도 계속 진행되며, 완료되면 자동 반영됩니다.
                        </p>
                    </div>
                )}

                {/* 5. 분석 시작 / 중단 버튼 */}
                <div className="flex gap-2">
                    <button
                        onClick={triggerSequentialUpdate}
                        id="btn-update"
                        className={`flex-1 text-white font-bold py-3 px-4 rounded-xl text-xs transition-all shadow-md flex justify-center items-center disabled:opacity-50 disabled:grayscale ${currentMode === 'lite' ? 'bg-gradient-to-r from-blue-500 to-cyan-500 hover:from-blue-600 hover:to-cyan-600' : 'bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700'}`}
                        disabled={isPipelineRunning || !!batchJob}
                    >
                        {isPipelineRunning ? (
                            <div className="mr-2" style={{ border: '3px solid transparent', borderTopColor: 'white', borderRadius: '50%', width: '16px', height: '16px', animation: 'spin 1s linear infinite', display: 'inline-block' }}></div>
                        ) : (
                            <i className="fa-solid fa-play mr-2"></i>
                        )}
                        {isPipelineRunning ? "분석 중..." : `미분석 슬라이드 전체 분석 · ${currentMode === 'lite' ? '경제형' : '프리미엄'}`}
                    </button>
                    {isPipelineRunning && (
                        <button
                            onClick={handleCancelPipeline}
                            className="shrink-0 bg-white border border-red-200 text-red-600 hover:bg-red-50 font-bold px-3 rounded-xl text-xs shadow-sm transition-colors"
                            title="대기 중인 슬라이드 분석을 취소하고 해당 토큰을 환불합니다"
                        >
                            <i className="fa-solid fa-stop mr-1"></i>중단
                        </button>
                    )}
                </div>

                {canUseSlowMode && !batchJob && (
                    <label className="flex items-start gap-2 text-[10px] text-slate-500 select-none cursor-pointer px-1 leading-tight" title="OpenAI Batch API로 처리합니다. 급하지 않은 강의자료를 미리 분석해 둘 때 적합합니다.">
                        <input
                            type="checkbox"
                            checked={slowMode}
                            onChange={(e) => setSlowMode(e.target.checked)}
                            disabled={isPipelineRunning}
                            className="accent-blue-600 mt-0.5"
                        />
                        <span><b className="text-slate-700">천천히 분석</b> — 결과가 바로 나오지 않고 최대 24시간 안에 도착합니다. (AI 처리 원가 절반)</span>
                    </label>
                )}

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
