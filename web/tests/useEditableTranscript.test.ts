import { describe, expect, it } from "vitest"

import { createHookHarness } from "./helpers/hook-harness"

import { useEditableTranscript } from "@/hooks/useEditableTranscript"

describe("useEditableTranscript", () => {
  it("stores user edits and preserves them across rerenders", () => {
    const harness = createHookHarness(() => useEditableTranscript())
    expect(harness.current.transcript).toBeNull()

    harness.current.onChange("नमस्ते दुनिया")
    harness.render()
    expect(harness.current.transcript).toBe("नमस्ते दुनिया")

    harness.current.onChange("नमस्ते दुनिया!")
    harness.render()
    expect(harness.current.transcript).toBe("नमस्ते दुनिया!")
    harness.unmount()
  })

  it("replaces edits with a new transcription result and clears for a new recording", () => {
    const harness = createHookHarness(() => useEditableTranscript())

    harness.current.onChange("manual edit")
    harness.current.setFromTranscription("transcribed text")
    expect(harness.current.transcript).toBe("transcribed text")

    harness.current.clear()
    harness.render()
    expect(harness.current.transcript).toBeNull()
    harness.unmount()
  })
})
