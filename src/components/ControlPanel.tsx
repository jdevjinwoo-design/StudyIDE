import { useSlideStore } from '@/store/useSlideStore';
import { apiManager, isTier1 } from '@/services/apiQueue';
import { extractSafeJSON } from '@/utils/jsonExtractor';
import { uploadProjectTranscript, insertAiLogGlobal } from '@/actions/projectActions';
import { logger } from '@/utils/logger';
import { createPDFInstance, captureAndAddToPDF } from '@/utils/pdfExporter';
import { useState } from 'react';
import { ExportBuffer } from './ExportBuffer';

export default function ControlPanel() {
    const {
        pdfDoc, totalPages, pagesText, apiKey, setApiKey, slidesData, globalMetadata,
        isPipelineRunning, pipelineProgress, pipelineStatusTitle, pipelineStatusDetail,
        setPipelineStatus, setGlobalOverview, updateSlideData, activeProjectId,
        hasSourceTranscript, setHasSourceTranscript, analysisMode, setAnalysisMode
    } = useSlideStore();

    const [isExporting, setIsExporting] = useState(false);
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

    const triggerSequentialUpdate = async () => {
        if (totalPages === 0) {
            alert("먼저 PDF를 업로드하세요.");
            return;
        }

        const sData = useSlideStore.getState().slidesData;
        const currentMode = 'lite' as string; // useSlideStore.getState().analysisMode;
        const pendingSlides = pagesText.filter(p => sData[p.page]?.status !== 'analyzed');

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

        const estimatedCost = currentMode === 'lite' 
            ? Math.ceil(pendingSlides.length * 1.8) 
            : Math.ceil(pendingSlides.length * 2.0);

        const confirmMsg = `총 ${pendingSlides.length}장의 미분석 슬라이드를 분석합니다.\n[${currentMode === 'lite' ? '경제형 이미지 분석' : '프리미엄 텍스트 분석'} 모드]\n\n예상 API 청구 비용: 약 ${estimatedCost}원 (Gemini 3.0 Flash Preview 기준)\n\n파이프라인을 가동하시겠습니까?`;
        
        if (!confirm(confirmMsg)) {
            logger.info("파이프라인 가동이 취소되었습니다.");
            return;
        }

        setPipelineStatus(true, 0, "진행중", "파이프라인 가동 중...");

        try {
            const existingOverview = useSlideStore.getState().globalMetadata.overview;
            const existingChapterMap = useSlideStore.getState().globalMetadata.chapterMap;
            let globalContext: string = "";
            let chapterMapStr: string = "";
            const currentMode = 'lite' as string; // useSlideStore.getState().analysisMode;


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
                let allText = pagesText.map(p => `[Slide ${p.page}]\n${p.text}`).join('\n\n');
                
                // [Optimization] 프롬프트 폭발 방지: 텍스트가 너무 길면 핵심 위주로 절삭 (약 15,000자 내외)
                if (allText.length > 15000) {
                    console.warn(`[Phase 1] 텍스트가 너무 길어(${allText.length}자) 절삭을 수행합니다.`);
                    allText = allText.substring(0, 15000) + "\n\n...(이하 생략 - 전체 문맥 파악을 위한 데이터가 충분하여 절삭됨)...";
                }

                const phase1Prompt = `당신은 최고 수준의 커리큘럼 설계자이자 학술 데이터 분석가입니다. 
주어진 방대한 슬라이드 텍스트 데이터를 분석하여 전체 강의의 논리적 뼈대와 맥락을 구조화하는 것이 당신의 미션입니다.

[분석 지침]
1. Core Objective (핵심 목표): 이 강의가 궁극적으로 전달하고자 하는 최상위 목표를 1~2문장으로 도출하세요.
2. Logical Flow (논리적 흐름): 강의가 어떤 서사 구조(서론-본론-결론, 문제-해결 등)로 전개되는지 파악하세요.
3. Architecture Mapping (목차 매핑): 전체 내용을 논리적으로 분해하여 챕터(Chapter) 단위로 인덱싱 하세요. 각 챕터가 어떤 슬라이드 범위에 해당하는지 명확히 매핑해야 합니다.

[응답 규격 - CRITICAL]
오직 아래 스키마의 순수 JSON 본체만 반환해야 합니다. 마크다운 백틱(\`\`\`)이나 추가적인 서술을 절대 포함하지 마십시오.
{
  "globalContext": "[핵심 목표와 논리적 흐름을 관통하는 3문장 분량의 고품질 분석형 요약]",
  "chapters": [
    { "chapter_name": "챕터명", "slides": "시작~끝번호 (예: 1~5)", "core_concept": "해당 챕터에서 다루는 가장 중요한 핵심 개념 1~2개" }
  ]
}

[문서 전체 텍스트]
${allText}`;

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

                // 트리거 AI 로그 (ai_logs_global)
                if (activeProjectId) {
                    insertAiLogGlobal({
                        project_id: activeProjectId,
                        model_type: phase1Result.modelType || 1,
                        input_tokens: phase1Result.usage?.promptTokenCount || 0,
                        output_tokens: phase1Result.usage?.candidatesTokenCount || 0,
                        prompt: phase1Prompt,
                        response: phase1Res
                    }).catch(e => console.error("Global Ai Log Insert Failed", e));
                }
            }

            logger.info(`Phase 2 시작 모드: ${isTier1() ? "비동기 병렬 (Burst)" : "순차 대기열 (Sequential)"}`);

            let sharedCacheName: string | undefined = undefined;
            // OpenAI GPT-4o-mini는 API 레벨에서 >1024 토큰의 공통 접두사에 대해 자동으로 Prompt Caching을 수행합니다.
            // 따라서 기존 Gemini 전용 Context Caching(api/cache)을 호출하지 않고, 매번 전체 컨텍스트를 프롬프트에 포함하여 보냅니다.
            logger.info("OpenAI 네이티브 프롬프트 캐싱을 위해 전체 컨텍스트를 전송합니다.");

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
                    phase2Prompt = `당신은 최고 수준의 정보 압축기이자 요약 전문가입니다.
주어진 슬라이드 내용(텍스트 및 이미지)의 가장 본질적인 핵심만을 정확하고 가독성 높게 추출해야 합니다.
이미지에 문제나 표가 있다면 그에 대한 해설도 간결하게 덧붙이세요.

[응답 규격 - CRITICAL]
오직 순수 JSON 본체만 반환해야 합니다. 다른 텍스트는 불가합니다.
"summary" 필드는 제목(##), 글머리 기호(-), 강조(**) 등의 마크다운을 적극 활용하여 시각적으로 훌륭하게 작성되어야 합니다.
{
  "page": ${slideObj.page},
  "summary": "[여기에 구조화된 마크다운 형태의 슬라이드 핵심 요약]",
  "relation": "[핵심 키워드 3~5개를 쉼표로 구분하여 나열]"
}`;
                } else {
                    const contextPart = sharedCacheName 
                        ? "" 
                        : `[거시적 문맥 (목차 지도)]\n전체 요약: ${globalContext}\n전체 목차 흐름도(Chapter Map):\n${chapterMapStr}\n`;

                    phase2Prompt = `당신은 아이비리그 최고 수준의 교수진이자 학술 해부 엔진입니다. 
당신의 목표는 표면적인 내용 번역이나 단순 요약이 아니라, 지식의 **기저 원리(First Principles)**를 파헤치고 학습자가 완벽히 이해할 수 있도록 **수준 높은 해설**을 제공하는 것입니다.

${contextPart}
위 거시적 문맥(목차 지도)을 바탕으로, 다음 [${slideObj.page}번] 슬라이드가 목차 상 어디에 속하며 어떤 역할을 하는지 파악한 뒤, 이 1장의 슬라이드에 대해 심층 분석을 수행하세요.

[분석 및 서술 가이드라인 (Step-by-Step)]
1. 슬라이드 본질 파악 및 구조화:
   - 해당 슬라이드의 주제를 명확한 소제목(##)으로 선언하세요.
   - 나열식 요약을 지양하고, **개념, 한계점, 해결책, 장단점** 등 논리적 범주로 나누어 구조화(Bullet points, 굵은 글씨 등 활용)하세요.
2. 교수 내용 심층 분석 (대본 대조):
   - 대본(교수 강의록)이 제공되었다면, 프레젠테이션 텍스트와 대본의 차이를 분석하세요. 
   - 교수님이 특별히 목소리를 높이거나 시간을 할애하여 강조한 뉘앙스를 포착하여 **⚠️ 교수님 핵심 강조 포인트** 같은 명시적 섹션으로 서술하세요.
3. 배경지식 및 원리 보완 (Crucial):
   - 슬라이드 텍스트만으로는 이해하기 어려운 전문 용어나 배경 개념이 등장하면, **📚 딥 다이브 (추가 개념 설명)** 섹션을 만들어 학술적으로 완전하게 해설하세요.
4. 예제 및 수식 논증 (필요시):
   - 연습문제나 수학적 수식이 있다면, 단순히 답만 주지 말고 문제 풀이의 논리적 단계를 1, 2, 3으로 나누어 상세히 해설하세요 (수식은 일반 텍스트나 간단한 기호 위주로 작성하여 가독성을 높일 것).

[참고자료]
${prevSlide ? `[이전 슬라이드 ${prevSlide.page} 내용]\n${prevSlide.text}\n` : ''}
[현재 슬라이드 ${slideObj.page} 원문 텍스트]
${slideObj.text}
${nextSlide ? `\n[다음 슬라이드 ${nextSlide.page} 내용]\n${nextSlide.text}\n` : ''}
${slideTranscript ? `\n[💥교수님의 실제 오디오 기반 대본 (가장 중요함)]\n${slideTranscript}\n` : ''}

[응답 규격 - CRITICAL]
응답은 반드시 아래 JSON 스키마를 완벽히 준수해야 하며, 어떠한 마크다운 백틱(\`\`\`)도 객체를 감싸는 데 사용하지 마십시오.
내부 summary 필드의 텍스트는 GitHub 스타일 마크다운을 사용하여 가독성 있게 작성되어야 합니다. 또한 큰따옴표(")를 JSON 내부에 사용할 때는 반드시 이스케이프(\\") 처리하세요.

{
  "page": ${slideObj.page},
  "summary": "구조적이고 학술적인 프리미엄 심층 해설 (마크다운 포맷)",
  "relation": "목차 흐름(Chapter Map) 속에서 현재 슬라이드가 앞뒤 내용과 가지는 인과관계나 논리적 연결성 (2~3문장)"
}`;
                }

                let result;
                if (isTier1()) {
                    result = await apiManager.executeDirect(phase2Prompt, imageBase64, sharedCacheName);
                } else {
                    result = await apiManager.enqueue(phase2Prompt, imageBase64, sharedCacheName);
                }

                try {
                    const cleanJson = extractSafeJSON(result.text);
                    const slideData = JSON.parse(cleanJson);
                    const usage = result.usage;

                    updateSlideData(slideData.page, {
                        status: 'analyzed',
                        summary: slideData.summary,
                        relation: slideData.relation,
                        input_tokens: usage?.promptTokenCount || 0,
                        output_tokens: usage?.candidatesTokenCount || 0,
                        modelType: result.modelType || 1,
                        request: { type: 'slide_detail', prompt: phase2Prompt, imageBase64: imageBase64 ? "(omitted)" : undefined },
                        response: slideData
                    });
                    logger.success(`[Slide ${slideData.page}] 분석 완료`);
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
                                relation: recoveredRelation
                            });
                            logger.success(`[Slide ${slideObj.page}] 텍스트 강제 복구 및 분석 완료`);
                        } else {
                            throw new Error("정규식 복구 실패");
                        }
                    } catch (recoveryErr) {
                        logger.error(`[Slide ${slideObj.page}] 파싱 및 복구 실패`, result.text);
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

            if (activeProjectId) {
                insertAiLogGlobal({
                    project_id: activeProjectId,
                    model_type: res.modelType || 1,
                    input_tokens: res.usage?.promptTokenCount || 0,
                    output_tokens: res.usage?.candidatesTokenCount || 0,
                    prompt: mappingPrompt,
                    response: res.text
                }).catch(e => console.error("Global Ai Log Insert Failed during mapping", e));
            }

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
        <div className="w-1/3 border-r border-slate-200 p-5 flex flex-col bg-slate-50/50 overflow-hidden">
            <h3 className="font-bold text-sm text-slate-800 mb-4 flex justify-between items-center shrink-0">
                <span><i className="fa-solid fa-gears text-slate-500 mr-2"></i>파이프라인 제어</span>
                <span id="global-status" className={`text-[10px] px-2 py-1 rounded-full font-medium ${isPipelineRunning ? 'bg-yellow-100 text-yellow-700 font-bold animate-pulse' : pipelineProgress === 100 ? 'bg-green-100 text-green-700 font-bold shadow-sm' : pipelineStatusTitle === "오류 발생" ? 'bg-red-100 text-red-700 font-bold shadow-sm' : 'bg-slate-200 text-slate-600'}`}>
                    {pipelineStatusTitle === "Standing by..." ? "대기중" : pipelineStatusTitle}
                </span>
            </h3>

            <div className="space-y-4 flex-1 pr-2 overflow-y-auto">

                <div className="bg-white p-3 rounded-xl border border-slate-200 mt-2 relative">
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
                    <p className="text-[10px] text-slate-500 mb-2 leading-tight">강의 스크립트(.txt)를 업로드하면 AI가 전체 맥락을 읽고 각 슬라이드에 정확히 분배합니다.</p>
                    <input
                        type="file"
                        accept=".txt"
                        onChange={handleTranscriptUpload}
                        disabled={isPipelineRunning}
                        className="block w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2 file:rounded-lg file:border-0 file:text-[10px] file:font-semibold file:bg-green-100 file:text-green-800 hover:file:bg-green-200 cursor-pointer border border-slate-200 rounded-lg disabled:opacity-50"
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

            <div className="mt-auto space-y-2">
                <button
                    onClick={handleExportPDF}
                    disabled={isPipelineRunning || isExporting || totalPages === 0}
                    className="w-full shrink-0 bg-white border-2 border-slate-200 text-slate-700 font-bold py-2.5 px-4 rounded-xl text-xs transition-all shadow-sm flex justify-center items-center hover:bg-slate-50 disabled:opacity-50"
                >
                    {isExporting ? (
                        <div className="loader mr-2 !border-slate-400 !border-t-transparent" style={{ border: '2px solid #ccc', borderTop: '2px solid #666', borderRadius: '50%', width: '12px', height: '12px', animation: 'spin 1s linear infinite', display: 'inline-block' }}></div>
                    ) : (
                        <i className="fa-solid fa-file-export mr-2 text-indigo-500"></i>
                    )}
                    {isExporting ? "리포트 생성 중..." : "PDF 통합 학습 리포트 내보내기"}
                </button>

                <div className="flex items-center justify-between mb-3 bg-slate-50 p-2 rounded-xl border border-slate-200">
                    <span className="text-xs font-bold text-slate-600 flex items-center">
                        <i className={`fa-solid ${analysisMode === 'deep' ? 'fa-brain text-indigo-500' : 'fa-bolt text-blue-500'} mr-2`}></i>
                        {analysisMode === 'deep' ? '프리미엄 텍스트 분석' : '경제형 이미지 분석'}
                    </span>
                    <button
                        onClick={() => setAnalysisMode(analysisMode === 'deep' ? 'lite' : 'deep')}
                        disabled={isPipelineRunning}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${analysisMode === 'lite' ? 'bg-blue-500' : 'bg-indigo-500'}`}
                    >
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${analysisMode === 'lite' ? 'translate-x-6' : 'translate-x-1'}`} />
                    </button>
                </div>

                <button
                    onClick={triggerSequentialUpdate}
                    id="btn-update"
                    className={`w-full shrink-0 text-white font-bold py-3.5 px-4 rounded-xl text-sm transition-all shadow-md flex justify-center items-center disabled:opacity-50 disabled:grayscale ${analysisMode === 'lite' ? 'bg-gradient-to-r from-blue-500 to-cyan-500 hover:from-blue-600 hover:to-cyan-600' : 'bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700'}`}
                    disabled={isPipelineRunning}
                >
                    {isPipelineRunning ? (
                        <div className="loader mr-2 !border-white !border-t-transparent" style={{ border: '3px solid #f3f3f3', borderTop: '3px solid #3b82f6', borderRadius: '50%', width: '16px', height: '16px', animation: 'spin 1s linear infinite', display: 'inline-block', borderColor: 'transparent', borderTopColor: 'white' }}></div>
                    ) : (
                        <i className="fa-solid fa-play mr-2"></i>
                    )}
                    {isPipelineRunning ? " 파이프라인 가동 중..." : (analysisMode === 'lite' ? " 경량(이미지) 분석 파이프라인 가동" : " 프리미엄(텍스트) 분석 파이프라인 가동")}
                </button>
            </div>

            {/* PDF 캡처를 위한 숨겨진 렌더링 버퍼 */}
            <div style={{ position: 'fixed', left: '-9999px', top: 0, zIndex: -1 }}>
                {isExporting && exportData && (
                    <ExportBuffer
                        projectName="학습 요약 리포트"
                        pageNum={exportData.pageNum}
                        slideImg={exportData.slideImg}
                        analysisText={exportData.analysisText}
                        globalOverview={globalMetadata.overview}
                    />
                )}
            </div>
        </div>
    );
}
