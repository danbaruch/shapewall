import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Bot, GitCompare, LayoutGrid, MapPin, Play, Users } from 'lucide-react'
import { AgentSetupLine, Badge, Button, Container, GetStarted, LiveDemo, Quickstart, SectionHead, Shot } from '../components/ui.jsx'
import { BeforeAfter, CaptureIllustration, JourneyIllustration } from '../components/illustrations.jsx'
import { AgentTerminal } from '../components/terminal.jsx'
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
      <AgentLoop />
      <FeatureGrid />
      <OpenSourceSection />
      <FaqSection />
      <FinalCta />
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
        <div className="order-4 mx-auto mt-14 max-w-3xl text-center">
          <p className="text-[13.5px] text-pretty text-slate">
            Try the board with {DEMO_APP} in your browser, or capture your own app locally.
          </p>
          <div className="mt-6 flex flex-col items-center gap-2">
            <Quickstart where="hero" />
            {LAUNCHED ? (
              <>
                <p className="text-[13px] text-faint">
                  Needs Node.js 22.19 or newer.{' '}
                  <Link to="/docs/getting-started#install" className="font-medium text-wall hover:text-wall-deep">
                    Install steps
                  </Link>
                </p>
                <AgentSetupLine where="hero" className="mt-1" />
              </>
            ) : null}
          </div>
        </div>
      </Container>
    </section>
  )
}

function FeatureGrid() {
  return (
    <section aria-labelledby="features" className="border-y border-line bg-band py-14 sm:py-20">
      <Container>
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <SectionHead eyebrow="Features" title={<span id="features">Check the change in context</span>} />
          <Link to="/features" className="inline-flex items-center gap-2 font-semibold text-wall">
            Explore all features <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
        <div className="grid gap-5 lg:grid-cols-5">
          <article className="rounded-2xl border border-line bg-card p-4 sm:p-7 lg:col-span-3">
            <h3 id="before-after" className="text-xl font-bold tracking-tight text-ink">
              Did the agent get it right?
            </h3>
            <p className="mb-5 mt-2 text-slate">Switch between the original pricing page and the agent’s revision.</p>
            <BeforeAfter />
          </article>
          <article className="flex flex-col justify-between rounded-2xl border border-line bg-card p-5 sm:p-7 lg:col-span-2">
            <div>
              <h3 className="text-xl font-bold tracking-tight text-ink">Check desktop and phone together</h3>
              <p className="mt-2 text-slate">See the same page at each screen width you capture.</p>
            </div>
            <div className="mx-auto my-5 w-full max-w-sm">
              <CaptureIllustration />
            </div>
            <Link to="/features#capture" className="inline-flex items-center gap-2 font-semibold text-wall">
              Explore capture <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </article>
          <article className="rounded-2xl border border-line bg-card p-5 sm:p-7 lg:col-span-2">
            <div className="mb-5 flex items-center gap-3">
              <Users className="size-6 text-wall" aria-hidden="true" />
              <Badge tone="amber">Beta</Badge>
            </div>
            <h3 id="teams" className="text-xl font-bold tracking-tight text-ink">
              Bring your team onto the board
            </h3>
            <p className="mt-2 text-slate">
              Share a view with an expiring link or invite teammates to work together on a server you control.
            </p>
            <Link to="/features#teams" className="mt-5 inline-flex items-center gap-2 font-semibold text-wall">
              See team controls <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </article>
          <Link
            to="/features#compare"
            className="group wall-dots-dark grid items-center gap-4 overflow-hidden rounded-2xl p-5 text-white sm:grid-cols-2 sm:p-7 lg:col-span-3"
          >
            <div>
              <h3 className="text-xl font-bold tracking-tight">Compare staging with production</h3>
              <p className="mt-2 text-zinc-300">Spot differences in red and pin a task to either version.</p>
              <span className="mt-5 inline-flex items-center gap-2 font-semibold text-wall-bright">
                See comparison <ArrowRight className="size-4" aria-hidden="true" />
              </span>
            </div>
            <img
              loading="lazy"
              width="960"
              height="600"
              src={compare960}
              alt="Two versions of the pricing page"
              className="rounded-lg motion-safe:transition-transform motion-safe:group-hover:scale-105"
            />
          </Link>
        </div>
      </Container>
    </section>
  )
}

function AgentLoop() {
  return (
    <section className="wall-dots-dark py-16 text-white sm:py-16" aria-labelledby="loop">
      <Container className="grid items-center gap-12 lg:grid-cols-[1fr_1.15fr] lg:gap-16">
        <div>
          <SectionHead dark eyebrow="Coding agents" title={<span id="loop">Point to the button. Your agent gets the details.</span>}>
            Pin a request and Shapewall sends the screen, selector, text and screenshot to your agent. See what Claude Code, Codex or
            another agent receives.
          </SectionHead>
          <div className="mt-10 flex flex-wrap gap-3">
            <Button to="/docs/agents" variant="light">
              Read the agents guide <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
        <Reveal className="min-w-0">
          <AgentTerminal />
        </Reveal>
      </Container>
    </section>
  )
}

function Journeys() {
  return (
    <section className="py-16" aria-labelledby="journeys">
      <Container>
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <SectionHead eyebrow="Journeys" title={<span id="journeys">Walk through a signup flow</span>}>
            Shapewall follows links between screens. Select a step to inspect it in this Lumen Notes example.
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

function OpenSourceSection() {
  return (
    <section aria-labelledby="open-source" className="py-12 sm:py-16">
      <Container className="grid items-center gap-6 lg:grid-cols-2">
        <SectionHead eyebrow="Local by default" title={<span id="open-source">Your screens stay on machines you control</span>} />
        <div>
          <p className="leading-7 text-slate">
            Captures, comments and journeys stay in your project or on your own team server. Start locally without an account.
          </p>
          <Link to="/open-source" className="mt-4 inline-flex items-center gap-2 font-semibold text-wall">
            Licenses and self-hosting <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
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
            More in the{' '}
            <Link to="/docs/faq" className="font-semibold text-wall hover:text-wall-deep">
              docs FAQ
            </Link>
            .
          </SectionHead>
          <p className="mt-4 text-[17px] leading-7 text-slate">
            <Link to="/contact" className="font-semibold text-wall hover:text-wall-deep">
              Questions or feature requests? Contact us
            </Link>
          </p>
        </div>
        <Faq />
      </Container>
    </section>
  )
}

export function FinalCta() {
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
          <div className="flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
            <GetStarted where="footer-cta" variant="light" />
            <LiveDemo where="footer-cta" variant="ghost-dark" label="Try the live demo" />
          </div>
        </div>
      </Container>
    </section>
  )
}
