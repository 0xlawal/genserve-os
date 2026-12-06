import { useEffect, useRef, useState } from 'react';

/**
 * Customer signature capture. Returns a PNG data URL when signed.
 * Works with finger or stylus; 48px+ targets for clear/clear-all.
 */
export default function SignaturePad({ onSigned }: { onSigned: (pngDataUrl: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.clientWidth * ratio;
    c.height = c.clientHeight * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = document.documentElement.classList.contains('dark') ? '#e8ebe9' : '#1c2321';
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  return (
    <div>
      <canvas
        ref={canvasRef}
        className="h-32 w-full touch-none rounded-md border border-[var(--color-line)] bg-[var(--color-card)]"
        onPointerDown={(e) => {
          drawing.current = true;
          canvasRef.current!.setPointerCapture(e.pointerId);
          const ctx = canvasRef.current!.getContext('2d')!;
          const p = point(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = canvasRef.current!.getContext('2d')!;
          const p = point(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          setHasInk(true);
        }}
        onPointerUp={() => { drawing.current = false; }}
        onPointerLeave={() => { drawing.current = false; }}
        aria-label="Customer signature area"
      />
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className="btn btn-outline flex-1"
          disabled={!hasInk}
          onClick={() => {
            const c = canvasRef.current!;
            const blank = document.createElement('canvas');
            blank.width = c.width; blank.height = c.height;
            blank.getContext('2d')!.drawImage(c, 0, 0);
            onSigned(blank.toDataURL('image/png'));
          }}
        >
          Use this signature
        </button>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => {
            const c = canvasRef.current!;
            c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
            setHasInk(false);
          }}
        >
          Clear
        </button>
      </div>
    </div>
  );
}