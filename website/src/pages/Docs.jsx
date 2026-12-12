import { AgentTerminal } from '../components/terminal.jsx'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Bot, ChevronDown, FileText, Pencil, PlayCircle, Search } from 'lucide-react'
import { AgentSetupPrompt, Container, cx } from '../components/ui.jsx'
import { track } from '../analytics.js'
import { DOCS, DOC_GROUPS, GITHUB_URL } from '../routes.js'
import { LAUNCHED } from '../launch.js'
import { hashId, routerHref } from '../links.js'
import { FilmFrame } from '../components/video.jsx'
import { FILMS, MEDIA, clock } from '../videos.js'

import { loadDoc, loadSearchIndex, loadedDoc } from '../docs-content.js'

function DocsSearch({ onPick }) {
  const resultsId = useId()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const counted = useRef(false)
  const navigate = useNavigate()
  // The index loads the first time the box gets focus or a keystroke (src/docs-content.js), not with every page.
  const [index, setIndex] = useState(null)
  const wantIndex = () => {
    if (!index) loadSearchIndex().then(setIndex, () => {})
  }
  const results = useMemo(() => {
    if (!index) return []
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return []
    const scored = []
    for (const entry of index) {
      if (!words.every((word) => entry.haystack.includes(word))) continue
      const label = entry.label.toLowerCase()
      const score = (words.every((word) => label.includes(word)) ? 2 : 0) + (entry.id ? 0 : 1)
      scored.push({ entry, score })
    }
    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((item) => item.entry)
  }, [query, index])
  const go = (entry) => {
    navigate(entry.doc.path + (entry.id ? `#${entry.id}` : ''))
    setQuery('')
    onPick?.()
  }
  return (
    <div className="relative">
      <label className="relative block">
        <span className="sr-only">Search the docs</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
        <input
          type="search"
          value={query}
          placeholder="Search the docs"
          autoComplete="off"
          spellCheck="false"
          role="combobox"
          aria-expanded={Boolean(query.trim())}
          aria-controls={query.trim() ? resultsId : undefined}
          aria-activedescendant={results[active] ? `${resultsId}-${active}` : undefined}
          aria-autocomplete="list"
          onFocus={wantIndex}
          onChange={(event) => {
            wantIndex()
            setQuery(event.target.value)
            setActive(0)
            if (!counted.current && event.target.value.trim()) {
              counted.current = true
              track('docs-search')
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              setActive((value) => Math.min(results.length - 1, value + 1))
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setActive((value) => Math.max(0, value - 1))
            } else if (event.key === 'Enter' && results[active]) {
              event.preventDefault()
              go(results[active])
            } else if (event.key === 'Escape') {
              setQuery('')
            }
          }}
          className="h-10 w-full rounded-xl border border-line bg-card pr-3 pl-9 text-[14.5px] text-ink placeholder:text-faint focus:border-wall focus:outline-none"
        />
      </label>
      {query.trim() ? (
        <ul
          id={resultsId}
          role="listbox"
          className="absolute inset-x-0 top-12 z-20 max-h-80 overflow-auto rounded-xl border border-line bg-card p-1.5 shadow-xl shadow-black/10"
        >
          {!index ? (
            <li className="px-3 py-2 text-[14px] text-slate">Searching...</li>
          ) : results.length ? (
            results.map((entry, position) => (
              <li key={entry.doc.path + (entry.id || '')} id={`${resultsId}-${position}`} role="option" aria-selected={position === active}>
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseEnter={() => setActive(position)}
                  onClick={() => go(entry)}
                  className={cx('block w-full rounded-lg px-3 py-2 text-left', position === active && 'bg-wall-wash')}
                >
                  <span className="block text-[14px] font-medium text-ink">{entry.label}</span>
                  {entry.id ? <span className="block text-[12.5px] text-faint">{entry.doc.nav}</span> : null}
                </button>
              </li>
            ))
          ) : (
            <li className="px-3 py-2 text-[14px] text-slate">No matches. Try another word.</li>
          )}
        </ul>
      ) : null}
    </div>
  )
}

function Sidebar({ onPick }) {
  return (
    <nav aria-label="Docs" className="space-y-7">
      {DOC_GROUPS.map((group) => (
        <div key={group.title}>
          <h2 className="px-3 text-[12px] font-semibold tracking-wide text-faint uppercase">{group.title}</h2>
          <ul className="mt-2 space-y-0.5">
            {group.docs.map((doc) => (
              <li key={doc.path}>
                <NavLink
                  to={doc.path}
                  end
                  onClick={onPick}
                  onMouseEnter={() => loadDoc(doc).catch(() => {})}
                  onFocus={() => loadDoc(doc).catch(() => {})}
                  className={({ isActive }) =>
                    cx(
                      'block rounded-lg px-3 py-1.5 text-[14.5px] transition-colors',
                      isActive ? 'bg-wall-wash font-semibold text-wall-deep' : 'text-slate hover:bg-ink/[0.04] hover:text-ink',
                    )
                  }
                >
                  {doc.nav}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div>
        <h2 className="px-3 text-[12px] font-semibold tracking-wide text-faint uppercase">Releases</h2>
        <ul className="mt-2 space-y-0.5">
          <li>
            <Link
              to="/changelog"
              onClick={onPick}
              className="block rounded-lg px-3 py-1.5 text-[14.5px] text-slate transition-colors hover:bg-ink/[0.04] hover:text-ink"
            >
              Changelog
            </Link>
          </li>
        </ul>
      </div>
    </nav>
  )
}

export function DocsLayout() {
  const [open, setOpen] = useState(false)
  const location = useLocation()
  const current = DOCS.find((doc) => doc.path === location.pathname.replace(/\/+$/, ''))
  useEffect(() => setOpen(false), [location.pathname])
  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => event.key === 'Escape' && setOpen(false)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <Container className="max-w-7xl lg:grid lg:grid-cols-[230px_minmax(0,1fr)] lg:gap-10 xl:grid-cols-[230px_minmax(0,1fr)_200px]">
      <aside className="hidden lg:block" aria-label="Docs navigation">
        <div className="sticky top-16 max-h-[calc(100dvh-4rem)] space-y-7 overflow-y-auto pb-10 pr-2 docs-scroll scroll-pt-24">
          <div className="sticky top-0 z-10 bg-paper pt-9 pb-2">
            <DocsSearch />
          </div>
          <Sidebar />
        </div>
      </aside>
      {open ? (
        <button
          type="button"
          aria-label="Close docs menu"
          tabIndex={-1}
          onClick={() => setOpen(false)}
          className="fixed inset-x-0 top-16 bottom-0 z-20 bg-black/40 backdrop-blur-[2px] lg:hidden"
        />
      ) : null}
      <div className="sticky top-16 z-30 -mx-5 border-b border-line bg-paper/95 px-5 py-3 backdrop-blur sm:-mx-8 sm:px-8 lg:hidden">
        <DocsSearch onPick={() => setOpen(false)} />
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls="docs-mobile-nav"
          className="mt-2 flex w-full items-center justify-between rounded-xl px-1 py-1.5 text-[14.5px] font-semibold text-ink"
        >
          <span>
            <span className="font-normal text-faint">Docs / </span>
            {current?.nav || 'Menu'}
          </span>
          <ChevronDown className={cx('size-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
        </button>
        <div
          id="docs-mobile-nav"
          hidden={!open}
          className="docs-scroll absolute inset-x-0 top-full max-h-[min(65dvh,calc(100dvh-11rem))] overflow-y-auto border-b border-line bg-paper px-5 pt-3 pb-4 shadow-2xl shadow-black/20 sm:px-8"
        >
          <Sidebar onPick={() => setOpen(false)} />
        </div>
      </div>
      <Outlet />
    </Container>
  )
}

// Keep scroll updates local to the outline, away from the rendered Markdown.
function Outline({ headings }) {
  const [active, setActive] = useState(null)
  useEffect(() => {
    const nodes = headings.map(({ id }) => document.getElementById(id)).filter(Boolean)
    const update = () => {
      const current = nodes.findLast((node) => node.getBoundingClientRect().top <= 180) ?? nodes[0]
      setActive(current?.id ?? null)
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    const observer = new ResizeObserver(update)
    observer.observe(document.body)
    return () => {
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      observer.disconnect()
    }
  }, [headings])
  return (
    <ul className="mt-3 space-y-1 border-l border-line">
      {headings.map((heading) => (
        <li key={heading.id}>
          <a
            href={'#' + heading.id}
            aria-current={active === heading.id ? 'location' : undefined}
            className="-ml-px block border-l-2 border-transparent py-1 pl-3 text-[13.5px] leading-5 text-slate hover:text-ink aria-[current=location]:border-wall aria-[current=location]:font-semibold aria-[current=location]:text-wall"
          >
            {heading.text}
          </a>
        </li>
      ))}
    </ul>
  )
}

// Add a control only when JavaScript can service it. Copy the source verbatim.
function useCodeCopy(article, md) {
  useEffect(() => {
    if (!md) return
    const cleanups = []
    for (const block of article.current.querySelectorAll('.code[data-label]')) {
      const code = block.querySelector('pre code')
      if (!code) continue
      const button = document.createElement('button')
      button.type = 'button'
      button.className =
        'absolute top-0 right-1 rounded-md px-3 py-1 font-sans text-xs font-semibold leading-6 text-zinc-200 hover:bg-white/10 focus-visible:outline-wall-bright'
      button.textContent = 'Copy'
      button.setAttribute('aria-live', 'polite')
      let timer
      button.onclick = async () => {
        clearTimeout(timer)
        button.disabled = true
        try {
          await navigator.clipboard.writeText(code.textContent)
          button.textContent = 'Copied'
        } catch {
          button.textContent = 'Copy manually'
        }
        if (!button.isConnected) return
        button.disabled = false
        timer = setTimeout(() => {
          button.textContent = 'Copy'
        }, 2200)
      }
      block.append(button)
      cleanups.push(() => {
        clearTimeout(timer)
        button.remove()
      })
    }
    return () => cleanups.forEach((remove) => remove())
  }, [article, md])
}

function GuideOptions({ doc }) {
  const agent = LAUNCHED && (doc.path === '/docs' || doc.path === '/docs/getting-started')
  if (!agent && !doc.video) return null
  const summary =
    'flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold text-ink hover:bg-wall-wash [&::-webkit-details-marker]:hidden'
  return (
    <div className="mt-6 max-w-3xl divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
      {agent && (
        <details name="guide" className="group">
          <summary className={summary}>
            <Bot className="size-4 text-wall" aria-hidden="true" />
            Set up with a coding agent
            <ChevronDown className="ml-auto size-4 group-open:rotate-180" aria-hidden="true" />
          </summary>
          <AgentSetupPrompt
            where={doc.path === '/docs' ? 'docs-intro' : 'getting-started'}
            className="rounded-none border-0 pt-2 shadow-none [&_p:first-child]:hidden"
          />
        </details>
      )}
      {doc.video && (
        <details
          name="guide"
          className="group"
          onToggle={(event) => {
            if (!event.currentTarget.open) event.currentTarget.querySelector('video')?.pause()
          }}
        >
          <summary className={summary}>
            <PlayCircle className="size-4 shrink-0 text-wall" aria-hidden="true" />
            {FILMS[doc.video].cta || 'Watch the walkthrough'}
            <span className="text-xs font-medium text-slate">{clock(MEDIA[doc.video].duration)}</span>
            <ChevronDown className="ml-auto size-4 shrink-0 group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="p-3 pt-1" data-doc-video={doc.video}>
            {['docs-quickstart', 'docs-agent-loop'].includes(doc.video) && (
              <p className="mb-3 text-sm text-slate">
                Before following the branch workflow in this video, enable <strong>Work on a branch</strong> in project agent settings.
                Local fixes edit your current checkout by default.
              </p>
            )}
            <FilmFrame
              id={doc.video}
              title={FILMS[doc.video].name}
              cta={FILMS[doc.video].cta || 'Watch the walkthrough'}
              sizes="(min-width: 1024px) 768px, 100vw"
              alt=""
            />
            <p className="mt-3 text-sm text-slate">
              {MEDIA[doc.video].audio ? 'Narrated, with English subtitles.' : 'Silent walkthrough.'}
            </p>
          </div>
        </details>
      )}
    </div>
  )
}

export function DocPage({ doc }) {
  // The page's content is a chunk of its own (src/docs-content.js). Prerendered and hydrated pages have it already; a page
  // reached by a link shows its header at once and the content when the chunk arrives.
  const [, setLoaded] = useState(0)
  const md = loadedDoc(doc)
  const location = useLocation()
  useEffect(() => {
    if (loadedDoc(doc)) return undefined
    let live = true
    loadDoc(doc).then(
      () => live && setLoaded((n) => n + 1),
      () => {},
    )
    return () => {
      live = false
    }
  }, [doc])
  // A link to a heading on a page that was still loading: scroll there once the content is in.
  const scrolledFor = useRef(null)
  useEffect(() => {
    if (!md || scrolledFor.current === doc.path) return
    scrolledFor.current = doc.path
    const id = hashId(location.hash)
    if (id) document.getElementById(id)?.scrollIntoView()
  }, [md, doc.path, location.hash])
  const navigate = useNavigate()
  const article = useRef(null)
  const position = DOCS.findIndex((item) => item.path === doc.path)
  const prev = DOCS[position - 1]
  const next = DOCS[position + 1]
  // Links inside the markdown are plain <a>: route the internal ones without a full page load.
  useEffect(() => {
    const node = article.current
    if (!node) return
    const onClick = (event) => {
      const link = event.target.closest('a')
      if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      // Only this site's own pages: the live demo (/demo/) and files load as themselves (src/links.js).
      const href = routerHref(link.getAttribute('href'))
      if (!href || link.hasAttribute('download')) return
      event.preventDefault()
      navigate(href)
    }
    node.addEventListener('click', onClick)
    return () => node.removeEventListener('click', onClick)
  }, [navigate, md])
  useCodeCopy(article, md)
  const toc = useMemo(() => md?.headings.filter((heading) => heading.depth === 2) ?? [], [md])
  return (
    <>
      <article className="min-w-0 py-6 lg:py-9">
        <p className="hidden text-[13px] font-semibold tracking-wide text-wall uppercase lg:block">{doc.group}</p>
        <h1 className="mt-2 text-[32px] leading-tight font-extrabold tracking-[-0.025em] text-ink sm:text-[40px]">
          {doc.path === '/docs' ? 'Shapewall docs' : doc.nav}
        </h1>
        <p className="mt-3 max-w-2xl text-base leading-6 text-slate sm:text-[17px] sm:leading-7">{doc.description}</p>
        <GuideOptions key={doc.path} doc={doc} />
        {md ? (
          <div ref={article} className="prose-docs mt-8 max-w-3xl" dangerouslySetInnerHTML={{ __html: md.html }} />
        ) : (
          <div ref={article} className="mt-8 min-h-[60vh] max-w-3xl" aria-busy="true" />
        )}
        {doc.path === '/docs/agents' && (
          <section className="mt-10 max-w-3xl" aria-labelledby="agent-example">
            <h2 id="agent-example" className="mb-4 scroll-mt-28 text-2xl font-bold tracking-tight">
              What the agent receives
            </h2>
            <AgentTerminal />
          </section>
        )}
        <div className="mt-14 grid max-w-3xl gap-3 border-t border-line pt-8 sm:grid-cols-2">
          {prev ? (
            <Link to={prev.path} className="group rounded-xl border border-line bg-card p-4 hover:border-wall/40">
              <span className="flex items-center gap-1.5 text-[12.5px] text-faint">
                <ArrowLeft className="size-3.5" aria-hidden="true" /> Previous
              </span>
              <span className="mt-1 block text-[15px] font-semibold text-ink group-hover:text-wall-deep">{prev.nav}</span>
            </Link>
          ) : (
            <span />
          )}
          {next ? (
            <Link to={next.path} className="group rounded-xl border border-line bg-card p-4 text-right hover:border-wall/40">
              <span className="flex items-center justify-end gap-1.5 text-[12.5px] text-faint">
                Next <ArrowRight className="size-3.5" aria-hidden="true" />
              </span>
              <span className="mt-1 block text-[15px] font-semibold text-ink group-hover:text-wall-deep">{next.nav}</span>
            </Link>
          ) : null}
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13.5px] text-faint">
          {LAUNCHED ? (
            <a
              href={`${GITHUB_URL}/blob/main/${doc.repo ? `docs/${doc.repo}.md` : `website/src/docs/${doc.file}.md`}`}
              className="inline-flex items-center gap-1.5 hover:text-ink"
            >
              <Pencil className="size-3.5" aria-hidden="true" /> Edit on GitHub
            </a>
          ) : null}
          <a href={doc.path === '/docs' ? '/docs.md' : `${doc.path}.md`} className="inline-flex items-center gap-1.5 hover:text-ink">
            <FileText className="size-3.5" aria-hidden="true" /> View Markdown
          </a>
          <a href="/llms.txt" className="hover:text-ink">
            llms.txt
          </a>
        </div>
      </article>
      <aside className="hidden xl:block" aria-label="On this page">
        {toc.length ? (
          <div className="sticky top-16 max-h-[calc(100vh-4rem)] overflow-y-auto py-10 docs-scroll">
            <h2 className="text-[12px] font-semibold tracking-wide text-faint uppercase">On this page</h2>
            <Outline headings={toc} />
          </div>
        ) : null}
      </aside>
    </>
  )
}
