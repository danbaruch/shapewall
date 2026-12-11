import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Bot, GitCompare, LayoutGrid, MapPin, Play } from 'lucide-react'
import { AgentSetupLine, Badge, Button, Container, GetStarted, LiveDemo, Quickstart, SectionHead, Shot } from '../components/ui.jsx'
import { BeforeAfter, JourneyIllustration } from '../components/illustrations.jsx'
import { Reveal } from '../components/motion.jsx'
import { Faq } from '../components/faq.jsx'
import { FilmOverlay } from '../components/video.jsx'
import { FILMS, MEDIA, clock } from '../videos.js'
import { LAUNCHED } from '../launch.js'
import { DEMO_APP, HERO_FILM, HERO_NOTES } from '../demo.js'
import boardOverview960 from '../assets/shots/board-overview-960.webp'
import boardOverview1440 from '../assets/shots/board-overview-1440.webp'
import boardOverview2048 from '../assets/shots/board-overview-2048.webp'
import liveComment960 from '../assets/shots/live-comment-960.webp'
import liveComment1440 from '../assets/shots/live-comment-1440.webp'
import compare960 from '../assets/shots/compare-comment-960.webp'
import compare1440 from '../assets/shots/compare-comment-1440.webp'
import compare2048 from '../assets/shots/compare-comment-2048.webp'
import liveComment2048 from '../assets/shots/live-comment-2048.webp'

const PREVIEWS = [
  {
    label: 'Whole app',
    icon: LayoutGrid,
    images: [boardOverview960, boardOverview1440, boardOverview2048],
    alt: 'Brackwell screens grouped by feature, with pins showing open instructions.',
    caption: 'See every screen grouped by feature.',
  },
  {
    label: 'Pin a task',
    icon: MapPin,
    images: [liveComment960, liveComment1440, liveComment2048],
    alt: 'A request pinned to the Growth plan button asks the agent to put “14 days free, no card needed” below it.',
    caption: 'Your agent gets the exact button, its selector and a screenshot.',
  },
  {
    label: 'Compare',
    icon: GitCompare,
    images: [compare960, compare1440, compare2048],
    alt: 'The pricing page on staging and production side by side, with changed pixels highlighted in red.',
    caption: 'Spot changes between staging and production.',
  },
]

export default function Home() {
  return (
    <>
      <Hero />
      <Journeys />
      <ReviewChange />
      <FaqSection />
      <FinalCta showSetup />
    </>
  )
}

function Hero() {
  // The narrated tour plays in the hero screenshot's own window (below its title bar), so the page never moves. The
  // screenshot stays the poster and the largest paint; the film loads only after a button is pressed. Every control that
  // starts it is described by the same line: narrated, with English subtitles (the player's captions button turns them on).
  // Which film, and the notes over the screenshot, live in src/demo.js so new media only changes that file.
  const [view, setView] = useState(0)
  const preview = PREVIEWS[view]
  const [small, medium, large] = preview.images
  const [filmPlaying, setFilmPlaying] = useState(false)
  const [filmRequest, setFilmRequest] = useState(0)
  const watchFilm = () => setFilmRequest((n) => n + 1)
  const filmClock = clock(MEDIA[HERO_FILM].duration)
  const filmLabel = `Watch the tour, ${filmClock}, with sound`
  const filmNote = useId()
  return (
    <section className="relative overflow-hidden">
      <div
        className="wall-dots absolute inset-x-0 top-0 h-[560px] [mask-image:linear-gradient(to_bottom,black_40%,transparent)]"
        aria-hidden="true"
      />
      {/* Phone: the headline, then the wall, then the words and buttons, so the product shows on the first screen. From sm up
          the wall follows the buttons. One DOM order (headline, words, wall, notes); only the phone reorders. */}
      <Container className="relative flex flex-col pt-7 pb-8 sm:pt-10">
        <div className="order-1 mx-auto max-w-4xl text-center">
          <p className="inline-flex items-center gap-2 rounded-full border border-line bg-card py-1 pr-3 pl-1 text-[13px] font-medium text-slate shadow-sm shadow-black/[0.03]">
            <Badge>{LAUNCHED ? 'Free & local-first' : 'Private early access'}</Badge>
            No signup
          </p>
          <h1 className="mt-4 text-[clamp(1.8rem,9vw,2.35rem)] leading-[1.04] font-extrabold tracking-[-0.035em] text-balance text-ink sm:text-6xl lg:text-[64px]">
            See your whole app. <span className="block text-wall">Steer your agents from it.</span>
          </h1>
        </div>
        <div className="order-3 mx-auto max-w-3xl text-center sm:order-2">
          <p className="mx-auto mt-5 max-w-2xl text-[17px] leading-7 text-pretty text-slate sm:text-[19px]">
            Shapewall maps desktop and phone screens on one board. Pin a task for your coding agent, then compare the result with the
            original.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <LiveDemo where="hero" variant="primary" label="Try the live demo" />
            <GetStarted where="hero" variant="secondary" />
            <span className="hidden sm:contents">
              <Button
                variant="ghost"
                size="lg"
                onClick={watchFilm}
                data-film-link="desktop"
                aria-label={filmLabel}
                aria-describedby={filmNote}
              >
                <Play className="size-4" aria-hidden="true" /> Watch the tour
                <span className="font-medium text-faint tabular-nums">{filmClock}</span>
              </Button>
            </span>
          </div>
          <button
            type="button"
            onClick={watchFilm}
            data-film-link="phone"
            aria-label={filmLabel}
            aria-describedby={filmNote}
            className="mx-auto mt-4 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[14.5px] font-medium text-slate underline-offset-4 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-wall sm:hidden"
          >
            <Play className="size-3.5" aria-hidden="true" /> Watch the tour
            <span className="text-faint tabular-nums">{filmClock}</span>
          </button>
          <span id={filmNote} className="sr-only">
            Narrated, with English subtitles.
          </span>
        </div>
        <div className="order-2 mx-auto mt-6 w-full max-w-5xl sm:order-3 sm:mt-6">
          <div role="group" aria-label="Product screenshots" className="mx-auto flex w-fit rounded-xl border border-line bg-sunk p-1">
            {PREVIEWS.map(({ label, icon: Icon }, index) => (
              <button
                key={label}
                type="button"
                aria-pressed={view === index}
                disabled={filmPlaying}
                onClick={() => setView(index)}
                className="flex min-h-10 items-center gap-2 rounded-lg px-2 text-[13px] font-semibold text-slate hover:text-ink focus-visible:outline-2 focus-visible:outline-wall disabled:opacity-60 aria-pressed:bg-card aria-pressed:text-wall aria-pressed:shadow-sm sm:px-5 sm:text-sm"
              >
                <Icon className="hidden size-4 sm:block" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          <p aria-live="polite" className="mx-auto mt-3 min-h-10 text-center text-sm leading-5 text-slate sm:min-h-10 lg:min-h-5">
            {preview.caption}
          </p>
          <div className="relative mt-3 sm:mt-7">
            <Shot
              src={medium}
              srcSet={`${small} 960w, ${medium} 1440w, ${large} 2048w`}
              sizes="(min-width: 1100px) 1024px, 100vw"
              width="1440"
              height="900"
              eager
              className={
                view === 0
                  ? 'hero-rise [&_.film-play]:items-end [&_.film-play]:pb-3 sm:[&_.film-play]:pb-8'
                  : 'hero-rise [&_.film-play:not(:focus-visible)]:sr-only'
              }
              alt={preview.alt}
            >
              <FilmOverlay
                id={HERO_FILM}
                title={FILMS[HERO_FILM].name}
                cta="Watch the tour"
                describedBy={filmNote}
                inset="inset-x-0 top-7 bottom-0"
                onActiveChange={setFilmPlaying}
                playRequest={filmRequest}
              />
            </Shot>
            <div
              hidden={filmPlaying || view !== 0}
              className="hero-note absolute -bottom-6 -left-3 hidden w-72 rounded-xl border border-line bg-card p-3.5 shadow-xl shadow-black/10 md:block lg:-left-10"
            >
              <p className="flex items-center gap-2 text-[12px] font-semibold text-wall">
                <Bot className="size-4" aria-hidden="true" /> {HERO_NOTES.resolved.title}
              </p>
              <p className="mt-1.5 text-[13.5px] leading-snug text-ink">{HERO_NOTES.resolved.text}</p>
            </div>
            <div
              hidden={filmPlaying || view !== 0}
              className="hero-note absolute -top-5 -right-3 hidden items-center gap-2 rounded-full border border-line bg-card py-1.5 pr-3.5 pl-2 text-[13px] font-medium text-ink shadow-lg shadow-black/10 md:flex lg:-right-8"
            >
              <span className="grid size-6 place-items-center rounded-full bg-pin text-[11px] font-bold text-night">
                {HERO_NOTES.open.count}
              </span>
              {HERO_NOTES.open.text}
            </div>
          </div>
        </div>
        <div className="order-4 mx-auto mt-5 md:mt-12 max-w-3xl text-center">
          <p className="text-[13.5px] text-pretty text-slate">The live demo opens {DEMO_APP} in your browser.</p>
        </div>
      </Container>
    </section>
  )
}

function ReviewChange() {
  return (
    <section id="features" aria-labelledby="before-after" className="wall-dots-dark py-14 text-white sm:py-20">
      <Container className="grid items-center gap-8 lg:grid-cols-[1fr_1.35fr] lg:gap-16">
        <div>
          <SectionHead dark eyebrow="Before and after" title={<span id="before-after">Did your agent get it right?</span>}>
            Open the original request and check the result where you pinned it. Try switching between the two versions of this pricing page.
          </SectionHead>
          <Link to="/features" className="mt-6 inline-flex items-center gap-2 font-semibold text-wall-bright hover:text-white">
            Explore all features <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
        <div className="min-w-0">
          <BeforeAfter />
        </div>
      </Container>
    </section>
  )
}

function Journeys() {
  return (
    <section className="border-t border-line bg-band py-12 sm:py-16" aria-labelledby="journeys">
      <Container>
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <SectionHead eyebrow="Journeys" title={<span id="journeys">See how your screens connect</span>}>
            Shapewall draws arrows between linked screens. Switch between signed-out and signed-in visitors to trace each path, or select a
            screen to inspect it.
          </SectionHead>
          <Link
            to="/docs/journeys"
            className="inline-flex shrink-0 items-center gap-1.5 text-[15px] font-semibold text-wall hover:text-wall-deep"
          >
            How journeys work <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
        <Reveal className="mt-7">
          <JourneyIllustration />
        </Reveal>
      </Container>
    </section>
  )
}

function FaqSection() {
  return (
    <section className="border-y border-line bg-band py-16" aria-labelledby="faq">
      <Container className="grid gap-12 lg:grid-cols-[1fr_1.6fr] lg:gap-16">
        <div>
          <SectionHead eyebrow="FAQ" title={<span id="faq">Frequently asked questions</span>}>
            Browse the{' '}
            <Link to="/docs/faq" className="font-semibold text-wall hover:text-wall-deep">
              full FAQ
            </Link>
            .
          </SectionHead>
          <p className="mt-4 text-[17px] leading-7 text-slate">
            <Link to="/contact" className="font-semibold text-wall hover:text-wall-deep">
              Contact us
            </Link>
          </p>
        </div>
        <Faq />
      </Container>
    </section>
  )
}

export function FinalCta({ showSetup = false }) {
  return (
    <section className="wall-dots-dark py-20 text-white sm:py-24">
      <Container className="flex flex-col items-center text-center">
        <h2 className="max-w-2xl text-[30px] leading-tight font-bold tracking-[-0.02em] text-balance sm:text-[42px]">
          Put your whole app on the wall.
        </h2>
        <p className="mt-4 max-w-xl text-[17px] leading-7 text-zinc-400">
          {LAUNCHED
            ? 'Four commands in your app\u2019s folder, or try the live demo first.'
            : 'Try the live demo: the wall, the comments and the team console run in your browser.'}
        </p>
        <div className="mt-8 flex w-full flex-col items-center gap-6">
          <Quickstart dark where="footer-cta" />
          {showSetup && LAUNCHED && (
            <div className="text-sm text-zinc-300">
              <p>
                Requires Node.js 22.19 or newer.{' '}
                <Link to="/docs/getting-started#install" className="font-semibold text-wall-bright hover:underline">
                  Install steps
                </Link>
              </p>
              <AgentSetupLine
                where="footer-cta"
                className="mt-2 text-zinc-300 [&_button]:text-wall-bright [&_a]:text-zinc-200 [&_svg]:text-wall-bright [&_button:hover]:text-white [&_a:hover]:text-white"
              />
            </div>
          )}
          <div className="flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
            <GetStarted where="footer-cta" variant="light" />
            <LiveDemo where="footer-cta" variant="ghost-dark" label="Try the live demo" />
          </div>
        </div>
      </Container>
    </section>
  )
}
