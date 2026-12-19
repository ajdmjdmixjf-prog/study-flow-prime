import { useEffect, useRef, useState } from 'react';
import { Eraser, Paperclip, PenLine, Trash2 } from 'lucide-react';

interface CopilotWhiteboardProps {
  onAttachImage: (attachment: { name: string; mimeType: string; data: string }) => void;
  highlighted?: boolean;
  disabled?: boolean;
}

const COLORS = [
  { hex: '#17243a', label: 'كحلي' },
  { hex: '#3563e9', label: 'أزرق' },
  { hex: '#0f766e', label: 'أخضر' },
  { hex: '#dc2626', label: 'أحمر' },
  { hex: '#d97706', label: 'برتقالي' },
];

const WIDTHS = [2, 4, 8];
const BOARD_BG = '#ffffff';

export function CopilotWhiteboard({
  onAttachImage,
  highlighted = false,
  disabled = false,
}: CopilotWhiteboardProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const [color, setColor] = useState(COLORS[0].hex);
  const [lineWidth, setLineWidth] = useState(4);
  const [isEraser, setIsEraser] = useState(false);
  const [hasStrokes, setHasStrokes] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const initOrResize = () => {
      const rect = container.getBoundingClientRect();
      const targetWidth = Math.max(220, Math.round(rect.width));
      const targetHeight = 230;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const nextPixelW = Math.round(targetWidth * dpr);
      const nextPixelH = Math.round(targetHeight * dpr);
      if (canvas.width === nextPixelW && canvas.height === nextPixelH) {
        return;
      }

      let snapshot: HTMLCanvasElement | null = null;
      if (canvas.width > 0 && canvas.height > 0) {
        snapshot = document.createElement('canvas');
        snapshot.width = canvas.width;
        snapshot.height = canvas.height;
        const snapCtx = snapshot.getContext('2d');
        if (snapCtx) {
          snapCtx.drawImage(canvas, 0, 0);
        }
      }

      canvas.width = nextPixelW;
      canvas.height = nextPixelH;
      canvas.style.width = `${targetWidth}px`;
      canvas.style.height = `${targetHeight}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = BOARD_BG;
      ctx.fillRect(0, 0, nextPixelW, nextPixelH);
      if (snapshot) {
        ctx.drawImage(snapshot, 0, 0, nextPixelW, nextPixelH);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    };

    initOrResize();
    const observer = new ResizeObserver(initOrResize);
    observer.observe(container);

    return () => {
      observer.disconnect();
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  function getPoint(e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.setPointerCapture(e.pointerId);
    const point = getPoint(e);
    isDrawingRef.current = true;
    lastPointRef.current = point;

    ctx.beginPath();
    ctx.fillStyle = isEraser ? BOARD_BG : color;
    const radius = (isEraser ? lineWidth * 3.5 : lineWidth) / 2;
    ctx.arc(point.x, point.y, Math.max(1, radius), 0, Math.PI * 2);
    ctx.fill();
    setHasStrokes(true);
    setNotice('');
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!isDrawingRef.current || disabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx || !lastPointRef.current) return;

    const point = getPoint(e);
    ctx.beginPath();
    ctx.strokeStyle = isEraser ? BOARD_BG : color;
    ctx.lineWidth = isEraser ? lineWidth * 3.5 : lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();

    lastPointRef.current = point;
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    isDrawingRef.current = false;
    lastPointRef.current = null;
  }

  function handleClear() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = BOARD_BG;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    setHasStrokes(false);
    setNotice('');
  }

  function showNotice(text: string) {
    setNotice(text);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setNotice('');
    }, 3000);
  }

  function handleAttachToChat() {
    const canvas = canvasRef.current;
    if (!canvas || !hasStrokes) {
      showNotice('ارسم المسألة أو المخطط أولاً قبل الإرفاق.');
      return;
    }
    try {
      const dataUrl = canvas.toDataURL('image/png');
      onAttachImage({
        name: 'whiteboard.png',
        mimeType: 'image/png',
        data: dataUrl,
      });
      showNotice('تم إرفاق الرسم بالمحادثة.');
    } catch {
      showNotice('تعذر تصدير الرسم.');
    }
  }

  return (
    <div
      className={`rounded-[14px] border p-3.5 space-y-3 transition-shadow ${
        highlighted ? 'ring-2 ring-[#3563e9]' : ''
      }`}
      style={{
        backgroundColor: 'var(--sf-surface)',
        borderColor: 'var(--sf-line)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <PenLine className="w-4 h-4 shrink-0" style={{ color: 'var(--sf-primary)' }} aria-hidden="true" />
          <h4 className="font-display text-sm font-bold truncate" style={{ color: 'var(--sf-text)' }}>
            سبورة الشرح
          </h4>
        </div>
        <button
          id="clearBoard"
          type="button"
          onClick={handleClear}
          disabled={disabled || !hasStrokes}
          title="مسح السبورة"
          aria-label="مسح السبورة"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-[8px] border text-xs font-bold cursor-pointer transition-colors disabled:opacity-45 hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] whitespace-nowrap shrink-0"
          style={{
            borderColor: 'var(--sf-line)',
            color: 'var(--sf-text)',
          }}
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>مسح السبورة</span>
        </button>
      </div>

      <div
        ref={containerRef}
        className="w-full rounded-[10px] border overflow-hidden bg-white"
        style={{ borderColor: 'var(--sf-line)' }}
      >
        <canvas
          id="whiteboard"
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={handlePointerUp}
          aria-label="سبورة تفاعلية لرسم المعادلات والمخططات"
          className="block w-full h-[230px] touch-none cursor-crosshair bg-white"
        />
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5" role="group" aria-label="ألوان القلم">
          {COLORS.map((c) => {
            const active = !isEraser && color === c.hex;
            return (
              <button
                key={c.hex}
                type="button"
                onClick={() => {
                  setIsEraser(false);
                  setColor(c.hex);
                }}
                aria-label={`لون ${c.label}`}
                aria-pressed={active}
                className={`w-6 h-6 rounded-full cursor-pointer transition-transform border ${
                  active ? 'scale-110 ring-2 ring-offset-1 ring-[#3563e9]' : 'border-slate-300'
                }`}
                style={{ backgroundColor: c.hex }}
              />
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          {WIDTHS.map((w) => {
            const active = lineWidth === w;
            return (
              <button
                key={w}
                type="button"
                onClick={() => setLineWidth(w)}
                aria-label={`سمك الخط ${w}`}
                aria-pressed={active}
                className="w-7 h-7 rounded-[7px] border flex items-center justify-center cursor-pointer transition-colors"
                style={{
                  borderColor: active ? 'var(--sf-primary)' : 'var(--sf-line)',
                  backgroundColor: active ? 'var(--sf-soft)' : 'transparent',
                }}
              >
                <span
                  className="rounded-full"
                  style={{
                    width: `${w + 3}px`,
                    height: `${w + 3}px`,
                    backgroundColor: isEraser ? 'var(--sf-muted)' : color,
                  }}
                />
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setIsEraser((prev) => !prev)}
            aria-label="ممحاة"
            aria-pressed={isEraser}
            title="ممحاة"
            className="w-7 h-7 rounded-[7px] border flex items-center justify-center cursor-pointer transition-colors"
            style={{
              borderColor: isEraser ? 'var(--sf-primary)' : 'var(--sf-line)',
              backgroundColor: isEraser ? 'var(--sf-soft)' : 'transparent',
              color: isEraser ? 'var(--sf-primary)' : 'var(--sf-muted)',
            }}
          >
            <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={handleAttachToChat}
        disabled={disabled}
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[40px] rounded-[10px] border text-xs font-bold cursor-pointer transition-colors disabled:opacity-55 hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] whitespace-nowrap"
        style={{
          backgroundColor: 'var(--sf-soft)',
          borderColor: 'var(--sf-line)',
          color: 'var(--sf-primary)',
        }}
      >
        <Paperclip className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>إرفاق بالمحادثة</span>
      </button>

      {notice && (
        <p className="text-[11px] font-semibold text-center" style={{ color: 'var(--sf-muted)' }}>
          {notice}
        </p>
      )}
    </div>
  );
}
