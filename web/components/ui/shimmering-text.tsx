"use client"

import React, { useEffect, useMemo, useRef, useState } from "react"

import { cn } from "@/lib/utils"

interface ShimmeringTextProps {
  /** Text to display with shimmer effect */
  text: string
  /** Animation duration in seconds */
  duration?: number
  /** Delay before starting animation */
  delay?: number
  /** Whether to repeat the animation */
  repeat?: boolean
  /** Pause duration between repeats in seconds */
  repeatDelay?: number
  /** Custom className */
  className?: string
  /** Whether to start animation when component enters viewport */
  startOnView?: boolean
  /** Whether to animate only once */
  once?: boolean
  /** Margin for in-view detection (rootMargin) */
  inViewMargin?: string
  /** Shimmer spread multiplier */
  spread?: number
  /** Base text color */
  color?: string
  /** Shimmer gradient color */
  shimmerColor?: string
}

const KEYFRAME_NAME = "vaani-shimmering-text"

export function ShimmeringText({
  text,
  duration = 2,
  delay = 0,
  repeat = true,
  repeatDelay = 0.5,
  className,
  startOnView = true,
  once = false,
  inViewMargin,
  spread = 2,
  color,
  shimmerColor,
}: ShimmeringTextProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const [isInView, setIsInView] = useState(
    !startOnView || typeof IntersectionObserver === "undefined",
  )
  const [finished, setFinished] = useState(false)

  useEffect(() => {
    if (!startOnView || typeof IntersectionObserver === "undefined") return
    const element = ref.current
    if (!element) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsInView(true)
          observer.disconnect()
        }
      },
      { rootMargin: inViewMargin },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [startOnView, inViewMargin])

  const dynamicSpread = useMemo(() => text.length * spread, [text, spread])
  const shouldAnimate = (!startOnView || isInView) && !finished

  const totalDuration = duration + repeatDelay
  const animation = shouldAnimate
    ? `${KEYFRAME_NAME} ${totalDuration}s linear ${delay}s ${repeat && !once ? "infinite" : "1"} both`
    : "none"

  return (
    <>
      <style>{`@keyframes ${KEYFRAME_NAME} {
  0% { background-position: 100% center; opacity: 0; }
  15% { opacity: 1; }
  ${Math.round((duration / totalDuration) * 100)}% { background-position: 0% center; opacity: 1; }
  100% { background-position: 0% center; opacity: 1; }
}`}</style>
      <span
        ref={ref}
        onAnimationEnd={() => {
          if (once) setFinished(true)
        }}
        className={cn(
          "relative inline-block bg-[length:250%_100%,auto] bg-clip-text text-transparent",
          "[--base-color:var(--muted-foreground)] [--shimmer-color:var(--foreground)]",
          "[background-repeat:no-repeat,padding-box]",
          "[--shimmer-bg:linear-gradient(90deg,transparent_calc(50%-var(--spread)),var(--shimmer-color),transparent_calc(50%+var(--spread)))]",
          "dark:[--base-color:var(--muted-foreground)] dark:[--shimmer-color:var(--foreground)]",
          className,
        )}
        style={
          {
            "--spread": `${dynamicSpread}px`,
            ...(color && { "--base-color": color }),
            ...(shimmerColor && { "--shimmer-color": shimmerColor }),
            backgroundImage: `var(--shimmer-bg), linear-gradient(var(--base-color), var(--base-color))`,
            animation,
          } as React.CSSProperties
        }
      >
        {text}
      </span>
    </>
  )
}
