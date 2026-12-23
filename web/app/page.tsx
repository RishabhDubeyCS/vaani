
export default function Home() {
  return (
    <main className="min-h-screen bg-[#f5f4ef] px-8 py-10 text-[#191919]">
      <nav className="text-xl font-semibold tracking-tight">
        vaaniAI
      </nav>

      <section className="mt-40 max-w-4xl">
        <h1 className="text-6xl font-medium leading-[1.05] tracking-tight md:text-8xl">
          Speak naturally.
          <br />
          <span className="text-black/40">Stay accountable.</span>
        </h1>

        <p className="mt-10 max-w-lg text-lg leading-8 text-black/55">
          A Hinglish voice-first AI assistant that turns conversations
          into tasks and follows up on what you leave unfinished.
        </p>
      </section>
    </main>
  );
}
