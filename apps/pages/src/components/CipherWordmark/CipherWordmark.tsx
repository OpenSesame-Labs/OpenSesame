import {
  type ReactElement,
  forwardRef,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useArtworkReady } from "../../lib/use-artwork-ready.js";
import type { DecryptRun } from "./cipher.js";
import { DISPLAY_WORD } from "./cipher.js";
import type { Layout } from "./particles.js";
import { WORDMARK_WIDTH_EM } from "./particles-model.js";
import { useCipherBoot } from "./use-cipher-boot.js";
import { useCipherLifecycle } from "./use-cipher-lifecycle.js";
import { prefersReducedMotion, useCipherPaint } from "./use-cipher-paint.js";

export type CipherWordmarkProps = {
  text?: string;
  lightweight?: boolean;
  /** Em height for plate layout; when unset, derived from computed font-size. */
  size?: number;
  animateOnMount?: boolean;
  replay?: boolean;
  showCursor?: boolean;
  /** When set, overrides `prefers-reduced-motion`. */
  reducedMotion?: boolean;
  /**
   * Arrive settled: no decrypt. The field still shimmers for as long as it is
   * on screen; only reduced motion holds it still.
   */
  static?: boolean;
  className?: string;
  onSettled?: () => void;
  /** Draw the mark at plate height inside the canvas. */
  includeMark?: boolean;
};

export type CipherWordmarkHandle = {
  replay: () => void;
};

function motionDisabled(reducedMotion: boolean | undefined): boolean {
  if (reducedMotion === true) return true;
  return reducedMotion === undefined && prefersReducedMotion();
}

function rootClass(settled: boolean, className: string | undefined): string {
  const classes = ["cipher-wordmark"];
  if (settled) classes.push("cipher-wordmark--settled");
  if (className) classes.push(className);
  return classes.join(" ");
}

/**
 * The name punched out of eleven plates on a canvas (lock-v5): a field of
 * ink particles at every size, 16px em the floor (`particles-model.ts`).
 * Every cell starts as hex
 * cipher; a cursor walks them left to right and locks one letter at a time.
 * Decorative: the parent carries the accessible name.
 */
const PaintedWordmark = forwardRef<CipherWordmarkHandle, CipherWordmarkProps>(
  function CipherWordmark(props, ref): ReactElement {
    const {
      text = DISPLAY_WORD,
      size,
      animateOnMount: animateProp = true,
      replay: replayProp = false,
      showCursor = true,
      reducedMotion,
      static: staticSnapshot = false,
      className,
      onSettled,
      includeMark = true,
    } = props;
    const rootRef = useRef<HTMLElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const layoutRef = useRef<Layout | null>(null);
    const runsRef = useRef<DecryptRun[]>([]);
    const rafRef = useRef<number>(0);
    const settledRef = useRef(false);
    const visibleRef = useRef(true);
    const animateOnMount = animateProp && !staticSnapshot;
    const [settled, setSettled] = useState(() => !animateOnMount);
    const motionOff = motionDisabled(reducedMotion);
    const { startRun, settleRun, resize, paint, scheduleFrame } =
      useCipherPaint(
        {
          rootRef,
          canvasRef,
          layoutRef,
          runsRef,
          settledRef,
          visibleRef,
          rafRef,
        },
        {
          text,
          size,
          includeMark,
          showCursor,
          motionOff,
          onSettled,
          setSettled,
        },
      );

    useImperativeHandle(
      ref,
      () => ({
        replay: () => {
          startRun();
          scheduleFrame();
        },
      }),
      [startRun, scheduleFrame],
    );

    useCipherBoot({
      motionOff,
      animateOnMount,
      replayProp,
      startRun,
      settleRun,
      resize,
      paint,
      scheduleFrame,
    });
    useCipherLifecycle({
      rootRef,
      canvasRef,
      visibleRef,
      rafRef,
      resize,
      paint,
      scheduleFrame,
    });

    return (
      <span
        ref={rootRef}
        className={rootClass(settled, className)}
        aria-hidden="true"
      >
        <canvas ref={canvasRef} className="cipher-wordmark__canvas" />
      </span>
    );
  },
);

export const CipherWordmark = forwardRef<
  CipherWordmarkHandle,
  CipherWordmarkProps
>(function CipherWordmark(props, ref) {
  const ready = useArtworkReady();
  if (
    (!ready || props.lightweight) &&
    props.includeMark !== false &&
    (props.text ?? DISPLAY_WORD) === DISPLAY_WORD
  ) {
    return (
      <ReloadMark
        size={props.size}
        className={rootClass(true, props.className)}
      />
    );
  }
  return <PaintedWordmark {...props} ref={ref} />;
});

/** The shell's dot pattern at the canvas footprint while the form mounts. */
function ReloadMark({
  size,
  className,
}: {
  size: number | undefined;
  className: string;
}) {
  const id = useId();
  const em = size === undefined ? "1em" : `${size}px`;
  return (
    <span aria-hidden="true" className={className} style={{ fontSize: em }}>
      <svg
        viewBox="0 0 778 100"
        width={`${WORDMARK_WIDTH_EM}em`}
        height="1em"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2.2" r="2.1" fill="currentColor" opacity=".68" />
            <rect
              x="4.8"
              y="4.8"
              width="3"
              height="3"
              fill="currentColor"
              opacity=".5"
            />
          </pattern>
          <mask id={`${id}-letters`}>
            <rect x="108" y="6" width="666" height="87" fill="white" />
            <text
              x="108"
              y="76"
              fill="black"
              fontFamily="OS Logo, monospace"
              fontSize="78"
              fontWeight="800"
              textLength="666"
              lengthAdjust="spacingAndGlyphs"
            >
              {DISPLAY_WORD}
            </text>
          </mask>
        </defs>
        <path fill="currentColor" d="M4 6h61v87H4zM79 6h12v87H79z" />
        <rect
          x="108"
          y="6"
          width="666"
          height="87"
          fill={`url(#${id})`}
          mask={`url(#${id}-letters)`}
        />
      </svg>
    </span>
  );
}
