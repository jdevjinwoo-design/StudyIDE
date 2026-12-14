'use client';
import { useState, useEffect, useRef } from 'react';
import { useSlideStore } from '@/store/useSlideStore';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { apiManager } from '@/services/apiQueue';
import { analyzeSlide } from '@/services/slideAnalyzer';
import { getSlideImageBase64 } from '@/utils/slideImage';
import { extractSafeJSON } from '@/utils/jsonExtractor';
import { deductTokensAction, refundTokensAction } from '@/actions/projectActions';
import { ANALYSIS_METHOD_COSTS } from '@/constants/aiModels';
import { getEffectiveMode } from '@/constants/arbitrarySettings';

type QuizScope = 'slide' | 'near' | 'all';
type QuizLevel = '쉬움' | '보통' | '어려움';
type QuizStyle = '개념' | '응용' | '혼합';

const QUIZ_SCOPES: { value: QuizScope; label: string }[] = [
    { value: 'slide', label: '이 슬라이드' },
    { value: 'near', label: '앞뒤 2장' },
    { value: 'all', label: '분석된 전체' },
];
const QUIZ_LEVELS: QuizLevel[] = ['쉬움', '보통', '어려움'];
const QUIZ_COUNTS = [3, 5, 10];
const QUIZ_STYLES: { value: QuizStyle; label: string; desc: string }[] = [
    { value: '개념', label: '개념 이해', desc: '정의·원리·개념 간 차이를 정확히 이해했는지 묻는 문제 위주' },
    { value: '응용', label: '응용·계산', desc: '공식 적용, 계산, 새로운 상황에 개념을 적용하는 문제 위주 (계산 문제는 선택지에 수치 제시)' },
    { value: '혼합', label: '혼합', desc: '개념 문제와 응용·계산 문제를 고르게 섞어서' },
];
const QUIZ_LEVEL_DESC: Record<QuizLevel, string> = {
    '쉬움': '핵심 용어와 정의를 확인하는 기초 수준',
    '보통': '개념을 이해해야 풀 수 있는 중간 수준, 그럴듯한 오답 선택지 포함',
    '어려움': '여러 개념을 연결하거나 자주 하는 실수를 노리는 시험 고난도 수준',
};
// 범위 퀴즈에 넣을 분석 요약 총량 상한 (토큰 비용 제한)
const QUIZ_SCOPE_CHAR_LIMIT = 14000;

export default function AnalysisPanel() {
    const { 
        currentSlideIndex, globalMetadata, slidesData, addLog, updateSlideData,
        pagesText, analysisMode, targetLanguage
    } = useSlideStore();
    const [activeTab, setActiveTab] = useState<'summary'|'transcript'|'ai'|'quiz'>('summary');
    // AI Thread & UI States
    const [overviewExpanded, setOverviewExpanded] = useState(false);
    const [newQuestion, setNewQuestion] = useState('');
    // 질문에 슬라이드 이미지를 함께 보낼지 여부 (그림·수식의 세부를 물을 때만 켜면 비용 절약)
    const [attachImage, setAttachImage] = useState(false);
    const [fontSize, setFontSize] = useState(16);
    const [reanalyzingPage, setReanalyzingPage] = useState<number | null>(null);
    
    // Auto-scroll ref
    const threadListRef = useRef<HTMLDivElement>(null);

    // Quiz States
    const [quizPromptInput, setQuizPromptInput] = useState('');
    const [quizScope, setQuizScope] = useState<QuizScope>('slide');
    const [quizLevel, setQuizLevel] = useState<QuizLevel>('보통');
    const [quizCount, setQuizCount] = useState<number>(5);
    const [quizStyle, setQuizStyle] = useState<QuizStyle>('혼합');
    const [isGeneratingQuiz, setIsGeneratingQuiz] = useState(false);
    const [quizGenStatus, setQuizGenStatus] = useState('');
    const [generatedQuiz, setGeneratedQuiz] = useState('');
    const [quizQuestions, setQuizQuestions] = useState<any[]>([]);
    const [userAnswers, setUserAnswers] = useState<Record<number, string | number>>({});
    const [quizSubmitted, setQuizSubmitted] = useState(false);
    const [quizMode, setQuizMode] = useState<'solve'|'report'>('solve');
    const [weaknessReport, setWeaknessReport] = useState('');
    const [isAnalyzingWeakness, setIsAnalyzingWeakness] = useState(false);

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

    // 슬라이드를 옮기면 해당 슬라이드에 저장된 퀴즈·오답 리포트를 복원 (없으면 초기화)
    useEffect(() => {
        const saved = useSlideStore.getState().slidesData[currentSlideIndex]?.quiz;
        const savedQuestions: any[] = Array.isArray(saved?.questions) ? saved!.questions : [];
        setQuizQuestions(savedQuestions);
        const restoredAnswers: Record<number, string | number> = {};
        savedQuestions.forEach((q, idx) => {
            if (q.userAnswer !== undefined && q.userAnswer !== -1 && q.userAnswer !== '') restoredAnswers[idx] = q.userAnswer;
        });
        setUserAnswers(restoredAnswers);
        setQuizSubmitted(savedQuestions.length > 0 && Object.keys(restoredAnswers).length > 0);
        setWeaknessReport(saved?.report || '');
        setQuizMode('solve');
        setGeneratedQuiz('');
        setIsGeneratingQuiz(false);
    }, [currentSlideIndex]);

    // 선택한 범위에 포함되는 '분석 완료' 슬라이드 번호
    const quizScopePages = (): number[] => {
        const pages = Object.keys(slidesData).map(Number).filter(n => slidesData[n]?.status === 'analyzed').sort((a, b) => a - b);
        if (quizScope === 'slide') return pages.filter(n => n === currentSlideIndex);
        if (quizScope === 'near') return pages.filter(n => Math.abs(n - currentSlideIndex) <= 2);
        return pages;
    };
    const scopePageCount = quizScopePages().length;

    const handleGenerateQuiz = async () => {
        const pages = quizScopePages();
        if (pages.length === 0 || isGeneratingQuiz) return;

        setIsGeneratingQuiz(true);
        setQuizGenStatus(pages.length > 1 ? `슬라이드 ${pages.length}장의 분석 내용으로 문제 설계 중...` : '슬라이드 분석 내용 기반으로 문제 설계 중...');
        setQuizSubmitted(false);
        setUserAnswers({});
        setWeaknessReport('');

        const slideIndex = currentSlideIndex;
        try {
            // 범위 내 슬라이드 요약(+강의록)을 상한 안에서 균등하게 잘라 담음
            const perSlide = Math.max(600, Math.floor(QUIZ_SCOPE_CHAR_LIMIT / pages.length));
            const material = pages.map(n => {
                const d = slidesData[n];
                const body = `${d.summary || ''}${d.transcript ? `\n(강의록) ${d.transcript}` : ''}`;
                return `[슬라이드 ${n}]\n${body.length > perSlide ? body.slice(0, perSlide) + '…' : body}`;
            }).join('\n\n').slice(0, QUIZ_SCOPE_CHAR_LIMIT + 2000);

            const styleDesc = QUIZ_STYLES.find(st => st.value === quizStyle)?.desc || '';
            const extra = quizPromptInput.trim();

            const quizPrompt = `당신은 대학 강의 퀴즈 출제 전문가입니다.
아래 강의 자료(슬라이드 분석 요약과 교수 강의록)를 바탕으로, 학생이 핵심 개념을 잘 이해했는지 평가할 수 있는 **객관식 퀴즈**를 출제하십시오.

[출제 조건]
- 문항 수: 정확히 ${quizCount}문제
- 난이도: ${quizLevel} (${QUIZ_LEVEL_DESC[quizLevel]})
- 유형: ${styleDesc}
${pages.length > 1 ? `- 범위: 슬라이드 ${pages[0]}~${pages[pages.length - 1]} (${pages.length}장). 특정 슬라이드에 몰리지 않게 범위 전체에서 고르게 출제하고, 가능하면 여러 슬라이드 개념을 연결하는 문제도 포함하십시오.\n` : ''}- 자료에 근거한 내용만 출제하고, 자료에 없는 사실을 정답으로 삼지 마십시오.
- 오답 선택지는 학생이 실제로 헷갈릴 만한 그럴듯한 내용으로 만드십시오.
- 해설에는 왜 정답인지와 대표 오답이 왜 틀렸는지를 함께 쓰고, 근거 슬라이드 번호를 적으십시오.
${extra ? `- 학생 추가 요청 (위 조건보다 우선): ${extra}\n` : ''}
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

answer 필드는 정답 선택지의 0-based 인덱스입니다.
문제, 선택지, 해설은 모두 **${targetLanguage || '한국어'}**로 작성하십시오.

[강의 자료]
${material}`;

            setQuizGenStatus('AI가 문제를 생성하고 있습니다...');
            addLog('info', `슬라이드 ${currentSlideIndex} 기준 퀴즈 생성 시작`, { scope: quizScope, pages: pages.length, level: quizLevel, count: quizCount, style: quizStyle, extra });

            const quizResult = await apiManager.enqueue(quizPrompt, { json: true });
            // 생성 중 다른 슬라이드로 이동했다면 결과를 현재 화면에 덮어쓰지 않음
            if (useSlideStore.getState().currentSlideIndex !== slideIndex) return;

            const parsed = JSON.parse(extractSafeJSON(quizResult.text));
            const questions = (parsed.questions || [])
                .filter((q: any) => Array.isArray(q.options) && q.options.length > 1 && Number.isInteger(q.answer))
                .map((q: any) => ({ ...q, type: 'multiple' }));

            if (questions.length === 0) throw new Error("문제가 생성되지 않았습니다.");

            setQuizQuestions(questions);
            updateSlideData(slideIndex, { quiz: { questions, incorrect: [], report: '' } });
            addLog('success', `${questions.length}개의 퀴즈 생성 완료`);
            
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
                questions: quizQuestions.map((q, idx) => ({ ...q, userAnswer: userAnswers[idx] })),
                incorrect: incorrect.map(q => q.id),
                report: ''
            }
        });
    };

    const handleAnalyzeWeakness = async () => {
        if (isAnalyzingWeakness) return;
        setIsAnalyzingWeakness(true);
        setQuizMode('report');
        const slideIndex = currentSlideIndex;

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
3. 친절한 어조의 **${targetLanguage || '한국어'}**로 작성하십시오.`;

            const analysisResult = await apiManager.enqueue(analysisPrompt);
            const report = analysisResult.text;
            if (useSlideStore.getState().currentSlideIndex === slideIndex) setWeaknessReport(report);

            // 결과 저장
            updateSlideData(slideIndex, {
                quiz: {
                    questions: quizQuestions.map((q, idx) => ({ ...q, userAnswer: userAnswers[idx] })),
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
        setQuizMode('solve');
        updateSlideData(currentSlideIndex, { quiz: { questions: [], incorrect: [], report: '' } });
    };



    const handleSendQuestion = async () => {
        if (!newQuestion.trim() || currentData.isAsking) return;

        const question = newQuestion.trim();
        const slideIndex = currentSlideIndex; // 현재 인덱스 캡처
        setNewQuestion('');

        // 로딩 표시·스트리밍 중간 상태는 화면에만 반영하고, DB 저장은 답변이 끝난 뒤 1회만 수행합니다.
        const local = { persist: false } as const;
        const previousThreads = (currentData.aiThreads || []).filter((t: any) => !t.isPending);
        const tempId = Date.now().toString();

        updateSlideData(slideIndex, {
            isAsking: true,
            askStatus: '답변 준비 중...',
            aiThreads: [...previousThreads, {
                id: tempId,
                question,
                answer: 'AI가 답변을 준비하고 있습니다...',
                timestamp: new Date().toISOString(),
                isPending: true
            }]
        }, local);

        const setAnswer = (answer: string, persist: boolean) => {
            const threads = (useSlideStore.getState().slidesData[slideIndex]?.aiThreads || []).map((t: any) =>
                t.id === tempId ? { ...t, answer, isPending: false } : t
            );
            updateSlideData(slideIndex, { aiThreads: threads, ...(persist ? { isAsking: false, askStatus: '' } : {}) }, { persist });
        };

        try {
            // 직전 대화 3턴을 원문으로 전달 (긴 답변은 잘라서 토큰 절약)
            const historyContext = previousThreads
                .slice(-3)
                .map((t: any) => `학생: ${t.question}\nAI: ${String(t.answer || '').slice(0, 1200)}`)
                .join('\n\n');

            // 분석된 슬라이드는 요약·텍스트만으로 충분한 경우가 많으므로 이미지는 기본적으로 생략.
            // 아직 분석 전이거나 사용자가 '이미지 포함'을 켠 경우에만 첨부합니다.
            const hasSummary = currentData.status === 'analyzed';
            const imageBase64 = (!hasSummary || attachImage) ? await getSlideImageBase64(slideIndex) : undefined;
            const slideText = (pagesText.find(p => p.page === slideIndex)?.text || '').slice(0, 3000);

            const contextPrompt = `당신은 강의 자료와 교수님의 강의록을 숙지한 대학 강의 학습 조교입니다.
아래 슬라이드 자료와 강의록 맥락에 근거하여 학생의 질문에 답하십시오.

[지침]
1. 강의록에 교수님이 강조한 내용이 있다면 이를 우선적으로 반영하십시오.
2. 자료에 근거가 없는 내용은 일반 지식임을 밝히고 구분해서 설명하십시오.
3. 수식이 필요한 경우 LaTeX 형식($...$)을 사용하십시오.
4. 친절하고 전문적인 **${targetLanguage || '한국어'}**로 답변하십시오.
${imageBase64 ? '5. 첨부된 슬라이드 이미지를 최우선으로 참고하십시오.\n' : ''}
[슬라이드 ${slideIndex} 자료]
${hasSummary ? `- 분석 요약:\n${currentData.summary}\n` : ''}${slideText ? `- 슬라이드 원문 텍스트:\n${slideText}\n` : ''}${currentData.relation ? `- 강의 흐름 속 위치: ${currentData.relation}\n` : ''}
${currentData.transcript ? `[교수 강의록 (이 슬라이드 구간)]\n${currentData.transcript.slice(0, 8000)}\n` : ''}${historyContext ? `\n[이전 대화]\n${historyContext}\n` : ''}
[학생 질문]
${question}`;

            let lastPaint = 0;
            const fullAnswer = await apiManager.stream(contextPrompt, (fullText) => {
                // 화면 갱신은 80ms 간격으로 제한 (청크마다 전체 마크다운을 다시 그리지 않도록)
                const now = Date.now();
                if (now - lastPaint < 80) return;
                lastPaint = now;
                setAnswer(fullText, false);
            }, { imageBase64 });

            if (!fullAnswer.trim()) throw new Error("빈 응답");
            setAnswer(fullAnswer.trim(), true);
        } catch (error: any) {
            console.error("AI 질문 실패:", error);
            const isTimeout = error?.name === 'AbortError';
            setAnswer(isTimeout
                ? '⚠️ AI 응답이 지연되고 있습니다. 잠시 후 재시도 해주세요.'
                : `⚠️ 답변을 가져오지 못했습니다. (${error?.message || '네트워크 오류'})`, true);
        }
    };

    const handleReanalyzeSlide = async () => {
        const slideIndex = currentSlideIndex;
        if (!pagesText.some(p => p.page === slideIndex)) return;

        const currentMode = getEffectiveMode(analysisMode);
        const perSlideCost = ANALYSIS_METHOD_COSTS[currentMode] || 10;
        const tokens = useSlideStore.getState().tokens;

        const confirmMsg = `${slideIndex}번 슬라이드를 분석하시겠습니까?\n[${currentMode === 'lite' ? '경제형 (핵심 요약)' : '프리미엄 (심층 분석)'}]\n\n필요 토큰: ${perSlideCost}개 (잔여: ${tokens.remaining}개)`;
        if (!confirm(confirmMsg)) return;

        if (tokens.remaining < perSlideCost) {
            alert(`잔여 토큰이 부족합니다.\n분석 필요 토큰: ${perSlideCost}개\n현재 잔여 토큰: ${tokens.remaining}개\n\n충전 버튼을 통해 무료 토큰을 충전할 수 있습니다.`);
            return;
        }

        setReanalyzingPage(slideIndex);
        try {
            try {
                const deductResult = await deductTokensAction(currentMode, 1);
                useSlideStore.getState().setTokens({ purchased: tokens.purchased, remaining: deductResult.remaining });
            } catch (deductErr: any) {
                alert(`토큰 차감 오류: ${deductErr.message}`);
                return;
            }

            const result = await analyzeSlide(slideIndex, currentMode);
            if (!result.ok) {
                try {
                    const refundResult = await refundTokensAction(currentMode, 1);
                    useSlideStore.getState().setTokens({
                        purchased: useSlideStore.getState().tokens.purchased,
                        remaining: refundResult.remaining
                    });
                    addLog('success', `분석 실패로 토큰 환불 완료: +${refundResult.refunded} 토큰 (잔액: ${refundResult.remaining}개)`);
                } catch (refundErr: any) {
                    addLog('error', `토큰 환불 실패: ${refundErr.message}`);
                }
            }
        } finally {
            setReanalyzingPage(null);
        }
    };

    const isBusy = reanalyzingPage === currentSlideIndex || currentData.summary === '분석 중...';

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
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={handleReanalyzeSlide}
                                    disabled={isBusy}
                                    className="text-xs bg-blue-50 text-blue-600 border border-blue-200 hover:bg-blue-100 hover:text-blue-700 disabled:opacity-50 font-bold px-3 py-1.5 rounded-lg shadow-sm transition-colors flex items-center shrink-0"
                                >
                                    {isBusy ? (
                                        <div className="mr-1.5" style={{ border: '1.5px solid #ccc', borderTop: '1.5px solid #3b82f6', borderRadius: '50%', width: '10px', height: '10px', animation: 'spin 1s linear infinite', display: 'inline-block' }}></div>
                                    ) : (
                                        <i className="fa-solid fa-rotate-right mr-1.5"></i>
                                    )}
                                    {isBusy ? "분석 중..." : isAnalyzed ? "재분석" : "분석 시작"}
                                </button>
                                <span className={`text-[10px] px-2.5 py-1.5 rounded-lg font-bold ${isAnalyzed ? 'bg-blue-100 text-blue-700 border border-blue-200' : 'bg-slate-100 text-slate-600'}`}>
                                    {isAnalyzed ? '분석 완료' : '대기 중'}
                                </span>
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto pr-2 pb-2 scroll-smooth">
                            <div 
                                className="markdown-body leading-loose bg-slate-50/50 rounded-lg px-5 py-5 border border-slate-100 mb-8 shadow-inner"
                                style={{ 
                                    fontSize: `${fontSize}px`,
                                }}
                            >
                                <style>{`
                                    .markdown-body > *:first-child { margin-top: 0 !important; }
                                `}</style>
                                {!isAnalyzed ? (
                                    <div className="text-center text-slate-400 mt-10 flex flex-col items-center">
                                        <i className="fa-regular fa-folder-open text-3xl mb-3 text-slate-300"></i>
                                        <div className="text-sm mt-2 mb-6">
                                            <ReactMarkdown remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkMath]} rehypePlugins={[rehypeKatex]}>
                                                {currentData.summary}
                                            </ReactMarkdown>
                                        </div>
                                        {!isBusy && (
                                            <button
                                                onClick={handleReanalyzeSlide}
                                                className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-6 py-2.5 rounded-xl shadow-md transition-all text-xs flex items-center"
                                            >
                                                <i className="fa-solid fa-play mr-2"></i>
                                                이 슬라이드 즉시 분석하기
                                            </button>
                                        )}
                                    </div>
                                ) : (
                                    <ReactMarkdown remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkMath]} rehypePlugins={[rehypeKatex]}>
                                    {finalMarkdown}
                                    </ReactMarkdown>
                                )}
                            </div>

                            {/* 내 메모 영역 */}
                            <div className="flex flex-col mb-4 px-1 pb-4">
                                <h4 className="text-sm font-bold text-slate-700 mb-3 flex items-center">
                                    <i className="fa-solid fa-pen-to-square mr-2 text-blue-500"></i>
                                    내 메모
                                </h4>
                                <textarea
                                    value={currentData.memo || ''}
                                    onChange={(e) => updateSlideData(currentSlideIndex, { memo: e.target.value }, { persist: 'debounced' })}
                                    placeholder="이 슬라이드에 대한 개인적인 학습 메모를 작성하세요... (자동 저장됩니다)"
                                    className="w-full min-h-[150px] p-4 rounded-xl border border-slate-200 bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all resize-y text-sm text-slate-700 shadow-sm leading-relaxed"
                                />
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
                                                <ReactMarkdown remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkMath]} rehypePlugins={[rehypeKatex]}>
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
                            <label className="flex items-center gap-2 text-[11px] text-slate-500 select-none cursor-pointer px-1" title="그림·도표·수식의 세부를 물을 때 켜세요. 꺼 두면 분석 요약과 텍스트만으로 답해 더 빠르고 저렴합니다.">
                                <input
                                    type="checkbox"
                                    checked={attachImage || !isAnalyzed}
                                    disabled={!isAnalyzed}
                                    onChange={(e) => setAttachImage(e.target.checked)}
                                    className="accent-blue-600"
                                />
                                슬라이드 이미지도 함께 보내기 {!isAnalyzed && <span className="text-slate-400">(미분석 슬라이드는 항상 포함)</span>}
                            </label>
                            <button 
                                onClick={handleSendQuestion}
                                disabled={!newQuestion.trim() || currentData.isAsking}
                                className="w-full bg-slate-900 text-white font-bold py-3.5 rounded-xl hover:bg-slate-800 shadow-md transition-all flex items-center justify-center disabled:opacity-50 disabled:grayscale"
                            >
                                {currentData.isAsking ? (
                                    <div className="loader mr-2 !border-white !border-t-transparent" style={{ border: '2px solid #f3f3f3', borderTop: '2px solid #3b82f6', borderRadius: '50%', width: '14px', height: '14px', animation: 'spin 1s linear infinite', borderTopColor: 'white' }}></div>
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
                            <button
                                onClick={() => setQuizMode('solve')}
                                className={`flex-1 py-1.5 text-sm rounded transition-colors ${quizMode === 'solve' ? 'font-bold bg-white text-blue-600 shadow-sm' : 'font-medium text-slate-500 hover:text-slate-700'}`}
                            >문제풀이</button>
                            <button
                                onClick={() => setQuizMode('report')}
                                disabled={!quizSubmitted}
                                title={quizSubmitted ? undefined : '채점 후에 볼 수 있습니다'}
                                className={`flex-1 py-1.5 text-sm rounded transition-colors disabled:opacity-40 ${quizMode === 'report' ? 'font-bold bg-white text-blue-600 shadow-sm' : 'font-medium text-slate-500 hover:text-slate-700'}`}
                            >오답 리포트</button>
                        </div>
                        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain w-full pr-1">
                            <div className="mb-4 space-y-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
                                {([
                                    ['범위', QUIZ_SCOPES.map(o => ({ key: o.value, label: o.label, on: quizScope === o.value, set: () => setQuizScope(o.value) }))],
                                    ['난이도', QUIZ_LEVELS.map(l => ({ key: l, label: l, on: quizLevel === l, set: () => setQuizLevel(l) }))],
                                    ['문항 수', QUIZ_COUNTS.map(c => ({ key: String(c), label: `${c}문제`, on: quizCount === c, set: () => setQuizCount(c) }))],
                                    ['유형', QUIZ_STYLES.map(o => ({ key: o.value, label: o.label, on: quizStyle === o.value, set: () => setQuizStyle(o.value) }))],
                                ] as [string, { key: string; label: string; on: boolean; set: () => void }[]][]).map(([title, opts]) => (
                                    <div key={title} className="flex items-center gap-2 flex-wrap">
                                        <span className="text-[11px] font-bold text-slate-500 w-12 shrink-0">{title}</span>
                                        {opts.map(({ key, label, on, set }) => (
                                            <button key={key} type="button" onClick={set} disabled={isGeneratingQuiz} className={`px-2.5 py-1 rounded-md text-xs font-bold border transition-colors disabled:opacity-40 ${on ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'}`}>
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                ))}
                                <div className="flex gap-2 pt-1">
                                    <input
                                        type="text"
                                        value={quizPromptInput}
                                        onChange={(e) => setQuizPromptInput(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                                e.preventDefault();
                                                handleGenerateQuiz();
                                            }
                                        }}
                                        placeholder="추가 요청 (선택) 예: 증명 위주, 그래프 해석"
                                        className="flex-1 min-w-0 border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500 bg-white"
                                        disabled={isGeneratingQuiz}
                                    />
                                    <button
                                        onClick={handleGenerateQuiz}
                                        className="bg-indigo-600 text-white px-5 py-2 rounded-lg text-sm hover:bg-indigo-700 font-bold shadow-sm min-w-[80px] disabled:opacity-50 transition-colors"
                                        disabled={scopePageCount === 0 || isGeneratingQuiz}
                                        title={scopePageCount === 0 ? '범위 안에 분석된 슬라이드가 없습니다' : undefined}
                                    >
                                        {isGeneratingQuiz ? '생성중...' : '문제 만들기'}
                                    </button>
                                </div>
                                <p className="text-[11px] text-slate-400">
                                    {scopePageCount === 0
                                        ? (quizScope === 'slide' ? '이 슬라이드를 먼저 분석해야 문제를 만들 수 있습니다.' : '범위 안에 분석된 슬라이드가 없습니다.')
                                        : `분석된 슬라이드 ${scopePageCount}장 기준으로 출제합니다.`}
                                </p>
                            </div>
                            <div id="quiz-container" className="px-1" style={{ fontSize: `${fontSize}px` }}>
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
                                                            <ReactMarkdown remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkMath]} rehypePlugins={[rehypeKatex]}>{q.question}</ReactMarkdown>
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
                                                                    <span className="flex-1">{opt.replace(/^\s*(?:[①-⑩]\s*|\(?\d{1,2}[.)]\s+)/, '')}</span>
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
                                                            <div className="loader mr-2 !border-white !border-t-transparent" style={{ border: '2px solid #f3f3f3', borderTop: '2px solid #3b82f6', borderRadius: '50%', width: '14px', height: '14px', animation: 'spin 1s linear infinite', borderTopColor: 'white' }}></div>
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

                                        {quizMode === 'report' && !weaknessReport && !isAnalyzingWeakness && quizSubmitted && (
                                            <p className="mt-6 text-center text-xs text-slate-400">아래 &lsquo;맞춤형 취약점 분석 리포트 보기&rsquo;를 누르면 오답을 바탕으로 리포트를 만듭니다.</p>
                                        )}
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
                                                    <ReactMarkdown remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkMath]} rehypePlugins={[rehypeKatex]}>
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
                                        {generatedQuiz && <p className="text-xs text-red-500 font-bold mb-3">{generatedQuiz}</p>}
                                        <p className="font-bold text-slate-600 mb-2">지능형 퀴즈 엔진이 대기 중입니다</p>
                                        <p className="text-xs leading-relaxed">{scopePageCount > 0 ? '위에서 범위·난이도·문항 수·유형을 고르고 [문제 만들기]를 눌러보세요.' : '먼저 슬라이드를 분석해야 퀴즈를 만들 수 있습니다.'}<br/>더 구체적으로 원하면 추가 요청 칸에 입력하세요. 슬라이드 분석과 강의록을 바탕으로 객관식 문제가 출제됩니다.</p>
                                        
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
