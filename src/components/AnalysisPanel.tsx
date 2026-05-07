'use client';
import { useState, useEffect, useRef } from 'react';
import { useSlideStore } from '@/store/useSlideStore';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { apiManager } from '@/services/apiQueue';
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
    const [customReanalyzePrompt, setCustomReanalyzePrompt] = useState('');
    const [isPromptOpen, setIsPromptOpen] = useState(false);

    // Auto-scroll effect
    useEffect(() => {
        if (threadListRef.current && activeTab === 'ai') {
            threadListRef.current.scrollTop = threadListRef.current.scrollHeight;
        }
    }, [slidesData[currentSlideIndex]?.aiThreads, activeTab]);

    useEffect(() => {
        setCustomReanalyzePrompt('');
        setIsPromptOpen(false);
    }, [currentSlideIndex]);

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

    // Compute default prompt for re-analysis so user can view/edit it
    const currentIndex = pagesText.findIndex(p => p.page === currentSlideIndex);
    const slideTranscript = currentData.transcript || '';
    const globalContext = globalMetadata.overview || '데이터 없음';

    const defaultReanalyzePrompt = `당신은 시각적 복잡성과 학술적 맥락을 통합하여 지식을 직관적으로 해부해 주는 **최고급 학술 도해 해설가**입니다.

[거시적 문맥 흐름도]
전체 요약: ${globalContext}
현재 분석 중인 [${currentSlideIndex}번] 슬라이드는 앞뒤 문맥 위에서, 첨부된 시각 정보와 결합하여 심층 분석되어야 합니다.

[분석 및 서술 가이드라인]
1. 🔍 **시각 데이터의 언어화**: 이미지에 포함된 다이어그램, 데이터 그래프, 알고리즘 구조 등이 있다면 눈에 보이지 않는 상호작용과 핵심 의미를 텍스트로 풀어 명확히 설명하세요.
2. 🔗 **텍스트와 이미지의 연결**: 슬라이드 원문 텍스트 및 오디오(강의록)가 단순히 이미지를 설명하고 있는지, 아니면 비판/확장하고 있는지 파악하여 기저 원리를 밝히세요.
3. 📝 **구조화된 테이블 변환**: 정보가 너무 산발적이거나 비교 대조군이 명확하다면 마크다운 테이블(표)로 정리해 시각적 효율성을 극대화하세요.
4. 🔢 **문제/예제 해설**: 만약 첨부된 캡처본에 연습문제나 수식이 있다면, 문제를 식별하고 풀이 과정을 수학적/논리적 단계별로 아주 상세하게 서술하세요.
5. 🎯 **핵심 메시지와 의의**: 그래서 이 슬라이드가 궁극적으로 전달하고자 하는 '핵심 메시지(하고자 하는 말)'가 무엇인지, 그리고 전체 학습 흐름에서 가지는 '의의(Significance)'를 명확히 짚어주세요.

[참고 문맥 데이터]
[현재 슬라이드 원본 추출 텍스트]
${pagesText[currentIndex]?.text || ''}
${slideTranscript ? `\n[💥교수님의 강의록 (해설의 절대적 힌트)]\n${slideTranscript}\n` : ''}

[응답 규격 - CRITICAL]
오직 아래의 단일 JSON 객체 구조만 반환해야 하며, 어떠한 마크다운 백틱(\`\`\`)도 객체를 감싸는 데 사용하지 마십시오.
내부 summary 필드는 마크다운 헤딩(##), 볼드(**), 테이블, 코트(\`> \`)를 아름답게 조합하여 매우 시각적이고 전문적인 해설로 구성되어야 합니다. 큰따옴표(")는 이스케이프(\\") 처리하세요.
수식(Math) 작성 시 반드시 인라인 수식은 \`$수식$\`, 블록 수식은 \`$$수식$$\` 형태(LaTeX 기호)만 사용하세요. 마크다운 파서 오류를 방지하기 위해 \`\\(\`나 \`\\[\` 같은 괄호형 수식 표기법은 절대 사용하지 마십시오.
반드시 아래 JSON 스키마에서 "page" 값은 입력된 숫자에 구애받지 않고 무조건 ${currentSlideIndex} 로 강제 고정하여 반환하십시오. (이미지 내 적힌 페이지 번호 무시)

{
"page": ${currentSlideIndex},
"summary": "구조화된 마크다운을 사용한 고품질/고밀도의 텍스트-이미지 결합 심도 분석 해설 리포트",
"relation": "학습 흐름 속에서의 역할 (간결하게)"
}`;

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

            const quizPrompt = `당신은 아이비리그 대학의 수석 평가 설계자이자 교육 퀴즈 전문가입니다.
아래 슬라이드의 핵심 요약과 교수님의 강의록을 분석하여, 학생들의 **인지적 이해도와 응용력을 완벽하게 검증할 수 있는 최상급 객관식 퀴즈**를 출제해야 합니다.

[분석 및 출제 원칙]
1. 단순 암기식 내용보다, 원리에 대한 이해와 응용을 묻는 질문을 1문제 이상 포함하세요.
2. 선택지(Options)는 매력적인 오답(Distractors)을 포함하여 변별력이 높게 설계해야 합니다.
3. 해설(Explanation)은 단순히 정답을 확인하는 수준이 아니라, "왜 다른 보기는 오답인지"와 핵심 개념의 원리를 다시 한번 짚어주는 미니 강의 수준으로 상세하게 작성하세요.

[슬라이드 ${currentSlideIndex} 분석 요약]
${currentData.summary}

${currentData.transcript ? `[교수 강의록 (중요 출제 기반)]\n${currentData.transcript}` : ''}

[출제 요청 (난이도 및 문항 수)]
${userReq}

[응답 규격 - CRITICAL]
응답은 반드시 아래 JSON 스키마를 완벽히 준수해야 하며, 어떠한 마크다운 백틱(\`\`\`)도 객체를 감싸는 데 사용하지 마십시오.
수식(Math) 작성 시 반드시 인라인 수식은 \`$수식$\`, 블록 수식은 \`$$수식$$\` 형태(LaTeX 기호)만 사용하세요. 마크다운 파서 오류를 방지하기 위해 \`\\(\`나 \`\\[\` 같은 괄호형 수식 표기법은 절대 사용하지 마십시오.
{
  "questions": [
    {
      "id": 1,
      "question": "문제 내용 (명확하고 논리적인 질문)",
      "options": ["①선택지1", "②선택지2", "③선택지3", "④선택지4"],
      "answer": 0,
      "explanation": "정답이 0인 이유와 오답 함정에 대한 분석을 포함한 심층 해설"
    }
  ]
}
* answer 필드는 정답 선택지의 0-based 인덱스 구조를 가집니다.`;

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

            // 퀴즈 로깅 전달 (ai_logs_global 트리거)
            const modelType = quizResult.modelType || 1;
            const isGpt = modelType === 1;
            const input_tokens = isGpt ? quizResult.usage?.prompt_tokens : quizResult.usage?.promptTokenCount;
            const output_tokens = isGpt ? quizResult.usage?.completion_tokens : quizResult.usage?.candidatesTokenCount;

            updateSlideData(currentSlideIndex, {
                input_tokens: input_tokens || 0,
                output_tokens: output_tokens || 0,
                modelType: modelType,
                request: { type: 'quiz_generation', prompt: quizPrompt },
                response: res
            });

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

            const analysisPrompt = `당신은 학생 개개인의 인지적 사각지대를 찾아내고 교정해 주는 1:1 맞춤형 AI 튜터입니다.
아래 제공된 [학생의 오답 내역] 및 [강의 원본 맥락]을 심층 분석하여, 단순한 문제 풀이를 넘어 학생의 '개념적 취약점'을 보완하는 리포트를 작성해야 합니다.

[오답 내역]
${wrongSummary}

[강의 원본 맥락 (슬라이드 ${currentSlideIndex})]
${currentData.summary?.substring(0, 1000)}

[분석 및 작성 가이드라인]
1. 💡 **취약점 스캔**: 학생이 고른 오답들을 관통하는 '공통적인 논리적 오류'나 '오해하고 있는 핵심 개념'을 진단하세요.
2. 🔄 **개념 교정 (First Principles)**: 학생이 부족한 기저 원리(First Principles)를 매우 쉽게, 비유 등을 사용하여 다시 한번 풀어서 설명해 주세요.
3. 🎯 **행동 중심의 복습 전략**: "무엇을 다시 읽어보라" 수준이 아닌, "어떤 방식으로 사고의 흐름을 고쳐라"와 같은 구체적이고 실천적인 복습 가이드를 제시하세요.

결과는 읽기 쉽게 한국어로 번역된 형태의 구조적인 마크다운(제목, 글머리 기호, 이모지 등 적극 활용)으로 출력하세요.`;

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
    const handleReanalyzeSlide = async () => {
        if (currentData.isAnalyzingImage || !pdfDoc) return;

        updateSlideData(currentSlideIndex, { 
            isAnalyzingImage: true,
            askStatus: '슬라이드 이미지 캡처 중...' 
        });

        try {
            // 1. PDF 페이지를 고해상도 이미지(Base64)로 변환
            const page = await pdfDoc.getPage(currentSlideIndex);
            const viewport = page.getViewport({ scale: 2.0 }); 
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            canvas.height = viewport.height;
            canvas.width = viewport.width;
            
            await page.render({ canvasContext: ctx!, viewport }).promise;
            const base64Image = canvas.toDataURL('image/jpeg', 0.8);

            updateSlideData(currentSlideIndex, { askStatus: '슬라이드 재분석 진행 중...' });

            const currentIndex = pagesText.findIndex((p: any) => p.page === currentSlideIndex);
            const prevSlide = currentIndex > 0 ? pagesText[currentIndex - 1] : null;
            const nextSlide = currentIndex < pagesText.length - 1 ? pagesText[currentIndex + 1] : null;
            const slideTranscript = currentData.transcript || '';
            const globalContext = globalMetadata.overview || '데이터 없음';
            const chapterMapStr = globalMetadata.chapterMap || '[]';

            const finalPrompt = customReanalyzePrompt.trim() !== '' ? customReanalyzePrompt : defaultReanalyzePrompt;

            const response = await fetch('/api/generate/vision', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    prompt: finalPrompt, 
                    image: base64Image,
                    customKey: useSlideStore.getState().apiKey
                })
            });

            if (!response.ok) throw new Error("분석 API 호출 실패");

            const data = await response.json();
            const rawText = data.text;
            
            let result;
            try {
                const cleaned = extractSafeJSON(rawText);
                result = JSON.parse(cleaned);
            } catch (parseErr: any) {
                console.error("JSON Parse Error Trace:", parseErr, rawText);
                addLog('error', `AI 응답 파싱 실패 (JSON 오류). 강제 복구 시도...`, { raw: rawText });
                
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
                    updateSlideData(currentSlideIndex, { 
                        summary: rawText,
                        status: 'analyzed',
                        isAnalyzingImage: false,
                        askStatus: ''
                    });
                    return;
                }
            }

            // force slide index just in case AI still hallucinates
            result.page = currentSlideIndex;

            const usage = data.usage;
            const modelType = data.modelType || 1;
            const isGpt = modelType === 1;
            const input_tokens = isGpt ? usage?.prompt_tokens : usage?.promptTokenCount;
            const output_tokens = isGpt ? usage?.completion_tokens : usage?.candidatesTokenCount;

            // [Optimization] 원문이 너무 길면 절삭하여 저장 (프롬프트 오염 방지)
            const safeSummary = (result.summary || rawText || "").length > 8000
                ? (result.summary || rawText || "").substring(0, 8000) + "\n\n...(이하 생략 - 데이터 보호를 위해 절삭됨)..."
                : (result.summary || rawText || "");

            updateSlideData(currentSlideIndex, { 
                summary: safeSummary,
                relation: result.relation || "",
                status: 'analyzed',
                isAnalyzingImage: false,
                askStatus: '',
                input_tokens: input_tokens || 0,
                output_tokens: output_tokens || 0,
                modelType: modelType,
                request: { type: 'slide_detail', prompt: finalPrompt, image: "(omitted)" },
                response: result
            });

            alert("✅ 슬라이드 재분석이 완료되었습니다.");

        } catch (error: any) {
            console.error("재분석 실패:", error);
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
            
            // 0. 대화 컨텍스트 구성 (요약본 우선 사용)
            // 요약이 있으면 요약을 보내고, 없으면 마지막 5개 대화 히스토리를 보냄
            const historyContext = currentData.conversationSummary 
                ? `[이전 대화 핵심 요약 리포트]\n${currentData.conversationSummary}`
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

            const safeSummary = (currentData.summary || "").length > 8000 
                ? (currentData.summary || "").substring(0, 8000) + "...(이하 생략)" 
                : currentData.summary;
            const safeTranscript = (currentData.transcript || "").length > 8000
                ? (currentData.transcript || "").substring(0, 8000) + "...(이하 생략)"
                : currentData.transcript;
            const contextPrompt = `당신은 전 세계 최고의 전문 지식을 갖춘 '1:1 맞춤형 학술 AI 조교'입니다.
현재 사용자(학습자)는 제공된 [강의 분석 슬라이드 자료]를 공부하다가 질문을 던졌습니다.

[학습 자료 컨텍스트 (슬라이드 ${slideIndex})]
- 텍스트 딥 요약: ${safeSummary}
${currentData.relation ? `- 슬라이드 간 관계 및 맥락: ${currentData.relation}` : ''}
${safeTranscript ? `- 🎤 교수님 강의록 (매우 중요): ${safeTranscript}` : ''}
${historyContext ? `\n[대화 진행 맥락]\n${historyContext}\n` : ''}

[사용자의 질문]
"${question}"

[답변 가이드라인]
1. 단순한 사실 나열보다는, 사용자의 질문 배경을 유추하고 **이해하기 쉬운 비유나 명확한 예시**를 적극 활용하여 설명하세요.
2. 수식이 등장하거나 설명에 수학적 표기가 효율적이라면 완벽한 **LaTeX 문법**을 사용하세요. 단, 인라인 수식은 \`$수식$\`, 블록 수식은 \`$$수식$$\` 형태로만 작성하고, 절대 \`\\(\`나 \`\\[\`를 사용하지 마십시오.
3. 교수님의 강의록에 답변의 힌트나 특별히 강조된 내용이 있다면 반드시 "교수님께서 대본에서 언급하셨듯..." 이라며 내용을 끄집어내어 연계해 주세요.
4. 어조는 항상 전문적이고 격려하는 다정한 한국어를 사용하세요.
5. **[CRITICAL]** 응답의 가장 마지막 줄에 반드시 "[SUMMARY: 현재 질문과 답변, 그리고 이전 대화 맥락을 모두 통합하여 다음번 AI가 읽고 대화의 흐름을 이해할 수 있는 1~2문장의 압축 요약본]" 이라는 태그를 생성하세요. 이 태그라인은 내부 기억 상속용으로 필수입니다.

${imageBase64 ? '* ⚠️ 이미지 데이터가 같이 첨부되었으니 질문이 시각 데이터를 다룬다면 최우선적으로 참고하십시오.' : ''}`;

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

            // QnA 로깅 전달 (ai_logs_qna 트리거)
            updateSlideData(slideIndex, {
                modelType: 1, // 1: gpt-4o-mini (현재 스트림 라우트 기본 설정됨)
                request: { type: 'qna_request', prompt: contextPrompt },
                response: accumulatedText
            });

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

                                {/* Step 2: 슬라이드 재분석 및 프롬프트 에디터 */}
                                <div className="mt-4 p-4 bg-slate-50 border border-slate-200 rounded-xl relative overflow-hidden shadow-sm">
                                    <div className="flex flex-col space-y-3">
                                        <div className="flex justify-between items-center bg-white p-2 rounded-lg border border-slate-100 shadow-sm">
                                            <h5 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center">
                                                <i className="fa-solid fa-rotate-right mr-2 text-indigo-500"></i> 슬라이드 재분석 (이미지 지능 분석)
                                            </h5>
                                            <button 
                                                onClick={handleReanalyzeSlide}
                                                disabled={currentData.isAnalyzingImage}
                                                className="text-[10px] bg-slate-900 text-white px-4 py-2 rounded-lg font-bold shadow-md hover:bg-slate-800 transition-all flex items-center disabled:opacity-50 disabled:grayscale"
                                            >
                                                {currentData.isAnalyzingImage ? (
                                                    <i className="fa-solid fa-spinner fa-spin mr-1.5"></i>
                                                ) : (
                                                    <i className="fa-solid fa-wand-magic-sparkles mr-1.5 text-blue-400"></i>
                                                )}
                                                이 슬라이드 재분석
                                            </button>
                                        </div>

                                        <details 
                                            className="group border border-slate-200 rounded-lg p-2 bg-white cursor-pointer"
                                            open={isPromptOpen}
                                            onToggle={(e) => setIsPromptOpen((e.target as HTMLDetailsElement).open)}
                                        >
                                            <summary className="text-[11px] font-bold text-slate-600 flex items-center hover:text-indigo-600 outline-none list-none select-none">
                                                <i className={`fa-solid fa-chevron-right mr-2 text-[8px] transition-transform ${isPromptOpen ? 'rotate-90' : ''}`}></i>
                                                <i className="fa-solid fa-code mr-1.5 text-slate-400"></i>
                                                전송 프롬프트 수정 (고급 설정)
                                            </summary>
                                            <div className="mt-3 pt-3 border-t border-slate-100 cursor-auto">
                                                <p className="text-[10px] text-slate-400 mb-2 leading-tight bg-slate-50 p-2 rounded border border-slate-100">
                                                    <i className="fa-solid fa-circle-info mr-1 text-blue-400"></i>
                                                    AI에게 전달되는 로우(Raw) 프롬프트입니다. 원하는 분석 명령이나 서술 형식을 직접 수정하고 <strong>[이 슬라이드 재분석]</strong> 버튼을 누르세요.
                                                </p>
                                                <textarea
                                                    value={customReanalyzePrompt || defaultReanalyzePrompt}
                                                    onChange={(e) => setCustomReanalyzePrompt(e.target.value)}
                                                    className="w-full min-h-[300px] p-3 text-[10px] sm:text-[11px] bg-slate-50 border border-slate-200 rounded-md font-mono text-slate-700 focus:outline-none focus:ring-1 focus:ring-indigo-400 focus:border-indigo-400 focus:bg-white transition-all resize-y shadow-inner leading-relaxed"
                                                    spellCheck="false"
                                                />
                                            </div>
                                        </details>
                                    </div>
                                    
                                    {currentData.isAnalyzingImage && (
                                        <div className="absolute inset-0 bg-white/90 flex flex-col items-center justify-center backdrop-blur-[2px] animate-in fade-in duration-300 z-10">
                                            <div className="flex flex-col items-center">
                                                <div className="relative mb-3">
                                                    <div className="w-10 h-10 border-2 border-indigo-100 rounded-full"></div>
                                                    <div className="absolute top-0 w-10 h-10 border-2 border-indigo-500 rounded-full border-t-transparent animate-spin"></div>
                                                </div>
                                                <p className="text-[11px] text-indigo-600 font-bold tracking-tight">{currentData.askStatus}</p>
                                                <p className="text-[9px] text-slate-400 mt-1 animate-pulse">잠시만 기다려주세요...</p>
                                            </div>
                                        </div>
                                    )}
                                </div>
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
