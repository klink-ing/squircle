import gsap from "gsap";
import { checkpointAtTime, type createTourTimeline } from "./timeline";
import {
  addReturnWith,
  createStrength,
  isAtDefault,
  resetStrength,
  returnBefore,
  type Strength,
} from "./strength";

export interface PlaybackState {
  destination: number;
  moving: boolean;
}

// Interaction policy only. Native tweenTo/seek own timing, interpolation and exact stops.
export function createPlayback(
  tour: ReturnType<typeof createTourTimeline>,
  publish: () => void,
  onChange: (state: PlaybackState) => void,
  onSettled: () => void,
  strength: Strength = createStrength(),
) {
  const { timeline, checkpoints } = tour;
  let destination = 0;
  let moving = false;
  let reduced = false;
  let driver: gsap.core.Tween | gsap.core.Timeline | undefined;
  let movingStrength = false;
  let pendingNext: (() => void) | undefined;
  const notify = () => onChange({ destination, moving });
  const cancel = () => {
    driver?.kill();
    driver = undefined;
    movingStrength = false;
    pendingNext = undefined;
    timeline.pause();
  };
  const settle = (focus: boolean) => {
    moving = false;
    publish();
    notify();
    if (focus) onSettled();
  };
  const seekStop = (index: number, focus = true) => {
    cancel();
    destination = index;
    timeline.seek(checkpoints[index]!.id);
    settle(focus);
  };
  const move = (index: number) => {
    cancel();
    destination = index;
    const stop = checkpoints[index]!;
    const from = timeline.time();
    const concurrent =
      stop.strengthReturn !== undefined && from < stop.time && !isAtDefault(strength);
    if (reduced) {
      if (concurrent) resetStrength(strength);
      seekStop(index);
      return;
    }
    moving = true; // Synchronous guard: rapid activation cannot skip a reading stop.
    notify();
    const playhead = timeline.tweenTo(stop.id, { ease: "none" });
    if (concurrent) {
      movingStrength = true;
      // One native timeline owns both motions, so cancellation and pause/resume stay atomic.
      driver = gsap.timeline({ onComplete: () => settle(true) });
      driver.add(playhead, 0);
      addReturnWith(driver, strength, stop.strengthReturn!, stop.start, from);
    } else {
      driver = playhead;
      driver.eventCallback("onComplete", () => settle(true));
    }
  };
  const returnStrength = (advance: () => void, index: number) => {
    cancel();
    destination = index;
    if (reduced || isAtDefault(strength)) {
      resetStrength(strength);
      advance();
      return;
    }
    moving = true;
    pendingNext = advance;
    notify();
    // Keep the slide's playhead still until the live input has returned to the default.
    driver = returnBefore(strength, () => {
      pendingNext = undefined;
      advance();
    });
  };
  return {
    start(reducedMotion: boolean) {
      reduced = reducedMotion;
      move(0);
    },
    next(onExplore?: () => void) {
      if (moving) return;
      // After an author scrub, settle this scene before continuing.
      const unfinished = timeline.time() < checkpoints[destination]!.time - 0.001;
      const explore = !unfinished && destination === checkpoints.length - 1;
      const index = unfinished || explore ? destination : destination + 1;
      if (!explore && checkpoints[index]!.strengthReturn) {
        move(index);
        return;
      }
      returnStrength(() => {
        if (explore) {
          settle(false);
          onExplore?.();
        } else move(index);
      }, index);
    },
    back() {
      // tweenTo drives the same authored timeline backward, including text and geometry.
      move(Math.max(0, destination - 1));
    },
    setReducedMotion(value: boolean) {
      reduced = value;
      if (reduced && moving) {
        if (movingStrength) resetStrength(strength);
        if (pendingNext) returnStrength(pendingNext, destination);
        else seekStop(destination);
      }
    },
    seek(time: number) {
      cancel();
      timeline.seek(Math.max(0, Math.min(timeline.duration(), time)));
      destination = checkpointAtTime(timeline.time(), checkpoints);
      settle(false); // Scrubbing must keep focus on the transport input.
    },
    checkpoint(index: number) {
      seekStop(index, false);
    },
    pause() {
      const advance = pendingNext;
      cancel();
      pendingNext = advance;
      settle(false);
    },
    resume() {
      if (!moving) {
        if (pendingNext) returnStrength(pendingNext, destination);
        else move(destination);
      }
    },
    dispose: cancel,
  };
}
