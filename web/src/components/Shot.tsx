import { useRef, useState, type PointerEvent } from 'react';
import { attachmentUrl, type Annotation } from '../api';
import { useT } from '../i18n';

type Box = { x: number; y: number; w: number; h: number };

/**
 * A screenshot with highlighted areas. Positions are fractions of the image,
 * so they stay right at any display size. With onAdd the user can drag a new box.
 */
export function Shot({
  attachmentId,
  annotations,
  onAdd,
  onDelete,
}: {
  attachmentId: number;
  annotations: Annotation[];
  onAdd?: (box: Box, note: string) => void;
  onDelete?: (id: number) => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [drawing, setDrawing] = useState(false);
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<Box | null>(null);
  const [pending, setPending] = useState<Box | null>(null);
  const [note, setNote] = useState('');
  const justDrew = useRef(false);

  const pos = (e: PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const down = (e: PointerEvent) => {
    if (!drawing) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setStart(pos(e));
    setDraft(null);
  };
  const move = (e: PointerEvent) => {
    if (!drawing || !start) return;
    const p = pos(e);
    setDraft({ x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) });
  };
  const up = () => {
    if (!drawing || !start) return;
    setStart(null);
    if (!draft || draft.w < 0.01 || draft.h < 0.01) return setDraft(null);
    justDrew.current = true;
    setPending(draft);
    setDraft(null);
    setDrawing(false);
  };
  const commit = () => {
    if (pending) onAdd?.(pending, note.trim());
    setPending(null);
    setNote('');
  };

  return (
    <div>
      <div className="shot-scroll">
      <div
        ref={ref}
        className={`shot-box${drawing ? ' drawing' : ''}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        style={{ touchAction: drawing ? 'none' : undefined }}
      >
        <img
          src={attachmentUrl(attachmentId)}
          alt=""
          draggable={false}
          loading="lazy"
          style={{ cursor: drawing ? 'crosshair' : 'zoom-in' }}
          onClick={() => {
            // The click that ends a drag must not open the image.
            if (!drawing && !justDrew.current) window.open(attachmentUrl(attachmentId), '_blank', 'noopener');
            justDrew.current = false;
          }}
        />
        {annotations.map((a) => (
          <div key={a.id} className={`anno${a.y < 0.06 ? ' below' : ''}`} style={box(a)}>
            {a.note && <span>{a.note}</span>}
            {onDelete && (
              <button onClick={() => onDelete(a.id)} title={t('delete')}>
                ✕
              </button>
            )}
          </div>
        ))}
        {draft && <div className="anno draft" style={box(draft)} />}
        {pending && <div className="anno draft" style={box(pending)} />}
      </div>
      </div>
      {pending && (
        <div className="row" style={{ marginTop: 8 }}>
          <input
            className="grow"
            autoFocus
            placeholder={t('annotationNote')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
          />
          <button className="btn sm primary" onClick={commit}>
            {t('save')}
          </button>
          <button className="btn sm" onClick={() => setPending(null)}>
            {t('cancel')}
          </button>
        </div>
      )}
      {onAdd && !pending && (
        <div className="row" style={{ marginTop: 8 }}>
          <button className={`btn sm${drawing ? ' primary' : ''}`} onClick={() => setDrawing(!drawing)}>
            ▭ {t('annotate')}
          </button>
          {drawing && <span className="faint small">{t('annotateHint')}</span>}
        </div>
      )}
    </div>
  );
}

const box = (b: Box) => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` });
