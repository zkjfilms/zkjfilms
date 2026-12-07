"use client";

import { useCallback, useEffect, useRef } from "react";

type Point = { x: number; y: number };

const HEIGHT = 176; // CSS px
const MAX_EXPORT_W = 600;
const MAX_EXPORT_H = 200;
const MIN_PATH_PX = 40; // a tap or tiny scribble is not a signature

function pathLength(strokes: Point[][]): number {
  let total = 0;
  for (const st of strokes) for (let i = 1; i < st.length; i++) total += Math.hypot(st[i].x - st[i - 1].x, st[i].y - st[i - 1].y);
  return total;
}

function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Point[][], scale: number, lineWidth: number) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = "#111111";
  ctx.fillStyle = "#111111";
  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    if (stroke.length === 1) {
      ctx.beginPath();
      ctx.arc(stroke[0].x * scale, stroke[0].y * scale, lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(stroke[0].x * scale, stroke[0].y * scale);
    for (let i = 1; i < stroke.length; i++) ctx.lineTo(stroke[i].x * scale, stroke[i].y * scale);
    ctx.stroke();
  }
}

export default function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Point[][]>([]);
  const drawing = useRef(false);
  const activePointer = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(dpr, dpr);
    drawStrokes(ctx, strokes.current, 1, 2.2);
  }, []);

  // Size the backing store to the displayed size × devicePixelRatio; strokes
  // are kept in CSS coordinates so a resize/rotation redraws instead of wiping.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.round(HEIGHT * dpr);
      redraw();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [redraw]);

  function pointFor(e: React.PointerEvent<HTMLCanvasElement>): Point {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function exportPng(): string | null {
    const canvas = canvasRef.current;
    if (!canvas || pathLength(strokes.current) < MIN_PATH_PX) return null;
    const w = canvas.clientWidth;
    const scale = Math.min(2, MAX_EXPORT_W / w, MAX_EXPORT_H / HEIGHT);
    const off = document.createElement("canvas");
    off.width = Math.max(1, Math.round(w * scale));
    off.height = Math.max(1, Math.round(HEIGHT * scale));
    const ctx = off.getContext("2d");
    if (!ctx) return null;
    drawStrokes(ctx, strokes.current, scale, 2.2 * scale);
    return off.toDataURL("image/png");
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (activePointer.current !== null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointer.current = e.pointerId;
    drawing.current = true;
    strokes.current.push([pointFor(e)]);
    redraw();
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current || e.pointerId !== activePointer.current) return;
    const current = strokes.current[strokes.current.length - 1];
    current.push(pointFor(e));
    redraw();
  }

  function endStroke(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current || e.pointerId !== activePointer.current) return;
    drawing.current = false;
    activePointer.current = null;
    onChangeRef.current(exportPng());
  }

  function clear() {
    strokes.current = [];
    drawing.current = false;
    activePointer.current = null;
    redraw();
    onChangeRef.current(null);
  }

  return (
    <div>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Draw your signature"
        style={{ touchAction: "none", height: HEIGHT }}
        className="w-full cursor-crosshair border border-border bg-white"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endStroke}
        onPointerCancel={endStroke}
      />
      <div className="mt-2 flex items-center justify-between text-xs text-muted">
        <span>Draw your signature above with your finger, stylus, or mouse.</span>
        <button type="button" onClick={clear} className="min-h-11 px-2 uppercase tracking-[0.15em] underline hover:text-foreground">
          Clear
        </button>
      </div>
    </div>
  );
}
