import { useSlideStore } from '@/store/useSlideStore';

const TARGET_WIDTH = 1280; // 슬라이드 본문 글자가 읽히는 선에서 이미지 토큰을 억제
const JPEG_QUALITY = 0.75;

/**
 * 슬라이드를 PDF 원본에서 오프스크린으로 직접 렌더링해 base64(JPEG)로 반환합니다.
 * 화면의 캔버스 DOM에 의존하지 않으므로, 아직 그려지지 않은 페이지도 항상 올바른 이미지가 나옵니다.
 */
export async function getSlideImageBase64(pageNum: number): Promise<string | undefined> {
    const pdfDoc = useSlideStore.getState().pdfDoc;
    if (!pdfDoc) return undefined;

    try {
        const page = await pdfDoc.getPage(pageNum);
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(2, TARGET_WIDTH / base.width);
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) return undefined;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;

        const base64 = canvas.toDataURL('image/jpeg', JPEG_QUALITY).split(',')[1];
        canvas.width = 0;
        canvas.height = 0;
        return base64 || undefined;
    } catch (err) {
        console.error(`[slideImage] ${pageNum}번 슬라이드 렌더링 실패:`, err);
        return undefined;
    }
}
