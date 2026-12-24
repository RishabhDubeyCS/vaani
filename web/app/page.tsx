
import Link from "next/link";

export default function Home() {
  return (
    <main className="min-h-screen bg-[#f5f4ef] px-8 py-10 text-[#191919]">
      <nav className="flex items-center justify-between">
        <span className="text-xl font-semibold tracking-tight">vaaniAI</span>
        <span className="flex items-center gap-5 text-sm font-medium">
          <Link href="/sign-in" className="text-black/60 hover:text-black">
            Sign in
          </Link>
          <Link
            href="/dashboard"
            className="rounded-full bg-[#191919] px-4 py-2 text-white"
          >
            Open dashboard
          </Link>
        </span>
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
