'use client';

import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';

interface ExportBufferProps {
    projectName: string;
    pageNum: number;
    slideImg: string | null;
    analysisText: string;
    globalOverview?: string | null;
    isPdfMode?: boolean;
}

/**
 * PDF 캡처를 위한 프리미엄 디자인 템플릿
 */
export const ExportBuffer = ({ projectName, pageNum, slideImg, analysisText, globalOverview, isPdfMode = true }: ExportBufferProps) => {
    return (
        <div 
            id="pdf-export-buffer"
            className="w-[1123px] p-10 flex flex-col min-h-[794px]" 
            style={{ 
                fontFamily: "'Inter', sans-serif",
                backgroundColor: '#f8fafc', // slate-50 hex
                color: '#1e293b' // slate-800 hex
            }}
        >
            {/* Header */}
            <div className="flex justify-between items-center mb-6 pb-4 border-b-2" style={{ borderColor: '#e2e8f0' }}>
                <div className="flex items-center">
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center mr-3 shadow-md" style={{ backgroundColor: '#4f46e5' }}>
                        <i className="fa-solid fa-graduation-cap text-white text-sm"></i>
                    </div>
                    <span className="text-xl font-extrabold tracking-tight" style={{ color: '#1e293b' }}>{projectName}</span>
                </div>
                <span className="text-xs font-bold uppercase tracking-widest" style={{ color: '#94a3b8' }}>Lecture Analysis Report</span>
            </div>

            <div className="flex flex-row gap-8 flex-1 w-full">
                {/* Left Column: Image and Global Overview */}
                <div className="w-[45%] flex flex-col gap-6">
                    {/* Slide Image Section */}
                    <div className="w-full flex flex-col items-center">
                        {slideImg ? (
                            <div className="relative p-1 bg-white rounded-2xl shadow-2xl border overflow-hidden w-full" style={{ borderColor: '#e2e8f0' }}>
                                <img src={slideImg} alt={`Slide ${pageNum}`} className="w-full rounded-xl" />
                                <div className="absolute top-4 left-4 bg-slate-900/80 text-white text-[10px] px-3 py-1 rounded-full font-bold backdrop-blur-sm self-start">
                                   SLIDE {pageNum}
                                </div>
                            </div>
                        ) : (
                            <div className="w-full h-48 rounded-2xl flex items-center justify-center italic" style={{ backgroundColor: '#e2e8f0', color: '#64748b' }}>
                                이미지를 불러오는 중...
                            </div>
                        )}
                    </div>

                    {/* Global Overview (First Page Only) */}
                    {pageNum === 1 && globalOverview && (
                        <div className="p-6 rounded-2xl shadow-sm border-l-8" style={{ backgroundColor: '#eef2ff', borderLeftColor: '#6366f1' }}>
                            <h3 className="text-lg font-bold mb-3 flex items-center" style={{ color: '#3730a3' }}>
                                <i className="fa-solid fa-star-of-life mr-2" style={{ color: '#818cf8' }}></i>
                                전체 흐름 요약
                            </h3>
                            <p className="leading-relaxed text-xs whitespace-pre-wrap font-medium" style={{ color: '#334155' }}>
                                {globalOverview}
                            </p>
                        </div>
                    )}
                </div>

                {/* Right Column: Analysis Section */}
                <div 
                    className={`w-[55%] flex bg-white p-8 rounded-2xl shadow-sm border flex-col ${isPdfMode ? '' : 'overflow-hidden flex-1'}`} 
                    style={{ borderColor: '#f1f5f9', height: isPdfMode ? 'auto' : '100%' }}
                >
                    <h3 className="font-black text-xs uppercase tracking-widest mb-4 flex items-center shrink-0" style={{ color: '#4f46e5', letterSpacing: '0.1em' }}>
                        <span className="w-2.5 h-2.5 rounded-full mr-3" style={{ backgroundColor: '#4f46e5' }}></span>
                        Slide Analysis & Key Points
                    </h3>
                    
                    <div 
                        className={`prose prose-slate prose-sm max-w-none pr-2 ${isPdfMode ? '' : 'overflow-y-auto'}`} 
                        style={{ maxHeight: isPdfMode ? 'none' : '600px' }}
                    >
                        <ReactMarkdown 
                            remarkPlugins={[remarkMath]} 
                            rehypePlugins={[rehypeKatex]}
                            components={{
                               h1: ({node, ...props}) => <h2 className="text-xl font-extrabold mt-4 mb-3 border-b pb-2" style={{ color: '#1e293b', borderColor: '#f1f5f9' }} {...props} />,
                               h2: ({node, ...props}) => <h3 className="text-lg font-bold mt-4 mb-2" style={{ color: '#334155' }} {...props} />,
                               p: ({node, ...props}) => <p className="mb-4 text-[14px] leading-[1.7]" style={{ color: '#334155' }} {...props} />,
                               li: ({node, ...props}) => <li className="mb-2 text-[13px] leading-[1.6]" style={{ color: '#475569' }} {...props} />,
                               strong: ({node, ...props}) => <strong className="font-bold px-1 rounded" style={{ color: '#4338ca', backgroundColor: '#eef2ff' }} {...props} />
                            }}
                        >
                            {analysisText}
                        </ReactMarkdown>
                    </div>
                </div>
            </div>

            {/* Footer */}
            <div className="mt-8 pt-4 border-t flex justify-between items-center text-[10px] font-bold uppercase tracking-tighter" style={{ borderColor: '#f1f5f9', color: '#94a3b8' }}>
                <span>Created by AntiGravity AI</span>
                <span>Page {pageNum}</span>
            </div>
        </div>
    );
};
