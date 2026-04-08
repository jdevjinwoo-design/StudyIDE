'use client';
import { useState } from 'react';
import { useSlideStore } from '@/store/useSlideStore';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

export default function AnalysisPanel() {
    const { currentSlideIndex, globalMetadata, slidesData } = useSlideStore();
    const [activeTab, setActiveTab] = useState<'summary'|'transcript'|'ai'|'quiz'>('summary');
    const [overviewExpanded, setOverviewExpanded] = useState(false);
    
    const currentData = slidesData[currentSlideIndex] || {
        status: 'pending',
        summary: "좌측에서 PDF를 로드한 뒤 하단의 **순차적 상세 분석**을 실행하세요.",
        relation: "",
        transcript: "",
        aiThreads: [],
        quiz: { questions: [], incorrect: [], report: "" }
    };

    const isAnalyzed = currentData.status === 'analyzed';
    const relationBlock = currentData.relation ? `> **맥락 및 관계:** ${currentData.relation}\n\n` : '';
    const cleanedSummary = currentData.summary?.replace(/\\n/g, '\n') || '';
    const finalMarkdown = relationBlock + cleanedSummary;

    // 접힌 상태에서 보여줄 프리뷰: 첫 2문장
    const overviewText = globalMetadata.overview || '';
    const overviewPreview = overviewText.split(/(?<=[.!?다])\s/).slice(0, 2).join(' ');
    const needsCollapse = overviewText.length > overviewPreview.length + 20;

    return (
        <div className="w-1/2 flex flex-col h-full relative bg-white shadow-[-4px_0_15px_rgba(0,0,0,0.03)] z-20">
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
            </div>

            <div className="flex-1 overflow-y-auto p-5" id="content-area">
                {activeTab === 'summary' && (
                    <div className="h-full flex flex-col">
                        {globalMetadata.overview !== "데이터 없음" && (
                            <div className="mb-5 p-4 bg-indigo-50 border border-indigo-100 rounded-xl shrink-0 shadow-sm">
                                <h4 
                                    className="text-xs font-bold text-indigo-800 mb-2 flex items-center cursor-pointer select-none"
                                    onClick={() => setOverviewExpanded(!overviewExpanded)}
                                >
                                    <i className={`fa-solid fa-chevron-${overviewExpanded ? 'down' : 'right'} mr-2 text-[10px] transition-transform`}></i>
                                    전체 프레젠테이션 흐름 분석
                                </h4>
                                <p className="text-[15px] text-indigo-900 leading-relaxed font-medium whitespace-pre-wrap">
                                    {overviewExpanded || !needsCollapse ? overviewText : overviewPreview + '...'}
                                </p>
                                {needsCollapse && (
                                    <button 
                                        onClick={() => setOverviewExpanded(!overviewExpanded)}
                                        className="text-xs text-indigo-600 font-bold mt-2 hover:text-indigo-800 transition-colors"
                                    >
                                        {overviewExpanded ? '접기 ▲' : '더보기 ▼'}
                                    </button>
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

                        <div className="markdown-body text-base leading-loose bg-slate-50/50 rounded-lg p-5 flex-1 overflow-y-auto border border-slate-100">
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
                        
                        <div className="text-base leading-loose bg-slate-50/50 rounded-lg p-5 flex-1 overflow-y-auto border border-slate-100">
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
                    <div className="h-full flex flex-col relative justify-center items-center">
                        <div id="ai-thread-list-view" className="h-full flex flex-col w-full">
                            <h3 className="font-bold text-slate-800 text-lg mb-4 shrink-0 border-b border-slate-100 pb-2">슬라이드 맞춤 질의응답</h3>
                            <div id="thread-list" className="flex-1 overflow-y-auto space-y-3 mb-4"></div>
                            <button className="w-full shrink-0 bg-slate-800 text-white font-medium py-3.5 rounded-xl hover:bg-slate-700 shadow-sm disabled:opacity-50 transition-all flex items-center justify-center" disabled={!isAnalyzed}>
                                <i className="fa-solid fa-plus mr-2"></i> 현재 슬라이드 내용 질문하기
                            </button>
                        </div>
                    </div>
                )}

                {activeTab === 'quiz' && (
                    <div className="h-full flex flex-col justify-center items-center">
                        <div className="flex bg-slate-100 p-1 rounded-lg mb-5 shrink-0 w-full">
                            <button className="flex-1 py-1.5 text-sm font-bold bg-white text-blue-600 rounded shadow-sm">문제풀이</button>
                            <button className="flex-1 py-1.5 text-sm font-medium text-slate-500 hover:text-slate-700 rounded transition-colors">오답 리포트</button>
                        </div>
                        <div className="flex-1 flex flex-col h-full overflow-hidden w-full">
                            <div className="flex gap-2 mb-4 shrink-0">
                                <input type="text" placeholder="요구사항 (예: 난이도 중, 응용 문제)" className="flex-1 border border-slate-300 rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:border-blue-500 shadow-sm"/>
                                <button className="bg-indigo-600 text-white px-5 py-2.5 rounded-lg text-sm hover:bg-indigo-700 font-bold shadow-sm min-w-[80px] disabled:opacity-50 transition-colors" disabled={!isAnalyzed}>생성</button>
                            </div>
                            <div id="quiz-container" className="flex-1 overflow-y-auto px-1 flex flex-col items-center text-center text-slate-400 mt-16">
                                <i className="fa-solid fa-clipboard-question text-3xl mb-3 text-slate-300"></i>
                                <p>생성된 퀴즈가 없습니다.</p>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
