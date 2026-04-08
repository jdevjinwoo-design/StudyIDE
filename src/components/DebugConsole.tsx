'use client';
import { useSlideStore } from '@/store/useSlideStore';
import { useEffect, useRef } from 'react';

export default function DebugConsole() {
  const logs = useSlideStore((state) => state.logs);
  const clearLogs = useSlideStore((state) => state.clearLogs);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs]);

  return (
    <div className="w-2/3 bg-slate-900 p-4 flex flex-col relative overflow-hidden h-full">
      <div className="absolute top-0 left-0 w-full bg-slate-800/80 backdrop-blur border-b border-slate-700 px-4 py-1.5 flex justify-between items-center z-10 shrink-0">
        <span className="text-[10px] text-slate-400 font-bold tracking-widest font-mono">DEBUG CONSOLE</span>
        <button onClick={clearLogs} className="text-xs text-slate-500 hover:text-white transition-colors">
            <i className="fa-solid fa-trash-can"></i>
        </button>
      </div>
      <div ref={scrollRef} className="flex-1 mt-7 overflow-y-auto debug-text text-emerald-400 space-y-1.5 pb-2 pr-2 font-mono leading-relaxed" style={{fontFamily: "'Consolas', 'Monaco', monospace", fontSize: "0.75rem"}}>
        {logs.map((log) => (
          <div key={log.id} className="border-b border-slate-800/50 pb-1 flex break-words">
            <span className="text-slate-500 mr-2 shrink-0 select-none">[{log.timestamp}]</span>
            <span className={`mr-2 shrink-0 ${log.type === 'error' ? 'text-red-400 font-bold' : log.type === 'warn' ? 'text-yellow-400' : 'text-blue-300'}`}>
              [{log.type.toUpperCase()}]
            </span>
            <span className="text-slate-300">{log.message}</span>
            {log.data && <span className="text-slate-500 ml-2 bg-slate-800 px-1 rounded break-all self-start">{log.data}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
