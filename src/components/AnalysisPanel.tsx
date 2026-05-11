'use client';
import { useState, useEffect, useRef } from 'react';
import { useSlideStore } from '@/store/useSlideStore';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { apiManager, isTier1 } from '@/services/apiQueue';
import { extractSafeJSON } from '@/utils/jsonExtractor';

export default function AnalysisPanel() {
    const { 
        currentSlideIndex, globalMetadata, slidesData, addLog, updateSlideData, 
        pdfDoc, activeProjectId, pagesText 
    } = useSlideStore();
    const [activeTab, setActiveTab] = useState<'summary'|'transcript'|'ai'|'quiz'>('summary');
    // AI Thread & UI States
    const [overviewExpanded, setOverviewExpanded] = useState(false);
    const [newQuestion, setNewQuestion] = useState('');
    const [fontSize, setFontSize] = useState(16);
    
    // Auto-scroll ref
    const threadListRef = useRef<HTMLDivElement>(null);

    // Quiz States
    const [quizPromptInput, setQuizPromptInput] = useState('');
    const [isGeneratingQuiz, setIsGeneratingQuiz] = useState(false);
    const [quizGenStatus, setQuizGenStatus] = useState('');
    const [generatedQuiz, setGeneratedQuiz] = useState('');
    const [quizQuestions, setQuizQuestions] = useState<any[]>([]);
    const [userAnswers, setUserAnswers] = useState<Record<number, string | number>>({});
    const [quizSubmitted, setQuizSubmitted] = useState(false);
    const [quizMode, setQuizMode] = useState<'solve'|'report'>('solve');
    const [weaknessReport, setWeaknessReport] = useState('');
    const [isAnalyzingWeakness, setIsAnalyzingWeakness] = useState(false);
    const [visionRequest, setVisionRequest] = useState('');

    // Auto-scroll effect
    useEffect(() => {
        if (threadListRef.current && activeTab === 'ai') {
            threadListRef.current.scrollTop = threadListRef.current.scrollHeight;
        }
    }, [slidesData[currentSlideIndex]?.aiThreads, activeTab]);

    const currentData = slidesData[currentSlideIndex] || {
        status: 'pending',
        summary: "좌측에서 PDF를 로드할 때까지 대기 중입니다.",
        relation: "",
        transcript: "",
        isAsking: false,
        askStatus: "",
        aiThreads: [],
        quiz: { questions: [], incorrect: [], report: "" }
    };

    const isAnalyzed = currentData.status === 'analyzed';

    // 저장된 퀴즈 데이터 복원
    const savedQuiz = currentData.quiz;

    const handleGenerateQuiz = async () => {
        if (!isAnalyzed || isGeneratingQuiz) return;

        setIsGeneratingQuiz(true);
        setQuizGenStatus('슬라이드 분석 내용 기반으로 문제 설계 중...');
        setQuizSubmitted(false);
        setUserAnswers({});
        setWeaknessReport('');

        try {
            const userReq = quizPromptInput.trim() || '난이도 중, 5문제';

            const quizPrompt = `당신은 대학 강의 퀴즈 출제 전문가입니다.
아래 슬라이드 분석 내용과 강의록을 바탕으로, 학생이 핵심 개념을 잘 이해했는지 평가할 수 있는 **객관식 퀴즈**를 출제하십시오.

[슬라이드 ${currentSlideIndex} 분석 요약]
${currentData.summary}

${currentData.transcript ? `[교수 강의록]\n${currentData.transcript}` : ''}

[출제 요청]
${userReq}

[응답 규격 - CRITICAL]
반드시 아래 형식의 순수 JSON만 반환하십시오. 마크다운 백틱 금지.
{
  "questions": [
    {
      "id": 1,
      "question": "문제 내용",
      "options": ["①선택지1", "②선택지2", "③선택지3", "④선택지4"],
      "answer": 0,
      "explanation": "정답 해설"
    }
  ]
}

answer 필드는 정답 선택지의 0-based 인덱스입니다.`;

            setQuizGenStatus('AI가 문제를 생성하고 있습니다...');
            addLog('info', `슬라이드 ${currentSlideIndex}에 대한 퀴즈 생성 시작`, { prompt: userReq });

            const quizResult = await apiManager.enqueue(quizPrompt);
            const res = quizResult.text;

            addLog('success', 'AI 응답 수신 완료. 파싱을 시도합니다.', { raw: res.substring(0, 100) + '...' });

            // JSON 파싱 고도화
            let cleanJson = res;
            if (res.includes('```json')) {
                cleanJson = res.split('```json')[1].split('```')[0].trim();
            } else if (res.includes('```')) {
                cleanJson = res.split('```')[1].split('```')[0].trim();
            }
            
            const parsed = JSON.parse(cleanJson);
            const questions = (parsed.questions || []).map((q: any) => ({
                ...q,
                type: q.type || (q.options ? 'multiple' : 'essay'), // 타입 보정
                userAnswer: q.type === 'multiple' ? -1 : ''
            }));

            if (questions.length === 0) throw new Error("문제가 생성되지 않았습니다.");

            setQuizQuestions(questions);
            addLog('success', `${questions.length}개의 퀴즈가 성공적으로 생성되어 렌더링 준비 완료.`);
            
            setGeneratedQuiz(''); 
            setQuizGenStatus('');

        } catch (err: any) {
            console.error("퀴즈 생성 실패:", err);
            setGeneratedQuiz(`⚠️ 퀴즈 생성에 실패했습니다: ${err.message}`);
            setQuizQuestions([]);
        } finally {
            setIsGeneratingQuiz(false);
        }
    };

    const handleSelectAnswer = (qIdx: number, optIdx: number) => {
        if (quizSubmitted) return;
        setUserAnswers(prev => ({ ...prev, [qIdx]: optIdx }));
    };

    const handleSubmitQuiz = () => {
        setQuizSubmitted(true);

        // 오답 목록 수집
        const incorrect = quizQuestions
            .map((q, idx) => ({ ...q, userAnswer: userAnswers[idx], idx }))
            .filter(q => q.userAnswer !== q.answer);

        // 결과 저장
        updateSlideData(currentSlideIndex, {
            quiz: {
                questions: quizQuestions,
                incorrect: incorrect.map(q => q.id),
                report: ''
            }
        });
    };

    const handleAnalyzeWeakness = async () => {
        if (isAnalyzingWeakness) return;
        setIsAnalyzingWeakness(true);
        setQuizMode('report');

        try {
            const incorrect = quizQuestions
                .map((q, idx) => ({ ...q, userAnswer: userAnswers[idx] }))
                .filter(q => q.userAnswer !== q.answer);

            if (incorrect.length === 0) {
                setWeaknessReport('🎉 모든 문제를 맞히셨습니다! 취약점이 발견되지 않았습니다.');
                setIsAnalyzingWeakness(false);
                return;
            }

            const wrongSummary = incorrect.map(q =>
                `- 문제: ${q.question}\n  오답: ${q.options[q.userAnswer]}\n  정답: ${q.options[q.answer]}\n  해설: ${q.explanation}`
            ).join('\n\n');

            const analysisPrompt = `당신은 학습 취약점 분석 전문가입니다.
아래는 학생이 틀린 문제 목록입니다. 이를 바탕으로 학생의 핵심 취약점을 분석하고 보완 학습 방향을 제시하십시오.

[슬라이드 ${currentSlideIndex} 개요]
${currentData.summary?.substring(0, 500)}

[오답 목록]
${wrongSummary}

[분석 요청]
1. 오답 패턴에서 드러나는 개념적 취약점을 지적하십시오.
2. 해당 취약점을 보완하기 위한 구체적인 학습 전략을 마크다운으로 서술하십시오.
3. 친절한 한국어로 작성하십시오.`;

            const analysisResult = await apiManager.enqueue(analysisPrompt);
            const report = analysisResult.text;
            setWeaknessReport(report);

            // 결과 저장
            updateSlideData(currentSlideIndex, {
                quiz: {
                    questions: quizQuestions,
                    incorrect: incorrect.map(q => q.id),
                    report
                }
            });
        } catch (err: any) {
            setWeaknessReport(`⚠️ 취약점 분석 실패: ${err.message}`);
        } finally {
            setIsAnalyzingWeakness(false);
        }
    };

    const handleEssayAnswerChange = (idx: number, text: string) => {
        if (quizSubmitted) return;
        setUserAnswers(prev => ({ ...prev, [idx]: text }));
    };

    const handleResetQuiz = () => {
        setQuizQuestions([]);
        setUserAnswers({});
        setQuizSubmitted(false);
        setWeaknessReport('');
        setQuizPromptInput('');
    };

    /**
     * Step 2: 이미지 기반 상세 분석 (Vision) 구현
     */
    const handleImageAnalysis = async () => {
        if (currentData.isAnalyzingImage || !pdfDoc) return;

        const password = prompt("🔒 이미지 상세 분석을 위해 비밀번호를 입력해주세요:");
        if (password !== "1134") {
            alert("❌ 비밀번호가 틀렸습니다.");
            return;
        }

        updateSlideData(currentSlideIndex, { 
            isAnalyzingImage: true,
            askStatus: '슬라이드 이미지 캡처 중...' 
        });

        try {
            // 1. PDF 페이지를 고해상도 이미지(Base64)로 변환
            const page = await pdfDoc.getPage(currentSlideIndex);
            const viewport = page.getViewport({ scale: 2.0 }); // 고해상도 2배 확대
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            canvas.height = viewport.height;
            canvas.width = viewport.width;
            
            await page.render({ canvasContext: ctx!, viewport }).promise;
            const base64Image = canvas.toDataURL('image/jpeg', 0.8);

            updateSlideData(currentSlideIndex, { askStatus: '시각적 정보 분석 중 (Gemini Vision)...' });

            // 2. 통합 심층 분석 프롬프트 생성 (Phase 2 로직 이식 + Vision + Custom)
            const currentIndex = pagesText.findIndex(p => p.page === currentSlideIndex);
            const prevSlide = currentIndex > 0 ? pagesText[currentIndex - 1] : null;
            const nextSlide = currentIndex < pagesText.length - 1 ? pagesText[currentIndex + 1] : null;
            const slideTranscript = currentData.transcript || '';
            const globalContext = globalMetadata.overview || '데이터 없음';
            const chapterMapStr = globalMetadata.chapterMap || '[]';

            const basePrompt = `당신은 이미지 정보와 학술적 맥락을 결합하여 지식을 해부하는 '시각적 지식 분석 엔진'입니다. 

[거시적 문맥 (목차 지도)]
전체 요약: ${globalContext}
전체 목차 흐름도(Chapter Map):
${chapterMapStr}

현재 분석 중인 [${currentSlideIndex}번] 슬라이드는 위 목차 지도 상의 위치와 아래의 시각 정보를 결합하여 심층 분석되어야 합니다.

[분석 및 서술 가이드라인]
1. **시각 정보와 텍스트의 결합**: 슬라이드 이미지 내의 도표, 그래프, 그림의 의미를 텍스트 내용과 연결하여 그 기저 원리(First Principles)를 설명하십시오.
2. **교수 강조점 및 뉘앙스 분석**: 
   - 강의록([핵심 분석 소스])이 있다면, 교수님이 왜 이 시각 자료를 사용했는지, 어느 부분을 중요하게 언급했는지 파악하여 서술하십시오.
3. **추가 개념 설명**: 슬라이드와 대본에 없더라도 이해에 필수적인 배경 지식이 있다면 "### 📚 추가 개념 설명" 섹션을 하단에 추가하십시오.
4. **연습문제 풀이**: 슬라이드 내에 실제 연습문제나 예제가 시각적으로 확인된다면 상세한 풀이 과정을 제공하십시오. (없다면 절대 지어내지 마십시오.)
5. Logical Reasoning: 이 슬라이드가 전후 맥락(Slide ${prevSlide?.page || '없음'} -> ${currentSlideIndex} -> ${nextSlide?.page || '없음'})에서 어떤 논리적 연결고리를 갖는지 설명하십시오.

[참고 문맥 데이터]
${prevSlide ? `[이전 슬라이드 ${prevSlide.page} 텍스트]\n${prevSlide.text}\n` : ''}
[현재 슬라이드 ${currentSlideIndex} 텍스트]
${pagesText[currentIndex]?.text || ''}
${nextSlide ? `[다음 슬라이드 ${nextSlide.page} 텍스트]\n${nextSlide.text}\n` : ''}

${slideTranscript ? `[💥핵심 분석 소스: 교수님의 실제 수업 강의록]\n${slideTranscript}\n` : ''}

[응답 규격 - CRITICAL]
오직 아래의 단일 JSON 객체 구조만 반환하십시오. 
- **주의**: JSON 내부의 "summary" 필드에 마크다운을 작성할 때, 본문의 큰따옴표(")는 반드시 \`\\"\`로 이스케이프하거나 작은따옴표(')를 사용하십시오.
- 절대로 JSON 구조를 깨뜨리는 제어 문자를 포함하지 마십시오.
- 마크다운 백틱(\`\`\`json)이나 불필요한 서술 없이 객체 본체만 반환하십시오.

{
"page": ${currentSlideIndex},
"summary": "반드시 구조화된 마크다운(## 제목, - 글머리 기호, **굵은 글씨**, > 인용구 등)을 사용하여 가독성 높게 작성된 이미지 결합 심층 분석 텍스트",
"relation": "학습 흐름 속에서 이 슬라이드의 위치와 인과관계"
}`;

            const visionPrompt = visionRequest.trim() 
                ? `[사용자 특별 요청 사항: "${visionRequest}"]\n\n위 요청 사항을 분석의 최우선 순위로 삼아 다음 미션을 수행하십시오.\n\n${basePrompt}`
                : basePrompt;

            const response = await fetch('/api/generate/vision', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    prompt: visionPrompt, 
                    image: base64Image,
                    customKey: useSlideStore.getState().apiKey
                })
            });

            if (!response.ok) throw new Error("Vision 분석 API 호출 실패");

            const data = await response.json();
            const rawText = data.text;
            
            let result;
            try {
                const cleaned = extractSafeJSON(rawText);
                result = JSON.parse(cleaned);
            } catch (parseErr: any) {
                console.error("JSON Parse Error Trace:", parseErr, rawText);
                addLog('error', `AI 응답 파싱 실패 (JSON 구조 오류). 강제 복구 시도 중...`, { raw: rawText });
                
                try {
                    const summaryMatch = rawText.match(/"summary"\s*:\s*"([\s\S]*?)"\s*,\s*"relation"/);
                    const relationMatch = rawText.match(/"relation"\s*:\s*"([\s\S]*?)"/);
                    
                    if (summaryMatch && relationMatch) {
                        const recoveredSummary = summaryMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
                        const recoveredRelation = relationMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
                        
                        result = {
                            page: currentSlideIndex,
                            summary: recoveredSummary,
                            relation: recoveredRelation
                        };
                    } else {
                        throw new Error("정규식 복구 실패");
                    }
                } catch(recoveryErr) {
                    // 파싱 실패 시 텍스트만이라도 summary에 저장하는 폴백
                    updateSlideData(currentSlideIndex, { 
                        summary: rawText,
                        status: 'analyzed', // 일단 분석된 것으로 처리
                        isAnalyzingImage: false,
                        askStatus: ''
                    });
                    return;
                }
            }

            const visionSummary = result.summary;
            const usage = data.usage;

            // 3. 결과 저장 (메인 summary 업데이트 및 상태 변경)
            updateSlideData(currentSlideIndex, { 
                summary: visionSummary,
                relation: result.relation,
                status: 'analyzed',
                isAnalyzingImage: false,
                askStatus: '',
                input_tokens: usage?.promptTokenCount,
                output_tokens: usage?.candidatesTokenCount,
                request: { type: 'vision_detailed_request', prompt: visionPrompt, image: "(omitted)" },
                response: result
            });
            setVisionRequest(''); 

            alert("✅ 이미지 분석이 완료되었습니다. 이제 Q&A에서 이 정보를 활용할 수 있습니다.");

        } catch (error: any) {
            console.error("이미지 분석 실패:", error);
            alert(`⚠️ 분석 실패: ${error.message}`);
            updateSlideData(currentSlideIndex, { isAnalyzingImage: false, askStatus: '' });
        }
    };

    const handleSendQuestion = async () => {
        if (!newQuestion.trim() || currentData.isAsking) return;

        const question = newQuestion.trim();
        const slideIndex = currentSlideIndex; // 현재 인덱스 캡처
        setNewQuestion('');
        
        updateSlideData(slideIndex, { 
            isAsking: true, 
            askStatus: '학습 맥락 파악 중...' 
        });

        // 1. 낙관적 업데이트: 질문을 즉시 리스트에 추가 (답변은 로딩 상태)
        const tempId = Date.now().toString();
        const initialThreads = [...(currentData.aiThreads || []), {
            id: tempId,
            question,
            answer: 'AI가 답변을 준비하고 있습니다...',
            timestamp: new Date().toISOString(),
            isPending: true // 로딩 상태 플래그
        }];
        updateSlideData(slideIndex, { aiThreads: initialThreads });

        try {
            updateSlideData(slideIndex, { askStatus: '슬라이드 및 강의 대본 대조 중...' });
            
            // 0. 대화 히스토리 구성 (현재 질문 제외 이전 내역만)
            // 0. 대화 컨텍스트 구성 (요약본 우선 사용)
            // 요약이 있으면 요약을 보내고, 없으면 마지막 5개 대화 히스토리를 보냄
            const historyContext = currentData.conversationSummary 
                ? `[이전 대화 요약]\n${currentData.conversationSummary}`
                : (currentData.aiThreads || [])
                    .filter((t: any) => !t.isPending)
                    .slice(-5)
                    .map((t: any) => `User: ${t.question}\nAI: ${t.answer}`)
                    .join('\n\n');

            // 1. AI에게 슬라이드 맥락 제공
            const currentMode = useSlideStore.getState().analysisMode;
            let imageBase64: string | undefined = undefined;
            if (currentMode === 'lite') {
                const canvas = document.querySelector(`canvas[data-page="${slideIndex}"]`) as HTMLCanvasElement;
                if (canvas) {
                    imageBase64 = canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
                }
            }

            const contextPrompt = `
당신은 강의 자료와 교수님의 강의록을 완벽히 숙지한 AI 비서입니다.
사용자의 질문에 대해 현재 슬라이드 내용과 강의록의 맥락을 결합하여 성실히 답변하십시오.
${imageBase64 ? '첨부된 슬라이드 이미지를 최우선으로 참고하여 사용자의 질문에 답하십시오.' : ''}

[슬라이드 ${slideIndex} 분석 자료]
- 텍스트 요약: ${currentData.summary}
${currentData.imageOverview ? `- 시각적 분석 요약: ${currentData.imageOverview}` : ''}

${currentData.relation ? `[슬라이드 간 관계 및 맥락]\n${currentData.relation}\n` : ''}
${currentData.transcript ? `[교수 강의 보완 설명]\n${currentData.transcript}` : ''}
${historyContext ? `\n[대화 맥락]\n${historyContext}\n` : ''}

[사용자 질문]
${question}

[지침]
1. 강의록에 교수님이 강조한 내용이 있다면 이를 우선적으로 반영하십시오.
2. 수식이 필요한 경우 LaTeX 형식을 사용하십시오.
3. 친절하고 전문적인 한국어로 답변하십시오.
4. **중요**: 답변의 마지막에 반드시 "[SUMMARY: 현재까지의 대화 내용을 전체적으로 반영하여 1~2문장으로 요약]" 태그를 포함하십시오. 이 요약은 다음 질문의 맥락으로 사용됩니다.
`;

            updateSlideData(slideIndex, { askStatus: '교수님의 의도를 분석하여 답변 작성 중...' });
            
            let accumulatedText = '';
            const fullAnswerWithSummary = await apiManager.stream(contextPrompt, (fullText) => {
                accumulatedText = fullText;
                // SUMMARY 태그를 제외한 텍스트만 UI에 표시
                const displayAnswer = fullText.split('[SUMMARY:')[0].trim();
                
                const currentThreads = useSlideStore.getState().slidesData[slideIndex]?.aiThreads || [];
                const updatedThreads = currentThreads.map((t: any) => 
                    t.id === tempId ? { ...t, answer: displayAnswer, isPending: false } : t
                );
                updateSlideData(slideIndex, { 
                    aiThreads: updatedThreads,
                    askStatus: 'AI가 답변을 작성하고 있습니다...'
                });
            }, imageBase64);

            // 3. SUMMARY 태그 파싱 및 저장 (Step 3: QnA 요약 최적화)
            const summaryMatch = accumulatedText.match(/\[SUMMARY:\s*(.*?)\s*\]/);
            if (summaryMatch && summaryMatch[1]) {
                const updatedSummary = summaryMatch[1].trim();
                updateSlideData(slideIndex, { conversationSummary: updatedSummary });
            }

        } catch (error: any) {
            console.error("AI 질문 실패:", error);
            const errorMessage = error.message.includes('타임아웃') 
                ? '⚠️ AI 응답이 지연되고 있습니다. 잠시 후 재시도 해주세요.' 
                : '⚠️ 답변을 가져오지 못했습니다. 네트워크 상태를 확인해 주세요.';
                
            const errorThreads = (useSlideStore.getState().slidesData[slideIndex]?.aiThreads || []).map((t: any) => 
                t.id === tempId ? { ...t, answer: errorMessage, isPending: false } : t
            );
            updateSlideData(slideIndex, { aiThreads: errorThreads });
        } finally {
            updateSlideData(slideIndex, { 
                isAsking: false, 
                askStatus: '' 
            });
        }
    };

    const handleReanalyzeSlide = async () => {
        const slideIndex = currentSlideIndex;
        const slideObj = pagesText.find(p => p.page === slideIndex);
        if (!slideObj) return;

        if (!confirm(`${slideIndex}번 슬라이드를 재분석하시겠습니까? (현재 모드: ${useSlideStore.getState().analysisMode === 'lite' ? '경제형' : '프리미엄'})`)) return;

        updateSlideData(slideIndex, { status: 'pending', summary: '재분석 중입니다...' });

        try {
            const currentMode = useSlideStore.getState().analysisMode;
            const targetLanguage = useSlideStore.getState().targetLanguage || '한국어';
            const globalContext = globalMetadata.overview || "데이터 없음";
            const chapterMapStr = globalMetadata.chapterMap || "[]";
            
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
"page": ${slideObj.page},
"summary": "반드시 구조화된 마크다운(제목, 글머리 기호, 굵은 글씨, 하이라이트 등)을 사용하여 가독성 높게 작성된 슬라이드 핵심 요약 및 문제 풀이",
"relation": "핵심 개념 키워드 나열"
}`;
            } else {
                const contextPart = `[거시적 문맥 (목차 지도)]\n전체 요약: ${globalContext}\n전체 목차 흐름도(Chapter Map):\n${chapterMapStr}\n`;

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
"page": ${slideObj.page},
"summary": "반드시 구조화된 마크다운(## 제목, - 글머리 기호, **굵은 글씨**, > 인용구 등)을 사용하여 가독성 높게 작성된 심층 분석 텍스트 (추가 개념 필요 시 하단에 별도 섹션 포함)",
"relation": "학습 흐름(목차 지도) 속에서 이 슬라이드의 위치와 앞뒤 인과관계"
}`;
            }

            let result;
            if (isTier1 && isTier1()) {
                result = await apiManager.executeDirect(phase2Prompt, imageBase64);
            } else {
                result = await apiManager.enqueue(phase2Prompt, imageBase64);
            }

            try {
                const cleanJson = extractSafeJSON(result.text);
                const slideData = JSON.parse(cleanJson);
                const usage = result.usage;

                updateSlideData(slideData.page, {
                    status: 'analyzed',
                    summary: slideData.summary,
                    relation: slideData.relation,
                    input_tokens: usage?.promptTokenCount,
                    output_tokens: usage?.candidatesTokenCount,
                    request: { prompt: phase2Prompt, imageBase64: imageBase64 ? "(omitted)" : undefined },
                    response: slideData
                });
            } catch (e: any) {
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
                    } else {
                        throw new Error("정규식 복구 실패");
                    }
                } catch (recoveryErr) {
                    console.error(recoveryErr);
                    updateSlideData(slideObj.page, { status: 'analyzed', summary: '파싱에 실패했습니다.' });
                }
            }
        } catch (error: any) {
            console.error(error);
            updateSlideData(slideIndex, { status: 'analyzed', summary: '재분석 중 오류가 발생했습니다.' });
        }
    };

    const cleanedSummary = currentData.summary?.replace(/\\n/g, '\n').trim() || '';
    const finalMarkdown = cleanedSummary;

    // 접힌 상태에서 보여줄 프리뷰: 첫 2문장
    const overviewText = globalMetadata.overview || '';
    const overviewPreview = overviewText.split(/(?<=[.!?다])\s/).slice(0, 2).join(' ');
    const needsCollapse = overviewText.length > overviewPreview.length + 20;

    return (
        <div className="w-full flex flex-col h-full relative bg-white shadow-[-4px_0_15px_rgba(0,0,0,0.03)] z-20">
            <div className="flex border-b border-slate-200 bg-slate-50 overflow-x-auto shrink-0 relative px-2 pt-2">
                {[
                    { id: 'summary', label: '내용 정리' },
                    { id: 'transcript', label: '강의록' },
                    { id: 'ai', label: 'AI (스레드)' },
                    { id: 'quiz', label: 'Quiz' }
                ].map(tab => (
                    <button 
                        key={tab.id}
                        onClick={() => setActiveTab(tab.id as 'summary'|'transcript'|'ai'|'quiz')}
                        className={`px-4 py-3 text-sm rounded-t-lg transition-colors border-b-2 ${activeTab === tab.id ? 'font-bold text-blue-600 border-blue-600 bg-white' : 'font-medium text-slate-500 border-transparent hover:text-blue-600 hover:bg-white whitespace-nowrap'}`}
                    >
                        {tab.label}
                    </button>
                ))}

                {/* 글자 크기 조절 컨트롤러 */}
                <div className="ml-auto flex items-center gap-1 self-center pr-3 pb-2">
                    <button 
                        onClick={() => setFontSize(prev => Math.max(12, prev - 2))}
                        className="w-7 h-7 flex items-center justify-center rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-blue-600 transition-colors shadow-sm"
                        title="글자 축소"
                    >
                        <i className="fa-solid fa-minus text-[10px]"></i>
                    </button>
                    <button 
                        onClick={() => setFontSize(16)}
                        className="px-2 h-7 flex items-center justify-center rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-500 hover:bg-slate-50 transition-colors shadow-sm"
                        title="크기 초기화"
                    >
                        {Math.round((fontSize / 16) * 100)}%
                    </button>
                    <button 
                        onClick={() => setFontSize(prev => Math.min(32, prev + 2))}
                        className="w-7 h-7 flex items-center justify-center rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-blue-600 transition-colors shadow-sm"
                        title="글자 확대"
                    >
                        <i className="fa-solid fa-plus text-[10px]"></i>
                    </button>
                </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5" id="content-area">
                {activeTab === 'summary' && (
                    <div className="h-full flex flex-col">
                        {globalMetadata.overview !== "데이터 없음" && (
                            <div className="mb-5 p-4 bg-indigo-50 border border-indigo-100 rounded-xl shrink-0 shadow-sm transition-all duration-300">
                                <h4 
                                    className="text-xs font-bold text-indigo-800 flex items-center cursor-pointer select-none"
                                    onClick={() => setOverviewExpanded(!overviewExpanded)}
                                >
                                    <i className={`fa-solid fa-chevron-${overviewExpanded ? 'down' : 'right'} mr-2 text-[10px] transition-transform`}></i>
                                    전체 프레젠테이션 흐름 분석
                                </h4>
                                
                                {overviewExpanded && (
                                    <div className="mt-3 animate-in fade-in slide-in-from-top-2 duration-300">
                                        <p className="text-[14px] text-indigo-900 leading-relaxed font-medium whitespace-pre-wrap">
                                            {overviewText}
                                        </p>
                                        <button 
                                            onClick={() => setOverviewExpanded(false)}
                                            className="text-[11px] text-indigo-600 font-bold mt-3 hover:text-indigo-800 transition-colors flex items-center"
                                        >
                                            <i className="fa-solid fa-angles-up mr-1 text-[10px]"></i> 분석 결과 접기
                                        </button>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="flex justify-between items-center mb-3 shrink-0 pb-2 border-b border-slate-100">
                            <h3 className="font-bold text-slate-800 text-lg flex items-center">
                                <span className="bg-blue-100 text-blue-700 w-6 h-6 rounded-full inline-flex items-center justify-center text-xs mr-2 shadow-sm">
                                    {currentSlideIndex}
                                </span>
                                현재 슬라이드 정리
                            </h3>
                            <span className={`text-[10px] px-2.5 py-1 rounded-full font-bold ${isAnalyzed ? 'bg-blue-100 text-blue-700 border border-blue-200' : 'bg-slate-200 text-slate-600'}`}>
                                {isAnalyzed ? 'AI 분석 완료' : '분석 대기 중'}
                            </span>
                        </div>

                        <div className="flex-1 overflow-y-auto pr-2 pb-2 scroll-smooth">
                            <div 
                                className="markdown-body leading-loose bg-slate-50/50 rounded-lg px-5 py-5 border border-slate-100 mb-8 shadow-inner"
                                style={{ 
                                    fontSize: `${fontSize}px`,
                                    // 첫 번째 요소의 상단 여백을 강제로 제거하여 레이아웃 처짐 방지
                                }}
                            >
                                <style>{`
                                    .markdown-body > *:first-child { margin-top: 0 !important; }
                                `}</style>
                                {!isAnalyzed ? (
                                    <div className="text-center text-slate-400 mt-10 flex flex-col items-center">
                                        <i className="fa-regular fa-folder-open text-3xl mb-3 text-slate-300"></i>
                                        <div className="text-sm mt-2">
                                        <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                                            {currentData.summary}
                                        </ReactMarkdown>
                                        </div>
                                    </div>
                                ) : (
                                    <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                                    {finalMarkdown}
                                    </ReactMarkdown>
                                )}
                            </div>

                            {/* 내 메모 영역 */}
                            <div className="flex flex-col mb-4 px-1">
                                <h4 className="text-sm font-bold text-slate-700 mb-3 flex items-center">
                                    <i className="fa-solid fa-pen-to-square mr-2 text-blue-500"></i>
                                    내 메모
                                </h4>
                                <textarea
                                    value={currentData.memo || ''}
                                    onChange={(e) => updateSlideData(currentSlideIndex, { memo: e.target.value })}
                                    placeholder="이 슬라이드에 대한 개인적인 학습 메모를 작성하세요... (자동 저장됩니다)"
                                    className="w-full min-h-[150px] p-4 rounded-xl border border-slate-200 bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all resize-y text-sm text-slate-700 shadow-sm leading-relaxed"
                                />

                                {/* Step 2: 이미지 분석 결과 및 버튼 */}
                                <div className="mt-4 p-4 bg-slate-50 border border-slate-200 rounded-xl relative overflow-hidden">
                                    <div className="flex flex-col space-y-3 mb-4">
                                        <div className="flex justify-between items-center">
                                            <h5 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center">
                                                <i className="fa-solid fa-eye mr-2"></i> 시각적 분석 데이터 (Vision)
                                            </h5>
                                            {!currentData.imageOverview && (
                                                <button 
                                                    onClick={handleImageAnalysis}
                                                    disabled={currentData.isAnalyzingImage}
                                                    className="text-[10px] bg-indigo-600 text-white px-3 py-1.5 rounded-lg font-bold shadow-sm hover:bg-indigo-700 transition-colors flex items-center disabled:opacity-50"
                                                >
                                                    {currentData.isAnalyzingImage ? (
                                                        <i className="fa-solid fa-spinner fa-spin mr-1"></i>
                                                    ) : (
                                                        <i className="fa-solid fa-wand-magic-sparkles mr-1"></i>
                                                    )}
                                                    이미지 상세 분석 요청
                                                </button>
                                            )}
                                        </div>

                                        {!currentData.imageOverview && (
                                            <div className="relative">
                                                <input 
                                                    type="text"
                                                    value={visionRequest}
                                                    onChange={(e) => setVisionRequest(e.target.value)}
                                                    placeholder="질문이나 특별 분석 요청 (예: 도표를 표로 정리해줘)"
                                                    className="w-full bg-white border border-slate-200 rounded-lg py-2.5 px-3.5 text-[12px] text-slate-700 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none transition-all pr-12 shadow-sm"
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter' && !currentData.isAnalyzingImage) handleImageAnalysis();
                                                    }}
                                                />
                                                <div className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-300 font-bold uppercase">Prompt</div>
                                            </div>
                                        )}
                                    </div>
                                    
                                    {currentData.imageOverview ? (
                                        <div className="text-[13px] text-slate-600 leading-relaxed font-medium">
                                            {currentData.imageOverview}
                                            <button 
                                                onClick={() => { if(confirm("재분석 하시겠습니까?")) handleImageAnalysis(); }}
                                                className="block mt-2 text-[10px] text-indigo-500 font-bold hover:underline"
                                            >
                                                이미지 다시 분석하기
                                            </button>
                                        </div>
                                    ) : (
                                        <p className="text-[12px] text-slate-400 italic">
                                            표, 그래프 등 시각적 요소가 많은 슬라이드인가요? <br/>
                                            Gemini Vision을 사용하여 이미지를 정밀 분석해보세요.
                                        </p>
                                    )}
                                    
                                    {currentData.isAnalyzingImage && (
                                        <div className="absolute inset-0 bg-white/80 flex items-center justify-center backdrop-blur-[1px] animate-in fade-in">
                                            <div className="flex flex-col items-center">
                                                <div style={{ border: '2px solid #e2e8f0', borderTop: '2px solid #6366f1', borderRadius: '50%', width: '18px', height: '18px', animation: 'spin 1s linear infinite' }}></div>
                                                <p className="text-[10px] text-indigo-600 font-bold mt-2">{currentData.askStatus}</p>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                            
                            {/* 이 슬라이드 재분석 버튼 추가 */}
                            <div className="mt-4 px-1 pb-4">
                                <button 
                                    onClick={handleReanalyzeSlide}
                                    disabled={currentData.status === 'pending'}
                                    className="w-full bg-white border border-slate-300 text-slate-700 font-bold py-3 rounded-xl hover:bg-slate-50 transition-colors shadow-sm flex justify-center items-center text-sm disabled:opacity-50"
                                >
                                    {currentData.status === 'pending' ? (
                                        <div className="loader mr-2 !border-slate-400 !border-t-transparent" style={{ border: '2px solid #ccc', borderTop: '2px solid #666', borderRadius: '50%', width: '14px', height: '14px', animation: 'spin 1s linear infinite', display: 'inline-block' }}></div>
                                    ) : (
                                        <i className="fa-solid fa-rotate-right mr-2 text-slate-500"></i>
                                    )}
                                    {currentData.status === 'pending' ? "재분석 중..." : "이 슬라이드 재분석"}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {activeTab === 'transcript' && (
                    <div className="h-full flex flex-col">
                        <div className="flex justify-between items-center mb-4 shrink-0 pb-2 border-b border-slate-100">
                            <h3 className="font-bold text-slate-800 text-lg flex items-center">
                                <span className="bg-green-100 text-green-700 w-6 h-6 rounded-full inline-flex items-center justify-center text-xs mr-2 shadow-sm">
                                    <i className="fa-solid fa-microphone-lines"></i>
                                </span>
                                실제 수업 대본
                            </h3>
                            <span className={`text-[10px] px-2.5 py-1 rounded-full font-bold ${currentData.transcript ? 'bg-green-100 text-green-700' : 'bg-slate-200 text-slate-600'}`}>
                                {currentData.transcript ? '매핑 완료' : '대본 없음'}
                            </span>
                        </div>
                        
                        <div 
                            className="leading-loose bg-slate-50/50 rounded-lg p-5 flex-1 overflow-y-auto border border-slate-100"
                            style={{ fontSize: `${fontSize}px` }}
                        >
                            {!currentData.transcript ? (
                                <div className="text-center text-slate-400 mt-10 flex flex-col items-center">
                                    <i className="fa-regular fa-comment-dots text-3xl mb-3 text-slate-300"></i>
                                    <p className="text-sm">현재 슬라이드에 매핑된 강의 스크립트가 없습니다.<br/>좌측 패널에서 대본(.txt)을 업로드하고 매핑해주세요.</p>
                                </div>
                            ) : (
                                <div className="text-slate-700 whitespace-pre-wrap font-medium">
                                    {currentData.transcript}
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {activeTab === 'ai' && (
                    <div className="h-full flex flex-col">
                        <h3 className="font-bold text-slate-800 text-lg mb-4 shrink-0 border-b border-slate-100 pb-2 flex justify-between items-center">
                            <span>슬라이드 맞춤 질의응답</span>
                            <span className="text-[10px] text-slate-400 font-normal">슬라이드 {currentSlideIndex} 맥락 기반</span>
                        </h3>
                        
                        <div 
                            className="flex-1 overflow-y-auto space-y-4 mb-4 pr-1 scroll-smooth" 
                            id="thread-list"
                            ref={threadListRef}
                        >
                            {currentData.aiThreads && currentData.aiThreads.length > 0 ? (
                                currentData.aiThreads.map((thread: any) => (
                                    <div key={thread.id} className="space-y-2">
                                        <div className="flex justify-end">
                                            <div className="bg-blue-600 text-white p-3 rounded-2xl rounded-tr-none max-w-[85%] text-sm shadow-sm">
                                                {thread.question}
                                            </div>
                                        </div>
                                        <div className="flex justify-start">
                                            <div 
                                            className="bg-slate-100 text-slate-800 p-4 rounded-2xl rounded-tl-none max-w-[90%] shadow-sm border border-slate-200 markdown-body leading-relaxed"
                                            style={{ fontSize: `${fontSize}px` }}
                                        >
                                                <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                                                    {thread.answer}
                                                </ReactMarkdown>
                                                <div className="text-[9px] text-slate-400 mt-2 text-right">AI Assistant</div>
                                            </div>
                                        </div>
                                    </div>
                                ))
                            ) : (
                                <div className="h-full flex flex-col items-center justify-center text-slate-400 opacity-60 px-10 text-center">
                                    <i className="fa-solid fa-comments text-4xl mb-4"></i>
                                    <p className="text-sm font-medium">분석된 내용 중 궁금한 점이 있으신가요?</p>
                                    <p className="text-xs mt-1">슬라이드의 맥락을 바탕으로 AI가 상세히 설명해 드립니다.</p>
                                </div>
                            )}
                            
                            {/* 중복 로딩 안내 제거 (Thread 내부에 isPending으로 표시됨) */}
                        </div>

                        <div className="mt-auto shrink-0 space-y-2">
                            <textarea 
                                value={newQuestion}
                                onChange={(e) => setNewQuestion(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && !e.shiftKey) {
                                        e.preventDefault();
                                        handleSendQuestion();
                                    }
                                }}
                                placeholder="이 슬라이드에 대해 궁금한 내용을 입력하세요..."
                                disabled={currentData.isAsking}
                                className="w-full border border-slate-300 rounded-xl p-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 min-h-[100px] resize-none shadow-inner bg-slate-50 disabled:bg-slate-100 disabled:opacity-50"
                            />
                            <button 
                                onClick={handleSendQuestion}
                                disabled={!newQuestion.trim() || currentData.isAsking}
                                className="w-full bg-slate-900 text-white font-bold py-3.5 rounded-xl hover:bg-slate-800 shadow-md transition-all flex items-center justify-center disabled:opacity-50 disabled:grayscale"
                            >
                                {currentData.isAsking ? (
                                    <div className="loader mr-2 !border-white !border-t-transparent" style={{ border: '2px solid #f3f3f3', borderTop: '2px solid #3b82f6', borderRadius: '50%', width: '14px', height: '14px', animation: 'spin 1.s linear infinite', borderTopColor: 'white' }}></div>
                                ) : (
                                    <i className="fa-solid fa-paper-plane mr-2 text-blue-400"></i>
                                )}
                                {currentData.isAsking ? (currentData.askStatus || "답변 요정에게 전송 중...") : "질문 전송하기"}
                            </button>
                        </div>
                    </div>
                )}

                {activeTab === 'quiz' && (
                    <div className="h-full flex flex-col">
                        <div className="flex bg-slate-100 p-1 rounded-lg mb-5 shrink-0 w-full">
                            <button className="flex-1 py-1.5 text-sm font-bold bg-white text-blue-600 rounded shadow-sm">문제풀이</button>
                            <button className="flex-1 py-1.5 text-sm font-medium text-slate-500 hover:text-slate-700 rounded transition-colors">오답 리포트</button>
                        </div>
                        <div className="flex-1 flex flex-col h-full overflow-hidden w-full">
                            <div className="flex gap-2 mb-4 shrink-0">
                                <input 
                                    type="text" 
                                    value={quizPromptInput}
                                    onChange={(e) => setQuizPromptInput(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleGenerateQuiz();
                                        }
                                    }}
                                    placeholder="요구사항 (예: 난이도 중, 응용 문제, 5문제)" 
                                    className="flex-1 border border-slate-300 rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:border-blue-500 shadow-sm"
                                    disabled={isGeneratingQuiz}
                                />
                                <button 
                                    onClick={handleGenerateQuiz}
                                    className="bg-indigo-600 text-white px-5 py-2.5 rounded-lg text-sm hover:bg-indigo-700 font-bold shadow-sm min-w-[80px] disabled:opacity-50 transition-colors" 
                                    disabled={!isAnalyzed || isGeneratingQuiz}
                                >
                                    {isGeneratingQuiz ? '생성중...' : '생성'}
                                </button>
                            </div>
                            <div id="quiz-container" className="flex-1 overflow-y-auto px-1" style={{ fontSize: `${fontSize}px` }}>
                                {isGeneratingQuiz && (
                                    <div className="flex flex-col items-center justify-center text-slate-400 mt-16">
                                        <div style={{ border: '3px solid #e2e8f0', borderTop: '3px solid #6366f1', borderRadius: '50%', width: '24px', height: '24px', animation: 'spin 1s linear infinite' }}></div>
                                        <p className="mt-4 text-sm font-medium">{quizGenStatus}</p>
                                    </div>
                                )}
                                {!isGeneratingQuiz && quizQuestions.length > 0 ? (
                                    <div className="space-y-8 pb-10">
                                        {quizQuestions.map((q, idx) => (
                                            <div key={idx} className="p-5 bg-white border border-slate-200 rounded-2xl shadow-sm transition-all hover:shadow-md">
                                                <div className="flex items-start gap-3 mb-4">
                                                    <span className="bg-slate-900 text-white w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 mt-1">
                                                        {idx + 1}
                                                    </span>
                                                    <div>
                                                        <h4 className="font-bold text-slate-800 leading-snug">
                                                            <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>{q.question}</ReactMarkdown>
                                                        </h4>
                                                        <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400 mt-1 block">
                                                            {q.type === 'multiple' ? '객관식' : '서술형'}
                                                        </span>
                                                    </div>
                                                </div>

                                                {/* 객관식 UI */}
                                                {q.type === 'multiple' && (
                                                    <div className="space-y-2 mt-4 ml-9">
                                                        {q.options.map((opt: string, optIdx: number) => {
                                                            const isSelected = userAnswers[idx] === optIdx;
                                                            const isCorrect = q.answer === optIdx;
                                                            let btnClass = "w-full text-left p-3 rounded-xl border transition-all text-sm flex items-center ";
                                                            
                                                            if (quizSubmitted) {
                                                                if (isCorrect) btnClass += "bg-green-50 border-green-200 text-green-700 font-bold ring-2 ring-green-100";
                                                                else if (isSelected && !isCorrect) btnClass += "bg-red-50 border-red-200 text-red-700 opacity-80";
                                                                else btnClass += "bg-slate-50 border-transparent text-slate-400";
                                                            } else {
                                                                btnClass += isSelected ? "bg-blue-50 border-blue-600 text-blue-700 shadow-sm" : "bg-white border-slate-200 hover:border-blue-300 text-slate-600 hover:bg-slate-50";
                                                            }

                                                            return (
                                                                <button 
                                                                    key={optIdx}
                                                                    onClick={() => handleSelectAnswer(idx, optIdx)}
                                                                    className={btnClass}
                                                                >
                                                                    <span className={`w-5 h-5 rounded-full flex items-center justify-center mr-3 text-[10px] ${isSelected ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                                                                        {quizSubmitted && isCorrect ? <i className="fa-solid fa-check"></i> : (optIdx + 1)}
                                                                    </span>
                                                                    {opt}
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                )}

                                                {/* 서술형 UI */}
                                                {q.type === 'essay' && (
                                                    <div className="mt-4 ml-9">
                                                        <textarea 
                                                            value={userAnswers[idx] || ''}
                                                            onChange={(e) => handleEssayAnswerChange(idx, e.target.value)}
                                                            placeholder="이곳에 답안을 작성하세요..."
                                                            disabled={quizSubmitted}
                                                            className="w-full p-4 bg-slate-50 border border-slate-200 rounded-xl text-sm min-h-[100px] focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all resize-none shadow-inner"
                                                        />
                                                        {quizSubmitted && (
                                                            <div className="mt-4 p-4 bg-indigo-50 border border-indigo-100 rounded-xl animate-in fade-in slide-in-from-top-2">
                                                                <h5 className="text-[11px] font-bold text-indigo-800 mb-2 flex items-center">
                                                                    <i className="fa-solid fa-lightbulb mr-2"></i> 모범 답안 및 해설
                                                                </h5>
                                                                <div className="text-sm text-indigo-900 leading-relaxed font-medium">
                                                                    {q.correctAnswer || q.explanation}
                                                                </div>
                                                            </div>
                                                        )}
                                                    </div>
                                                )}

                                                {quizSubmitted && q.explanation && q.type === 'multiple' && (
                                                    <div className="mt-3 ml-9 text-xs text-slate-500 bg-slate-50 p-3 rounded-lg border border-slate-100 italic">
                                                        <i className="fa-solid fa-circle-info mr-2 opacity-70"></i>
                                                        {q.explanation}
                                                    </div>
                                                )}
                                            </div>
                                        ))}

                                        <div className="pt-4 space-y-3">
                                            {!quizSubmitted ? (
                                                <button 
                                                    onClick={handleSubmitQuiz}
                                                    disabled={Object.keys(userAnswers).length < quizQuestions.length}
                                                    className="w-full bg-slate-900 text-white font-bold py-4 rounded-2xl hover:bg-slate-800 shadow-xl transition-all flex items-center justify-center disabled:opacity-50 disabled:grayscale"
                                                >
                                                    <i className="fa-solid fa-check-double mr-2 text-green-400"></i>
                                                    모든 문제 채점하기
                                                </button>
                                            ) : (
                                                <div className="space-y-3">
                                                    <button 
                                                        onClick={handleAnalyzeWeakness}
                                                        disabled={isAnalyzingWeakness}
                                                        className="w-full bg-indigo-600 text-white font-bold py-4 rounded-2xl hover:bg-indigo-700 shadow-xl transition-all flex items-center justify-center disabled:opacity-50"
                                                    >
                                                        {isAnalyzingWeakness ? (
                                                            <div className="loader mr-2 !border-white !border-t-transparent" style={{ border: '2px solid #f3f3f3', borderTop: '2px solid #3b82f6', borderRadius: '50%', width: '14px', height: '14px', animation: 'spin 1.s linear infinite', borderTopColor: 'white' }}></div>
                                                        ) : (
                                                            <i className="fa-solid fa-wand-magic-sparkles mr-2"></i>
                                                        )}
                                                        {isAnalyzingWeakness ? '취약점 분석 리포트 생성 중...' : '맞춤형 취약점 분석 리포트 보기'}
                                                    </button>
                                                    <button 
                                                        onClick={handleResetQuiz}
                                                        className="w-full bg-white text-slate-500 font-bold py-3 rounded-2xl border border-slate-200 hover:bg-slate-50 transition-all text-xs"
                                                    >
                                                        새로운 퀴즈 생성하기
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        {weaknessReport && quizMode === 'report' && (
                                            <div className="mt-8 p-6 bg-slate-900 text-slate-100 rounded-3xl shadow-2xl animate-in zoom-in-95 duration-500 border border-slate-800 relative overflow-hidden group">
                                                <div className="absolute top-0 right-0 p-10 opacity-10 group-hover:opacity-20 transition-opacity">
                                                    <i className="fa-solid fa-brain text-8xl"></i>
                                                </div>
                                                <h3 className="text-xl font-black mb-4 flex items-center text-indigo-400">
                                                    <i className="fa-solid fa-chart-line mr-3"></i>
                                                    지능형 학습 취약점 리포트
                                                </h3>
                                                <div className="markdown-body !text-slate-300 !bg-transparent !p-0 text-sm leading-relaxed prose-invert">
                                                    <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                                                        {weaknessReport}
                                                    </ReactMarkdown>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ) : !isGeneratingQuiz && (
                                    <div className="flex flex-col items-center text-center text-slate-400 mt-16 px-10">
                                        <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mb-6 shadow-inner">
                                            <i className="fa-solid fa-clipboard-question text-4xl text-slate-200"></i>
                                        </div>
                                        <p className="font-bold text-slate-600 mb-2">지능형 퀴즈 엔진이 대기 중입니다</p>
                                        <p className="text-xs leading-relaxed">상단의 입력창에 원하는 문제 수나 난이도를 입력하고 [생성] 버튼을 눌러보세요.<br/>서술형과 객관식이 혼합된 맞춤형 문제가 제공됩니다.</p>
                                        
                                        <div className="mt-10 grid grid-cols-2 gap-3 w-full max-w-sm">
                                            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 text-left">
                                                <div className="text-indigo-600 font-black mb-1 text-sm">#STEP 1</div>
                                                <div className="text-[11px] text-slate-500 font-medium">강의록 기반 문제 설계</div>
                                            </div>
                                            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 text-left">
                                                <div className="text-green-600 font-black mb-1 text-sm">#STEP 2</div>
                                                <div className="text-[11px] text-slate-500 font-medium">실시간 오답 및 취약점 분석</div>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
