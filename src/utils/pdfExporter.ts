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

    // html-to-image 캡처 (고해상도 및 오프스크린 짤림 방지 옵션 추가)
    const imgData = await htmlToImage.toJpeg(element, {
        quality: 0.95,
        pixelRatio: 2,
        backgroundColor: '#f8fafc',
        cacheBust: true,
        width: element.offsetWidth,
        height: element.offsetHeight,
        style: {
            transform: 'none',
            left: '0',
            top: '0',
            position: 'static',
            margin: '0'
        }
    });

    // 캡처된 이미지의 실제 비율 계산
    const imgProps = doc.getImageProperties(imgData);
    const pageWidth = 210; // 표준 A4 가로 폭 (mm)
    const pageHeight = (imgProps.height * pageWidth) / imgProps.width; // 비율에 따른 높이 계산

    if (!isFirstPage) {
        // 새 페이지를 콘텐츠 크기에 맞춰 추가
        doc.addPage([pageWidth, pageHeight], 'p');
    } else {
        // 첫 페이지 크기 재설정 (jsPDF 인스턴스 초기화 시의 기본 크기 무시)
        doc.deletePage(1);
        doc.addPage([pageWidth, pageHeight], 'p');
    }

    // 이미지를 왜곡 없이 페이지에 꽉 채움
    doc.addImage(imgData, 'JPEG', 0, 0, pageWidth, pageHeight);
};

export const createPDFInstance = () => {
    return new jsPDF({
        orientation: 'p',
        unit: 'mm',
        format: 'a4'
    });
};
