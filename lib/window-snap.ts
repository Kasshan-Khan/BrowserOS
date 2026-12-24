// Where windows go when they are dragged to an edge of the screen (or moved
// there with the keyboard). Pure functions, so they can be tested.

export type SnapZone = 'max' | 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface Rect { x: number; y: number; width: number; height: number }

const EDGE = 12; // px from the edge that count as the edge
const CORNER = 120; // px from a corner along the side that make it a quarter

/** The zone for the pointer position, or null in the middle of the screen. */
export function zoneAt(px: number, py: number, screenWidth: number, screenHeight: number): SnapZone | null {
  const left = px <= EDGE;
  const right = px >= screenWidth - EDGE;
  if (left || right) {
    if (py <= CORNER) return left ? 'top-left' : 'top-right';
    if (py >= screenHeight - CORNER) return left ? 'bottom-left' : 'bottom-right';
    return left ? 'left' : 'right';
  }
  return py <= 2 ? 'max' : null;
}

export function zoneRect(zone: SnapZone, screenWidth: number, screenHeight: number): Rect {
  const half = Math.floor(screenWidth / 2);
  const mid = Math.floor(screenHeight / 2);
  const isRight = zone === 'right' || zone.endsWith('-right');
  const isBottom = zone.startsWith('bottom-');
  const isQuarter = zone.includes('-');
  if (zone === 'max') return { x: 0, y: 0, width: screenWidth, height: screenHeight };
  return {
    x: isRight ? half : 0,
    y: isBottom ? mid : 0,
    width: isRight ? screenWidth - half : half,
    height: !isQuarter ? screenHeight : isBottom ? screenHeight - mid : mid,
  };
}
