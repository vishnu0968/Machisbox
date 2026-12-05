import React, { useRef, useState } from 'react';
import { ArrowUp, Shuffle } from 'lucide-react';
import type { MatchboxBrandId } from '../shared/matchbox';
import { soundEngine } from '../utils/sound';
import { MatchboxCard } from './MatchboxCard';

export interface ThrowVector {
  fromX: number;
  fromY: number;
  rot: number;
}

interface InteractiveCardGaddiProps {
  cardCount: number;
  topCard?: MatchboxBrandId | null;
  playerName: string;
  canThrow: boolean;
  isMixing: boolean;
  showMixup: boolean;
  pileRef?: React.RefObject<HTMLDivElement | null>;
  gaddiRef?: React.RefObject<HTMLDivElement | null>;
  onThrow: (origin?: ThrowVector) => void;
  onMixup: () => void;
}

export const InteractiveCardGaddi: React.FC<InteractiveCardGaddiProps> = ({
  cardCount,
  topCard = null,
  playerName,
  canThrow,
  isMixing,
  showMixup,
  pileRef,
  gaddiRef,
  onThrow,
  onMixup,
}) => {
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const localGaddiCardRef = useRef<HTMLDivElement | null>(null);
  const pointerStartRef = useRef<{
    id: number;
    x: number;
    y: number;
    time: number;
  } | null>(null);

  const setGaddiSlotRef = (el: HTMLDivElement | null) => {
    localGaddiCardRef.current = el;
    if (gaddiRef) {
      (gaddiRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
    }
  };

  const visibleBackLayers =
    cardCount >= 35 ? 4 : cardCount >= 12 ? 3 : cardCount >= 4 ? 2 : cardCount >= 2 ? 1 : 0;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    soundEngine.unlock();
    if (!canThrow || cardCount <= 0 || isMixing) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerStartRef.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      time: Date.now(),
    };
    setDragging(true);
    setDragOffset({ x: 0, y: 0 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStartRef.current;
    if (!start || start.id !== e.pointerId) return;
    const dx = Math.max(-180, Math.min(180, e.clientX - start.x));
    const dy = Math.max(-340, Math.min(36, e.clientY - start.y));
    setDragOffset({ x: dx, y: dy });
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const start = pointerStartRef.current;
    if (!start || start.id !== e.pointerId) return;
    pointerStartRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    const dy = e.clientY - start.y;
    const elapsed = Date.now() - start.time;
    const shouldThrow =
      !cancelled && canThrow && cardCount > 0 && (dy <= -34 || (dy <= -16 && elapsed <= 240));

    let origin: ThrowVector | undefined;
    if (shouldThrow) {
      const cardEl = e.currentTarget;
      const gRect = cardEl.getBoundingClientRect();
      const pRect = pileRef?.current?.getBoundingClientRect();
      const rot = Math.max(-14, Math.min(14, dragOffset.x * 0.07));
      if (pRect && gRect.width > 0) {
        origin = {
          fromX: Math.round(gRect.left + gRect.width / 2 - (pRect.left + pRect.width / 2)),
          fromY: Math.round(gRect.top + gRect.height / 2 - (pRect.top + pRect.height / 2)),
          rot: Math.round(rot),
        };
      }
    }

    setDragging(false);
    setDragOffset({ x: 0, y: 0 });

    if (shouldThrow) {
      onThrow(origin);
    }
  };

  const liftProgress = Math.min(1, Math.max(0, -dragOffset.y / 140));
  const dragTilt = Math.max(-14, Math.min(14, dragOffset.x * 0.07));

  return (
    <div className="bg-[#0B1712]/78 border border-[#243930] rounded-2xl px-4 py-3.5 flex items-center justify-between gap-4 relative z-20">
      <div className="flex items-center gap-4 min-w-0">
        {/* Physical Layered Card Gaddi */}
        <div
          ref={setGaddiSlotRef}
          className="relative w-16 h-24 flex items-center justify-center shrink-0 select-none"
        >
          {cardCount <= 0 ? (
            <div className="w-14 h-20 rounded-md border border-dashed border-[#FCA5A5]/60 flex items-center justify-center text-[10px] font-mono-num text-[#FECACA]">
              0
            </div>
          ) : (
            <>
              {/* Underlying deck stack layers */}
              {Array.from({ length: visibleBackLayers }).map((_, idx) => {
                const depth = visibleBackLayers - idx;
                const offsetPx = depth * 2;
                const mixClass = isMixing
                  ? idx % 2 === 0
                    ? 'animate-gaddi-shuffle-left'
                    : 'animate-gaddi-shuffle-right'
                  : '';
                return (
                  <div
                    key={idx}
                    style={{
                      transform: `translate3d(${offsetPx * 0.5}px, ${offsetPx}px, 0)`,
                    }}
                    className={`absolute pointer-events-none ${mixClass}`}
                  >
                    <MatchboxCard brand="nandi_red" faceDown size="sm" />
                  </div>
                );
              })}

              {/* Top visible & draggable card */}
              <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={(e) => finishDrag(e, false)}
                onPointerCancel={(e) => finishDrag(e, true)}
                style={{
                  touchAction: 'none',
                  transform: dragging
                    ? `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) scale(${1 + liftProgress * 0.14}) rotate(${dragTilt}deg)`
                    : 'translate3d(0, 0, 0)',
                  transition: dragging
                    ? 'none'
                    : 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)',
                }}
                className={`relative ${dragging ? 'z-50' : 'z-20'} ${
                  isMixing ? 'animate-gaddi-shuffle-center' : ''
                } ${
                  canThrow
                    ? 'cursor-grab active:cursor-grabbing'
                    : 'cursor-default opacity-90'
                }`}
              >
                <MatchboxCard
                  brand={topCard || 'nandi_red'}
                  faceDown={!topCard}
                  size="sm"
                  className={
                    canThrow
                      ? 'ring-2 ring-[#F59E0B] shadow-[0_8px_20px_rgba(245,158,11,0.28)]'
                      : ''
                  }
                />
                {canThrow && !dragging && !isMixing && (
                  <div
                    aria-hidden="true"
                    className="absolute -top-2.5 left-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-[#F59E0B] text-[#0A1310] flex items-center justify-center shadow-md pointer-events-none"
                  >
                    <ArrowUp className="w-3 h-3 stroke-[2.75]" />
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Name + Total Cards */}
        <div className="min-w-0">
          <div className="text-sm font-bold text-[#F7F2E7] truncate">{playerName}</div>
          <div className="font-mono-num text-2xl font-extrabold text-[#F59E0B] leading-tight">
            {cardCount}
          </div>
        </div>
      </div>

      {/* Mixup Button (shown post-game when enabled) */}
      {showMixup && cardCount > 1 && (
        <button
          type="button"
          onClick={onMixup}
          disabled={isMixing}
          className="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#162620] hover:bg-[#1E332B] border border-[#2E483D] hover:border-[#F59E0B]/60 text-[#FDE68A] font-display font-bold text-xs flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 disabled:opacity-75"
        >
          <Shuffle className={`w-4 h-4 text-[#F59E0B] ${isMixing ? 'animate-spin' : ''}`} />
          <span>{isMixing ? 'Mixing...' : 'Mixup'}</span>
        </button>
      )}
    </div>
  );
};
