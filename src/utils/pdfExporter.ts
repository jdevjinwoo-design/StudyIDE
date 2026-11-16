import jsPDF from 'jspdf';
import * as htmlToImage from 'html-to-image';

/**
 * html-to-image를 사용하여 DOM을 고화질 JPEG로 변환하고 PDF에 추가하는 엔진
 * 고정된 A4 크기 대신 콘텐츠의 실제 비율을 반영하여 이미지 왜곡을 방지합니다.
 */
export const captureAndAddToPDF = async (
    doc: jsPDF, 
    elementId: string, 
    isFirstPage: boolean
) => {
    const element = document.getElementById(elementId);
    if (!element) throw new Error("캡처 대상 엘리먼트를 찾지 못했습니다.");

    await waitForRender(element);
    fitWideContent(element);

    const captureWidth = element.offsetWidth;
    const captureHeight = element.offsetHeight;

    const imgData = await htmlToImage.toJpeg(element, {
        quality: 0.92,
        pixelRatio: 2,
        backgroundColor: '#f8fafc',
        width: captureWidth,
        height: captureHeight,
        style: {
            transform: 'none',
            left: '0',
            top: '0',
            position: 'static',
            margin: '0',
            width: `${captureWidth}px`
        }
    });

    // 캡처된 이미지의 실제 비율 계산
    const imgProps = doc.getImageProperties(imgData);
    const pageWidth = 210; // 표준 A4 가로 폭 (mm)
    const pageHeight = (imgProps.height * pageWidth) / imgProps.width; // 비율에 따른 높이 계산

    // 주의: jsPDF는 방향이 'p'(세로)인데 가로가 더 길면 가로·세로를 서로 바꿔 버립니다.
    // 내용이 짧은 슬라이드는 가로로 긴 페이지가 되므로, 방향을 실제 비율에 맞춰 지정해야 오른쪽이 잘리지 않습니다.
    const orientation = pageWidth > pageHeight ? 'l' : 'p';

    // 첫 페이지는 jsPDF 초기화 시 만들어진 기본 A4 페이지를 콘텐츠 크기 페이지로 교체
    if (isFirstPage) doc.deletePage(1);
    doc.addPage([pageWidth, pageHeight], orientation);

    // 이미지를 왜곡 없이 페이지에 꽉 채움
    doc.addImage(imgData, 'JPEG', 0, 0, pageWidth, pageHeight);
};

/** 슬라이드 이미지 디코딩, 웹폰트, 레이아웃 반영이 끝날 때까지 대기 */
async function waitForRender(element: HTMLElement) {
    const images = Array.from(element.querySelectorAll('img'));
    await Promise.all(images.map(img => img.decode ? img.decode().catch(() => undefined) : Promise.resolve()));
    if (document.fonts?.ready) await document.fonts.ready.catch(() => undefined);
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

/**
 * 수식은 연산자 위치에서 줄바꿈되지만, 더 쪼갤 수 없는 한 덩어리(.base)가 칸보다 넓으면
 * 그 수식만 글자 크기를 줄여 칸 안에 맞춥니다. (PDF에는 가로 스크롤이 없어 넘치면 잘립니다.)
 * remark-math는 한 줄짜리 $$...$$를 인라인 수식으로 처리하므로 인라인/블록을 모두 검사합니다.
 */
function fitWideContent(element: HTMLElement) {
    element.querySelectorAll<HTMLElement>('.katex').forEach(formula => {
        formula.style.fontSize = '';
        const container = formula.closest<HTMLElement>('p, li, blockquote, td, th, h1, h2, h3, h4, div');
        if (!container) return;
        const style = window.getComputedStyle(container);
        const available = container.clientWidth - parseFloat(style.paddingLeft || '0') - parseFloat(style.paddingRight || '0');
        if (available <= 0) return;

        let widest = 0;
        formula.querySelectorAll<HTMLElement>('.katex-html > .base').forEach(base => {
            widest = Math.max(widest, base.getBoundingClientRect().width);
        });
        if (widest > available) {
            const current = parseFloat(window.getComputedStyle(formula).fontSize) || 16;
            const ratio = Math.max(0.3, (available / widest) * 0.97);
            formula.style.fontSize = `${(current * ratio).toFixed(2)}px`;
        }
    });
}

export const createPDFInstance = () => {
    return new jsPDF({
        orientation: 'p',
        unit: 'mm',
        format: 'a4'
    });
};
