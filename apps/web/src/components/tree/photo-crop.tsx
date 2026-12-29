import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { errorText } from '@/hooks/use-tree';
import { canvasFile } from '@/lib/image';

import { Modal, PrimaryButton, SoftButton } from './ui';

const VIEW = 280;
const OUT = 512;

/** Square crop with drag to move and a zoom slider. */
export function PhotoCrop({
  file,
  onClose,
  onDone,
}: {
  file: File;
  onClose: () => void;
  onDone: (file: File) => Promise<void>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [image, setImage] = useState<ImageBitmap | null>(null);
  const [zoom, setZoom] = useState(1);
  const [center, setCenter] = useState({ x: 0.5, y: 0.5 });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    createImageBitmap(file)
      .then(setImage)
      .catch(() => {
        toast.error('This photo could not be opened');
        onClose();
      });
  }, [file, onClose]);

  const side = image ? Math.min(image.width, image.height) / zoom : 1;
  const clamp = (value: number, size: number) =>
    Math.min(1 - side / 2 / size, Math.max(side / 2 / size, value));
  const x = image ? clamp(center.x, image.width) * image.width - side / 2 : 0;
  const y = image ? clamp(center.y, image.height) * image.height - side / 2 : 0;

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !image) return;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, OUT, OUT);
    ctx.drawImage(image, x, y, side, side, 0, 0, OUT, OUT);
  }, [image, x, y, side]);

  // The crop is shown smaller on narrow phones, so a finger moves it by screen pixels.
  const move = (dx: number, dy: number, shown = VIEW) => {
    if (!image) return;
    const perPixel = side / shown;
    setCenter((now) => ({
      x: clamp(now.x, image.width) - (dx * perPixel) / image.width,
      y: clamp(now.y, image.height) - (dy * perPixel) / image.height,
    }));
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Position the photo"
      description="Drag to move, slide to zoom."
    >
      <canvas
        ref={canvas}
        width={OUT}
        height={OUT}
        tabIndex={0}
        aria-label="Photo preview. Use the arrow keys to move it."
        className="mx-auto block aspect-square w-full max-w-[280px] cursor-grab touch-none rounded-full border-2 border-[#2F5D4A] active:cursor-grabbing"
        onPointerDown={(e) => {
          if (drag.current) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          d.x = e.clientX;
          d.y = e.clientY;
          move(dx, dy, e.currentTarget.clientWidth);
        }}
        onPointerUp={(e) => {
          if (drag.current?.id === e.pointerId) drag.current = null;
        }}
        onPointerCancel={(e) => {
          if (drag.current?.id === e.pointerId) drag.current = null;
        }}
        onKeyDown={(e) => {
          const by = {
            ArrowLeft: [8, 0],
            ArrowRight: [-8, 0],
            ArrowUp: [0, 8],
            ArrowDown: [0, -8],
          }[e.key];
          if (!by) return;
          e.preventDefault();
          move(by[0], by[1], canvas.current?.clientWidth ?? VIEW);
        }}
      />
      <label className="flex items-center gap-3 text-sm text-[#5E5954]">
        Zoom
        <input
          type="range"
          min={1}
          max={5}
          step={0.05}
          value={zoom}
          onChange={(e) => setZoom(+e.target.value)}
          className="flex-1 accent-[#2F5D4A]"
        />
      </label>
      <div className="flex justify-end gap-2">
        <SoftButton onClick={onClose}>Cancel</SoftButton>
        <PrimaryButton
          disabled={!image || saving}
          onClick={async () => {
            setSaving(true);
            try {
              await onDone(await canvasFile(canvas.current!, file.name));
              onClose();
            } catch (err) {
              toast.error(errorText(err));
              setSaving(false);
            }
          }}
        >
          Use photo
        </PrimaryButton>
      </div>
    </Modal>
  );
}
