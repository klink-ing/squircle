import gsap from "gsap";
import { DEFAULT_STRENGTH, type GraphicTracks } from "./state";

// Strength units per second: a full 1.0 change takes 0.25s; no distance takes no time.
export const STRENGTH_RETURN_SPEED = 4;

// The reader's remembered strength. `set` is the only writer, so the slider, Reset and every
// return tween publish the same way.
export interface Strength {
  get: () => number;
  set: (value: number) => void;
}

export function createStrength(onChange: (value: number) => void = () => {}): Strength {
  let value = DEFAULT_STRENGTH;
  return {
    get: () => value,
    set(next) {
      value = next;
      onChange(next);
    },
  };
}

export function isAtDefault(strength: Strength) {
  return strength.get() === DEFAULT_STRENGTH;
}

export function resetStrength(strength: Strength) {
  if (!isAtDefault(strength)) strength.set(DEFAULT_STRENGTH);
}

// Distance-based return before a slide's transition: eased out, longer the further from default.
export function returnBefore(strength: Strength, onComplete: () => void) {
  const value = { amount: strength.get() };
  const distance = Math.abs(value.amount - DEFAULT_STRENGTH);
  return gsap.to(value, {
    amount: DEFAULT_STRENGTH,
    duration: distance / STRENGTH_RETURN_SPEED,
    ease: "power2.out",
    onUpdate: () => strength.set(value.amount),
    onComplete: () => {
      strength.set(DEFAULT_STRENGTH);
      onComplete();
    },
  });
}

// A strength return that runs inside its slide's transition. It reads start, end and ease from
// the authored graphic tween it accompanies, so the two cannot drift. Times are transition-local.
export interface ConcurrentReturn {
  start: number;
  end: number;
  ease: gsap.EaseString | gsap.EaseFunction;
}

export function concurrentReturn(
  transition: gsap.core.Timeline,
  tracks: GraphicTracks,
  key: keyof GraphicTracks,
): ConcurrentReturn {
  const tween = transition.getTweensOf(tracks).find((candidate) => key in candidate.vars);
  if (!tween) throw new Error(`No tween for ${key}`);
  return { start: tween.startTime(), end: tween.endTime(), ease: tween.vars.ease ?? "power1.out" };
}

// Adds the return to a driver that also plays the slide's transition from its time 0 = `from`.
// `offset` is the transition's start on the tour timeline and `from` the playhead when moving.
export function addReturnWith(
  driver: gsap.core.Timeline,
  strength: Strength,
  ret: ConcurrentReturn,
  offset: number,
  from: number,
) {
  const value = { amount: strength.get() };
  const start = offset + ret.start;
  const end = offset + ret.end;
  const progress = end > start ? gsap.utils.clamp(0, 1, (from - start) / (end - start)) : 1;
  const ease = gsap.parseEase(ret.ease);
  const easedStart = ease(progress);
  // On resume, continue the same easing segment instead of restarting its acceleration.
  const remainingEase = (time: number) =>
    (ease(progress + (1 - progress) * time) - easedStart) / (1 - easedStart);
  driver.to(
    value,
    {
      amount: DEFAULT_STRENGTH,
      duration: Math.max(0, end - Math.max(from, start)),
      ease: progress < 1 ? remainingEase : "none",
      onUpdate: () => strength.set(value.amount),
      onComplete: () => strength.set(DEFAULT_STRENGTH),
    },
    Math.max(0, start - from),
  );
}
