"use client"

import { useEffect, useRef, type HTMLAttributes } from "react"

import { cn } from "@/lib/utils"

/**
 * CustomWaveform — lightweight canvas audio visualiser.
 *
 * Does NOT call getUserMedia(), does NOT create an AudioContext or
 * AnalyserNode. It is purely visual: it receives normalized bar values
 * (0–1) from the parent hook (which owns the single AnalyserNode) and
 * renders them on a canvas. This guarantees one microphone stream,
 * one AudioContext, and no resource conflicts with MediaRecorder.
 */
export interface CustomWaveformProps extends HTMLAttributes<HTMLDivElement> {
  active?: boolean
  /** Normalized bar values (0–1), one per bar. */
  data?: number[]
  barWidth?: number
  barGap?: number
  barRadius?: number
  height?: number | string
  color?: string
}

export const CustomWaveform = ({
  active = false,
  data = [],
  barWidth = 4,
  barGap = 2,
  barRadius = 2,
  height = 32,
  color,
  className,
  ...props
}: CustomWaveformProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const animationRef = useRef<number>(0)

  const heightStyle = typeof height === "number" ? `${height}px` : height

  // Resize observer — keeps canvas resolution matched to display size
  useEffect(() => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return

    const resizeObserver = new ResizeObserver(() => {
      const rect = container.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      canvas.width = rect.width * dpr
      canvas.height = rect.height * dpr
      canvas.style.width = `${rect.width}px`
      canvas.style.height = `${rect.height}px`
      const ctx = canvas.getContext("2d")
      if (ctx) {
        ctx.scale(dpr, dpr)
      }
    })

    resizeObserver.observe(container)
    return () => resizeObserver.disconnect()
  }, [])

  // Animation loop — redraws canvas whenever data changes
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const draw = () => {
      const rect = canvas.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) {
        animationRef.current = requestAnimationFrame(draw)
        return
      }

      ctx.clearRect(0, 0, rect.width, rect.height)

      const barCount = data.length
      if (barCount === 0) {
        // Idle state: dotted centre line
        ctx.strokeStyle = "oklch(0.922 0 0 / 20%)"
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.moveTo(0, rect.height / 2)
        ctx.lineTo(rect.width, rect.height / 2)
        ctx.setLineDash([4, 4])
        ctx.stroke()
        ctx.setLineDash([])
      } else {
        const step = barWidth + barGap
        const totalWidth = barCount * step - barGap
        const startX = Math.max(0, (rect.width - totalWidth) / 2)
        const centerY = rect.height / 2
        const maxBarHeight = rect.height * 0.8
        const barColor = color ?? "currentColor"

        for (let i = 0; i < barCount; i++) {
          const value = Math.max(0.05, data[i] ?? 0.05)
          const barHeight = Math.max(2, value * maxBarHeight)
          const x = startX + i * step
          const y = centerY - barHeight / 2

          ctx.fillStyle = barColor
          ctx.globalAlpha = 0.5 + value * 0.5

          if (barRadius > 0) {
            ctx.beginPath()
            ctx.roundRect(x, y, barWidth, barHeight, barRadius)
            ctx.fill()
          } else {
            ctx.fillRect(x, y, barWidth, barHeight)
          }
        }
        ctx.globalAlpha = 1
      }

      animationRef.current = requestAnimationFrame(draw)
    }

    animationRef.current = requestAnimationFrame(draw)

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current)
        animationRef.current = 0
      }
    }
  }, [data, barWidth, barGap, barRadius, height, color])

  return (
    <div
      ref={containerRef}
      className={cn("relative h-full w-full", className)}
      style={{ height: heightStyle }}
      aria-label={active ? "Live audio waveform" : "Audio waveform idle"}
      role="img"
      {...props}
    >
      <canvas
        ref={canvasRef}
        className="block h-full w-full"
        aria-hidden="true"
      />
    </div>
  )
}
