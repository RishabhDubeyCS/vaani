import React from "react"

type ReactInternals = {
  __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
    H: unknown
  }
}

interface EffectRecord {
  deps: unknown[] | undefined
  cleanup?: () => void
}

interface HookDispatcher {
  useState<S>(initial: S | (() => S)): readonly [S, (next: S | ((prev: S) => S)) => void]
  useRef<S>(initial: S): { current: S }
  useCallback<F extends (...args: never[]) => unknown>(
    fn: F,
    deps: unknown[],
  ): F
  useEffect(fn: () => void | (() => void), deps?: unknown[]): void
}

/**
 * Minimal hook runner for Node-based Vitest suites (no jsdom/test-renderer
 * dependency). Implements useState/useRef/useCallback/useEffect with render
 * slot ordering and effect cleanup, sufficient to exercise hook lifecycles.
 */
export function createHookHarness<T>(hook: () => T) {
  const internals = React as unknown as ReactInternals
  const previousDispatcher =
    internals.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.H
  const slots: unknown[] = []
  const effects: EffectRecord[] = []
  let slotIndex = 0
  let effectIndex = 0
  let mounted = true
  let current: T

  const dispatcher: HookDispatcher = {
    useState<S>(initial: S | (() => S)) {
      const idx = slotIndex++
      if (!(idx in slots)) {
        slots[idx] =
          typeof initial === "function" ? (initial as () => S)() : initial
      }
      const setState = (next: S | ((prev: S) => S)) => {
        const prev = slots[idx] as S
        const resolved =
          typeof next === "function" ? (next as (p: S) => S)(prev) : next
        if (!Object.is(prev, resolved)) {
          slots[idx] = resolved
          if (mounted) render()
        }
      }
      return [slots[idx] as S, setState] as const
    },
    useRef<S>(initial: S) {
      const idx = slotIndex++
      if (!(idx in slots)) {
        slots[idx] = { current: initial }
      }
      return slots[idx] as { current: S }
    },
    useCallback<F extends (...args: never[]) => unknown>(
      fn: F,
      deps: unknown[],
    ) {
      const idx = slotIndex++
      const prev = slots[idx] as { fn: F; deps: unknown[] } | undefined
      if (
        prev &&
        prev.deps.length === deps.length &&
        prev.deps.every((dep, i) => Object.is(dep, deps[i]))
      ) {
        return prev.fn
      }
      slots[idx] = { fn, deps }
      return fn
    },
    useEffect(fn, deps) {
      const idx = effectIndex++
      const prev = effects[idx]
      const depsChanged =
        !prev ||
        !deps ||
        !prev.deps ||
        deps.length !== prev.deps.length ||
        deps.some((dep, i) => !Object.is(dep, prev.deps![i]))
      if (depsChanged) {
        prev?.cleanup?.()
        const cleanup = fn()
        effects[idx] = {
          deps,
          cleanup: typeof cleanup === "function" ? cleanup : undefined,
        }
      }
    },
  }

  function render() {
    slotIndex = 0
    effectIndex = 0
    internals.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.H =
      dispatcher
    current = hook()
  }

  render()

  return {
    get current(): T {
      return current
    },
    render,
    unmount() {
      mounted = false
      for (const effect of effects) {
        effect.cleanup?.()
      }
      effects.length = 0
      internals.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.H =
        previousDispatcher
    },
  }
}
