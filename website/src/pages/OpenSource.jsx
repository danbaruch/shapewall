import { Link } from 'react-router-dom'
import { ArrowRight, FileJson, Laptop, Package, Scale, Server, Users } from 'lucide-react'
import { GitHubIcon } from '../components/brand.jsx'
import { PageHeader } from '../components/page.jsx'
import { Button, Container, InstallCommand } from '../components/ui.jsx'
import { GITHUB_URL } from '../routes.js'
import { BETA_NOTE, GITHUB_LABEL, LAUNCHED } from '../launch.js'

const WAYS = [
  {
    icon: Laptop,
    title: 'On your machine',
    text: 'The default. shapewall serve runs the board for you alone, on 127.0.0.1 at a private host name of its own, signed in from your terminal. shapewall serve --team invites people over your tailnet to the same board.',
    code: 'shapewall serve',
    link: ['/docs/getting-started', 'Getting started'],
  },
  {
    icon: Users,
    title: 'For a team',
    text: `Run one server on a machine you control, reached over Tailscale. Each teammate signs in with their own passkey and joins a workspace, with roles, comments, scoped agents and live presence. ${BETA_NOTE}`,
    code: 'shapewall hosted --tailscale --tailscale-port 8443',
    link: ['/docs/self-hosting', 'Deployment and self-hosting'],
  },
  {
    icon: FileJson,
    title: 'As static files',
    text: 'Export a read-only copy of the boards: the wall app, captures and comments. Any static host can serve it, and live HTML still carries its content security policy.',
    code: 'shapewall export --out shapewall-export',
    link: ['/docs/self-hosting#as-static-files', 'Static export'],
  },
  {
    icon: Server,
    title: 'On CI',
    text: 'Capture every pull request preview and upload the wall as an artifact. shapewall capture exits 0 when every shot worked and 2 when some failed. A Dockerfile based on the Playwright image is included.',
    code: 'shapewall capture && shapewall export',
    link: ['/docs/self-hosting#captures-on-ci', 'Captures on CI'],
  },
]

export default function OpenSource() {
  return (
    <>
      <PageHeader eyebrow="Licenses and self-hosting" title="Core: Apache 2.0. The engine: yours to run.">
        Shapewall keeps captures and comments on your disk or on a server you host. The CLI, capture and the MCP server are open source
        under Apache 2.0. The engine that runs the board, alone on your machine or as the team server, is source-available under the
        Functional Source License.
      </PageHeader>
      <Container className="py-16 sm:py-20">
        <div className="mb-14 grid gap-6 rounded-2xl border border-line bg-card p-6 sm:p-8 lg:grid-cols-2">
          <div>
            <Scale className="size-5 text-wall" aria-hidden="true" />
            <h2 className="mt-3 text-[20px] font-bold tracking-tight text-ink">Apache 2.0 (core)</h2>
            <p className="mt-2 text-[15px] leading-7 text-slate">
              The CLI, capture, the board's client, MCP, and the remote clients are open source under Apache 2.0: use them at work, fork
              them, ship them inside your own tools, and keep the license and NOTICE file when you redistribute.
            </p>
            <a
              href={`${GITHUB_URL}/blob/main/LICENSE`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 text-[14.5px] font-semibold text-wall hover:text-wall-deep"
            >
              Read LICENSE <ArrowRight className="size-4" aria-hidden="true" />
            </a>
          </div>
          <div>
            <Server className="size-5 text-wall" aria-hidden="true" />
            <h2 className="mt-3 text-[20px] font-bold tracking-tight text-ink">Functional Source License 1.1 (engine)</h2>
            <p className="mt-2 text-[15px] leading-7 text-slate">
              The engine (<code className="font-mono text-[13.5px]">src/hosted</code>) -- both the solo engine that{' '}
              <code className="font-mono text-[13.5px]">shapewall serve</code> runs and the self-hosted team server -- is free to read,
              modify, and run for yourself or your company, not to offer as a competing hosted service. Each release becomes Apache 2.0 two
              years later.
            </p>
            <a
              href={`${GITHUB_URL}/blob/main/src/hosted/LICENSE.md`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 text-[14.5px] font-semibold text-wall hover:text-wall-deep"
            >
              Read src/hosted/LICENSE.md <ArrowRight className="size-4" aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="grid gap-5 md:grid-cols-2">
          {WAYS.map((way) => (
            <section key={way.title} className="flex min-w-0 flex-col rounded-2xl border border-line bg-card p-6 sm:p-7">
              <way.icon className="size-5 text-wall" aria-hidden="true" />
              <h2 className="mt-4 flex flex-wrap items-center gap-2 text-[20px] font-bold tracking-tight text-ink">{way.title}</h2>
              <p className="mt-2 flex-1 text-[15px] leading-7 text-slate">{way.text}</p>
              <pre
                tabIndex={0}
                className="mt-5 overflow-x-auto rounded-xl bg-night px-4 py-3 ring-1 ring-code-edge font-mono text-[13px] text-zinc-200"
              >
                <code>
                  <span className="text-wall-bright select-none">$ </span>
                  {way.code}
                </code>
              </pre>
              <Link
                to={way.link[0]}
                className="mt-4 inline-flex items-center gap-1.5 text-[14.5px] font-semibold text-wall hover:text-wall-deep"
              >
                {way.link[1]} <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </section>
          ))}
        </div>

        <div className="mt-16 grid gap-10 lg:grid-cols-2">
          <div>
            <Package className="size-5 text-wall" aria-hidden="true" />
            <h2 className="mt-3 text-[19px] font-bold tracking-tight text-ink">The stack</h2>
            <p className="mt-2 text-[15px] leading-7 text-slate">
              Node.js, Playwright for capture, parse5 for sanitizing, Express for the board server, React Flow for the wall. The engine
              keeps comments and chat in SQLite and captures as files, on your machine and on the team server alike.
            </p>
          </div>
          <div>
            <GitHubIcon className="size-5 text-wall" />
            <h2 className="mt-3 text-[19px] font-bold tracking-tight text-ink">Contributing</h2>
            <p className="mt-2 text-[15px] leading-7 text-slate">
              {LAUNCHED
                ? 'Issues and pull requests are welcome. The repository has a contributing guide and a code of conduct.'
                : 'The repository is invite only. Invited contributors can open issues and pull requests.'}{' '}
              Security reports go through the private reporting in the security policy, not public issues. Copyright Dan Baruch and
              Shapewall contributors.
            </p>
          </div>
        </div>

        <div className="mt-16 flex flex-col items-start gap-5 rounded-2xl bg-night p-7 text-white sm:p-10 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-[24px] font-bold tracking-tight">Start in your project</h2>
            <p className="mt-2 max-w-lg text-[15.5px] leading-7 text-zinc-400">
              Install it in your app's project, with Node.js 22.19 or newer, then capture every screen and open the wall.{' '}
              <Link to="/docs/getting-started#install" className="font-medium text-wall-bright hover:text-white">
                Read the install steps
              </Link>
              .
            </p>
          </div>
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            <InstallCommand dark where="open-source" className="sm:w-[30rem]" />
            <Button href={GITHUB_URL} variant="ghost-dark" size="lg">
              <GitHubIcon className="size-[18px]" /> {GITHUB_LABEL}
            </Button>
          </div>
        </div>
      </Container>
    </>
  )
}
