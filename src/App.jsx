import React, { useState, useEffect, useRef } from 'react';

// 동적으로 외부 스크립트를 로드하기 위한 유틸리티 함수입니다.
const loadScript = (src) => {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });
};

export default function App() {
  const [isReady, setIsReady] = useState(false);
  const [file, setFile] = useState(null);
  const [svgs, setSvgs] = useState([]);
  const [isExtracting, setIsExtracting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);

  // 컴포넌트 마운트 시 필요한 라이브러리(PDF.js, JSZip)를 불러옵니다.
  useEffect(() => {
    const initLibs = async () => {
      try {
        await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
        await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        setIsReady(true);
      } catch (err) {
        setError('필수 라이브러리를 불러오는데 실패했습니다. 인터넷 연결을 확인해 주십시오.');
      }
    };
    initLibs();
  }, []);

  const handleFileChange = (e) => {
    const selectedFile = e.target.files[0];
    if (selectedFile && selectedFile.type === 'application/pdf') {
      processFile(selectedFile);
    } else if (selectedFile) {
      setError('PDF 형식의 파일만 지원됩니다. 다시 시도해 주십시오.');
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile && droppedFile.type === 'application/pdf') {
      processFile(droppedFile);
    } else {
      setError('PDF 형식의 파일만 지원됩니다. 다시 시도해 주십시오.');
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
  };

  const processFile = async (selectedFile) => {
    setFile(selectedFile);
    setError('');
    setSvgs([]);
    setIsExtracting(true);
    setProgress(0);

    try {
      const arrayBuffer = await selectedFile.arrayBuffer();
      const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      const numPages = pdf.numPages;
      setTotalPages(numPages);

      const extractedSvgs = [];

      for (let i = 1; i <= numPages; i++) {
        setProgress(i);
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: 1.5 }); // 추출될 해상도 스케일
        const opList = await page.getOperatorList();
        
        // SVGGraphics를 사용하여 페이지를 SVG 노드로 변환합니다.
        const svgGfx = new window.pdfjsLib.SVGGraphics(page.commonObjs, page.objs);
        const svgElement = await svgGfx.getSVG(opList, viewport);
        
        // 일러스트레이터 호환성을 위해 명시적으로 표준 네임스페이스를 추가합니다.
        svgElement.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        svgElement.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
        svgElement.setAttribute('version', '1.1');

        // 1. 텍스트 및 폰트 관련 노드 완전 제거
        const textNodes = svgElement.querySelectorAll('text, tspan');
        textNodes.forEach(node => node.remove());

        const styleNodes = svgElement.querySelectorAll('style');
        styleNodes.forEach(node => node.remove());

        // 2. 일러스트레이터 빈 화면 현상의 주 원인인 클리핑 마스크(clipPath) 강제 제거
        const clipPathNodes = svgElement.querySelectorAll('clipPath, mask');
        clipPathNodes.forEach(node => node.remove());

        // 3. 모든 하위 요소에서 clip-path, mask 속성 자체를 박탈하여 강제로 패스를 노출시킵니다.
        const allElements = svgElement.querySelectorAll('*');
        allElements.forEach(node => {
          node.removeAttribute('clip-path');
          node.removeAttribute('mask');
          
          // 빈 그룹(<g>) 태그가 일러스트레이터 레이어 정리를 방해하지 않도록 제거합니다.
          if (node.tagName === 'g' && !node.hasChildNodes()) {
            node.remove();
          }
        });

        // 변환된 SVG 노드를 문자열(String)로 직렬화합니다.
        const svgString = new XMLSerializer().serializeToString(svgElement);
        
        extractedSvgs.push({
          page: i,
          content: svgString,
          // 미리보기를 위한 Base64 데이터 URI 생성
          dataUri: `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svgString)))}`
        });
      }

      setSvgs(extractedSvgs);
    } catch (err) {
      console.error(err);
      setError('PDF 파일을 처리하는 중 오류가 발생했습니다. 파일이 손상되었거나 지원되지 않는 형식일 수 있습니다.');
    } finally {
      setIsExtracting(false);
    }
  };

  const downloadSingleSvg = (svgContent, pageNum) => {
    const blob = new Blob([svgContent], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const fileNameWithoutExt = file?.name ? file.name.replace(/\.[^/.]+$/, "") : 'document';
    a.download = `${fileNameWithoutExt}_page_${pageNum}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const downloadAllAsZip = async () => {
    if (!window.JSZip || svgs.length === 0) return;
    
    const zip = new window.JSZip();
    const fileNameWithoutExt = file?.name ? file.name.replace(/\.[^/.]+$/, "") : 'document';
    
    svgs.forEach((svg) => {
      zip.file(`${fileNameWithoutExt}_page_${svg.page}.svg`, svg.content);
    });

    const content = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(content);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileNameWithoutExt}_svgs.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (!isReady) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50 text-gray-700 font-sans">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
        <span className="ml-4 text-lg">초기화 중입니다...</span>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-100 p-8 font-sans">
      <div className="max-w-5xl mx-auto space-y-8">
        
        {/* 헤더 섹션 */}
        <header className="text-center space-y-2">
          <h1 className="text-3xl font-bold text-gray-800">PDF to SVG 변환기</h1>
          <p className="text-gray-600">PDF 파일을 업로드하여 각 페이지를 고품질 벡터 SVG 파일로 추출하십시오.</p>
        </header>

        {/* 업로드 섹션 */}
        <div 
          className={`bg-white p-10 rounded-2xl shadow-sm border-2 border-dashed transition-colors
            ${isExtracting ? 'border-gray-300 bg-gray-50' : 'border-blue-300 hover:border-blue-500 hover:bg-blue-50 cursor-pointer'}`}
          onDrop={!isExtracting ? handleDrop : undefined}
          onDragOver={handleDragOver}
          onClick={() => !isExtracting && fileInputRef.current?.click()}
        >
          <input 
            type="file" 
            ref={fileInputRef} 
            onChange={handleFileChange} 
            accept="application/pdf" 
            className="hidden" 
          />
          
          <div className="flex flex-col items-center justify-center space-y-4 text-center">
            {isExtracting ? (
              <>
                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 shrink-0"></div>
                <div className="text-lg font-medium text-gray-700">
                  {progress} / {totalPages} 페이지 추출 중입니다...
                </div>
                <div className="w-full max-w-md bg-gray-200 rounded-full h-2.5 mt-4">
                  <div className="bg-blue-600 h-2.5 rounded-full transition-all duration-300" style={{ width: `${(progress / totalPages) * 100}%` }}></div>
                </div>
              </>
            ) : (
              <>
                <svg className="w-16 h-16 text-blue-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"></path>
                </svg>
                <div>
                  <p className="text-lg font-medium text-gray-700">이곳에 PDF 파일을 드래그하거나 클릭하여 업로드해 주십시오.</p>
                  <p className="text-sm text-gray-500 mt-1">지원 형식: .pdf</p>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 에러 메시지 */}
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg flex items-center space-x-3">
            <svg className="w-5 h-5 shrink-0" fill="currentColor" viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg">
              <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd"></path>
            </svg>
            <span>{error}</span>
          </div>
        )}

        {/* 결과 섹션 */}
        {svgs.length > 0 && !isExtracting && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-center bg-white p-4 rounded-xl shadow-sm border border-gray-100">
              <h2 className="text-xl font-bold text-gray-800">
                총 {svgs.length}개의 페이지가 추출되었습니다.
              </h2>
              <button 
                onClick={downloadAllAsZip}
                className="mt-4 sm:mt-0 flex items-center space-x-2 bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 rounded-lg font-medium transition-colors"
              >
                <svg className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"></path>
                </svg>
                <span>전체 다운로드 (ZIP)</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {svgs.map((svg) => (
                <div key={svg.page} className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden flex flex-col hover:shadow-md transition-shadow">
                  <div className="bg-gray-50 border-b border-gray-100 p-4 aspect-[1/1.4] flex items-center justify-center overflow-hidden">
                    {/* SVG 미리보기 */}
                    <img 
                      src={svg.dataUri} 
                      alt={`Page ${svg.page} Preview`} 
                      className="max-w-full max-h-full object-contain shadow-sm border border-gray-200 bg-white"
                    />
                  </div>
                  <div className="p-4 flex items-center justify-between mt-auto">
                    <span className="font-medium text-gray-700">페이지 {svg.page}</span>
                    <button 
                      onClick={() => downloadSingleSvg(svg.content, svg.page)}
                      className="text-blue-600 hover:text-blue-800 hover:bg-blue-50 px-3 py-1.5 rounded-md font-medium text-sm transition-colors"
                    >
                      다운로드
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}