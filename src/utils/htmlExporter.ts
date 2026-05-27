export interface ExportSlideData {
    pageNum: number;
    slideImg: string | null;
    analysisText: string;
}

export const generateHTMLExportString = (
    projectName: string,
    slides: ExportSlideData[],
    globalOverview: string | null
): string => {
    // Generate the slides HTML
    const slidesHtml = slides.map(slide => `
        <div class="slide-card bg-slate-900/40 backdrop-blur-md border border-slate-800/80 rounded-3xl p-6 md:p-8 flex flex-col lg:flex-row gap-8 shadow-xl hover:shadow-indigo-500/5 hover:border-slate-700/80 transition-all duration-300">
            <!-- Left Column: Image -->
            <div class="w-full lg:w-[48%] flex flex-col justify-start">
                <div class="relative rounded-2xl overflow-hidden border border-slate-800 bg-slate-950 shadow-inner group">
                    ${slide.slideImg ? `
                        <img src="${slide.slideImg}" class="w-full h-auto object-contain rounded-2xl transition-transform duration-500 group-hover:scale-[1.02]" alt="Slide ${slide.pageNum}">
                    ` : `
                        <div class="w-full aspect-[16/9] flex items-center justify-center bg-slate-900 text-slate-500 italic rounded-2xl">
                            이미지를 불러올 수 없습니다.
                        </div>
                    `}
                    <div class="absolute top-4 left-4 bg-indigo-600/90 backdrop-blur-md text-white text-xs font-black px-4 py-1.5 rounded-full shadow-lg border border-indigo-500/30 tracking-wider">
                        SLIDE ${slide.pageNum}
                    </div>
                </div>
            </div>
            
            <!-- Right Column: Explanation -->
            <div class="w-full lg:w-[52%] flex flex-col bg-slate-950/60 border border-slate-800/60 rounded-2xl p-6 md:p-8">
                <div class="flex items-center gap-3 mb-4 pb-3 border-b border-slate-800/50">
                    <span class="w-2.5 h-2.5 rounded-full bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.8)]"></span>
                    <h3 class="text-xs font-black uppercase tracking-widest text-indigo-400 font-outfit">Slide Analysis & Key Points</h3>
                </div>
                
                <!-- Custom Scrollbar Container for Explanation -->
                <div class="prose prose-invert prose-sm max-w-none overflow-y-auto pr-3 custom-scrollbar flex-1" style="max-height: 400px;">
                    <div class="markdown-content text-slate-300 leading-relaxed text-sm whitespace-pre-wrap">${escapeHtml(slide.analysisText)}</div>
                </div>
            </div>
        </div>
    `).join('\n');

    const globalOverviewHtml = globalOverview ? `
        <!-- Global Overview Section -->
        <div class="mb-16 bg-gradient-to-r from-indigo-950/40 via-purple-950/30 to-indigo-950/40 backdrop-blur-lg border border-indigo-500/20 rounded-3xl p-8 shadow-2xl relative overflow-hidden">
            <div class="absolute top-0 right-0 w-96 h-96 bg-indigo-500/5 rounded-full blur-3xl pointer-events-none"></div>
            <div class="relative flex flex-col md:flex-row gap-6 items-start">
                <div class="bg-indigo-500/10 border border-indigo-500/30 p-4 rounded-2xl flex items-center justify-center shrink-0">
                    <i class="fa-solid fa-star-of-life text-indigo-400 text-2xl animate-spin-slow"></i>
                </div>
                <div class="flex-1">
                    <h2 class="text-lg font-black text-white tracking-tight mb-3 flex items-center gap-2 font-outfit">
                        전체 문서 맥락 & 요약 흐름
                    </h2>
                    <div class="text-indigo-200/90 leading-relaxed text-sm whitespace-pre-wrap font-medium prose prose-invert max-w-none">
                        ${escapeHtml(globalOverview)}
                    </div>
                </div>
            </div>
        </div>
    ` : '';

    return `
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(projectName)} - AI 스마트 학습 리포트</title>
    
    <!-- Google Fonts -->
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&family=Outfit:wght@400;600;800;900&display=swap" rel="stylesheet">
    
    <!-- Tailwind CSS -->
    <script src="https://cdn.tailwindcss.com"></script>
    <script>
        tailwind.config = {
            theme: {
                extend: {
                    fontFamily: {
                        sans: ['Inter', 'sans-serif'],
                        outfit: ['Outfit', 'sans-serif'],
                    }
                }
            }
        }
    </script>
    
    <!-- FontAwesome Icons -->
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
    
    <!-- KaTeX CSS & JS (Math rendering) -->
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.css">
    <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.js"></script>
    <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/contrib/auto-render.min.js"></script>
    
    <!-- Marked.js (Markdown parser) -->
    <script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script>
    
    <style>
        body {
            background-color: #030712; /* gray-950 */
            color: #f3f4f6; /* gray-100 */
        }
        
        /* Custom Scrollbar Styles */
        .custom-scrollbar::-webkit-scrollbar {
            width: 6px;
            height: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
            background: rgba(15, 23, 42, 0.3);
            border-radius: 9999px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
            background: rgba(99, 102, 241, 0.4);
            border-radius: 9999px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
            background: rgba(99, 102, 241, 0.7);
        }
        
        /* Markdown override styles for dark mode */
        .markdown-content h1, .markdown-content h2, .markdown-content h3 {
            font-family: 'Outfit', sans-serif;
            font-weight: 800;
            color: #ffffff;
            margin-top: 1.5rem;
            margin-bottom: 0.75rem;
            letter-spacing: -0.025em;
        }
        .markdown-content h1 {
            font-size: 1.4rem;
            border-bottom: 1px solid rgba(255, 255, 255, 0.1);
            padding-bottom: 0.4rem;
        }
        .markdown-content h2 {
            font-size: 1.2rem;
            color: #a5b4fc; /* indigo-300 */
        }
        .markdown-content h3 {
            font-size: 1.05rem;
            color: #c084fc; /* purple-400 */
        }
        .markdown-content p {
            margin-bottom: 1rem;
            line-height: 1.7;
            color: #cbd5e1; /* slate-300 */
        }
        .markdown-content ul {
            list-style-type: disc;
            padding-left: 1.5rem;
            margin-bottom: 1rem;
        }
        .markdown-content ol {
            list-style-type: decimal;
            padding-left: 1.5rem;
            margin-bottom: 1rem;
        }
        .markdown-content li {
            margin-bottom: 0.4rem;
            color: #94a3b8; /* slate-400 */
        }
        .markdown-content strong {
            font-weight: 700;
            color: #f472b6; /* pink-400 */
            background-color: rgba(244, 114, 182, 0.1);
            padding: 0.1rem 0.3rem;
            border-radius: 0.25rem;
        }
        .markdown-content blockquote {
            border-left: 4px solid #6366f1; /* indigo-500 */
            padding-left: 1rem;
            margin-bottom: 1rem;
            background-color: rgba(99, 102, 241, 0.05);
            padding: 0.75rem 1rem;
            border-radius: 0 0.5rem 0.5rem 0;
            color: #94a3b8;
            font-style: italic;
        }
        .markdown-content code {
            font-family: monospace;
            background-color: rgba(255, 255, 255, 0.1);
            color: #f43f5e; /* rose-500 */
            padding: 0.15rem 0.3rem;
            border-radius: 0.25rem;
            font-size: 0.9em;
        }
        
        .animate-spin-slow {
            animation: spin 8s linear infinite;
        }
        @keyframes spin {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
        }
    </style>
</head>
<body class="font-sans antialiased bg-slate-950 text-slate-100 min-h-screen">
    <!-- Background grid -->
    <div class="fixed inset-0 bg-[linear-gradient(to_right,#0f172a_1px,transparent_1px),linear-gradient(to_bottom,#0f172a_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)] pointer-events-none z-0"></div>

    <div class="relative z-10 max-w-6xl mx-auto px-4 py-16 sm:px-6 lg:px-8">
        
        <!-- Header -->
        <header class="text-center mb-16 relative">
            <div class="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 text-xs font-black tracking-widest uppercase mb-4 shadow-[0_0_15px_rgba(99,102,241,0.15)] font-outfit">
                <i class="fa-solid fa-graduation-cap"></i> AI SMART STUDY PLATFORM
            </div>
            <h1 class="text-4xl sm:text-5xl font-black tracking-tight text-white font-outfit mb-4">
                ${escapeHtml(projectName)}
            </h1>
            <p class="text-slate-400 text-sm max-w-xl mx-auto uppercase tracking-widest font-semibold border-t border-slate-800/80 pt-4">
                AI-Powered Integrated Study Report
            </p>
        </header>

        ${globalOverviewHtml}

        <!-- Slides List -->
        <main class="space-y-12">
            <div class="flex items-center gap-3 mb-6 pb-2 border-b border-slate-800">
                <i class="fa-solid fa-list-ol text-indigo-400 text-lg"></i>
                <h2 class="text-xl font-bold font-outfit text-white">슬라이드별 상세 핵심 분석</h2>
            </div>
            
            <div class="space-y-12">
                ${slidesHtml}
            </div>
        </main>

        <!-- Footer -->
        <footer class="mt-24 pt-8 border-t border-slate-900 text-center text-xs text-slate-500 font-bold uppercase tracking-wider">
            <div>© ${new Date().getFullYear()} AntiGravity AI. All rights reserved.</div>
            <div class="mt-2 text-[10px] text-slate-600">PREMIUM AI-GENERATED STUDY COMPANION</div>
        </footer>
    </div>

    <!-- Script for Dynamic Markdown and Math Rendering -->
    <script>
        document.addEventListener("DOMContentLoaded", function() {
            // Configure marked options
            marked.setOptions({
                breaks: true,
                gfm: true
            });

            // Parse Markdown contents
            document.querySelectorAll('.markdown-content').forEach(el => {
                const rawMarkdown = el.textContent.trim();
                // Set HTML directly
                el.innerHTML = marked.parse(rawMarkdown);
            });

            // Initialize KaTeX math auto-rendering
            if (typeof renderMathInElement === 'function') {
                renderMathInElement(document.body, {
                    delimiters: [
                        {left: "$$", right: "$$", display: true},
                        {left: "$", right: "$", display: false},
                        {left: "\\\\(", right: "\\\\)", display: false},
                        {left: "\\\\[", right: "\\\\]", display: true}
                    ],
                    throwOnError: false
                });
            }
        });
    </script>
</body>
</html>
    `;
};

// Helper function to escape HTML characters
function escapeHtml(text: string): string {
    if (!text) return '';
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}
