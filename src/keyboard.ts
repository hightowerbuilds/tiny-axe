// How much of a view the keyboard covers. Both are measured from the top of the screen.
export function covered(view: { y: number; height: number }, keyboard: { screenY: number; height: number } | null) {
  // With Prefer Cross-Fade Transitions on, iOS reports a keyboard at 0 when there is none.
  if (!keyboard || keyboard.screenY === 0) return 0;
  return Math.max(0, view.y + view.height - keyboard.screenY);
}
