// The site's videos: the manifest the encode script writes (src/media.json: file names, sizes, dimensions, durations,
// posters) plus what people read about each film. Plain JS, used by the pages and by src/seo.js (VideoObject data).
// The files are served from /media/ (website/media/ locally, a shared folder beside the releases on the server).
import manifest from './media.json' with { type: 'json' }

export const MEDIA = manifest.videos
export const mediaUrl = (file) => manifest.base + file

// The two films with structured data. uploadDate: the day the film was first published on the site.
export const FILMS = {
  'launch-film': {
    name: 'Shapewall launch film',
    description:
      'Shapewall in 92 seconds: every screen of a 146-screen app on one wall, the flows between them, an instruction pinned to an element, your coding agent building it with before and after, and the team server.',
    uploadDate: '2026-11-18',
  },
  tour: {
    name: 'Shapewall product tour',
    description:
      'A narrated tour of Shapewall: capturing every screen of an app, the whole wall, pinning instructions for your coding agent, the agent asking first and building, journeys, staging vs production, checks on every screen, and the self-hosted team server.',
    uploadDate: '2026-11-18',
  },
  'docs-quickstart': {
    name: 'Shapewall quickstart',
    cta: 'Watch the quickstart',
    description:
      'Install Shapewall, capture every screen of a running app, open the wall and hand an instruction to your agent, step by step.',
    uploadDate: '2026-12-03',
  },
  'docs-agent-loop': {
    name: 'Steering coding agents from Shapewall',
    cta: 'Watch the agent loop',
    description:
      'Connect Claude Code, Codex, Antigravity or goose, pin an instruction on a live screen, approve branch edits, and review before and after.',
    uploadDate: '2026-12-03',
  },
  'docs-auth-states': {
    name: 'Capturing signed-in apps and page states',
    cta: 'Watch auth and actions',
    description:
      'Record a browser sign-in with auth record, configure groups, waitFor and click actions in shapewall.config.json, and compare builds.',
    uploadDate: '2026-12-03',
  },
  'docs-team-mode': {
    name: 'Solo to team in one command',
    cta: 'Watch solo to team',
    description:
      'Start alone on localhost with serve, switch to tailnet team mode with --team, invite teammates with roles, and scale to shapewall hosted.',
    uploadDate: '2026-12-03',
  },
}

// 92.34 -> "1:32"
export function clock(seconds) {
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

// 92.34 -> "PT1M32S"
export function isoDuration(seconds) {
  const total = Math.round(seconds)
  const minutes = Math.floor(total / 60)
  return `PT${minutes ? `${minutes}M` : ''}${total % 60}S`
}

// The best MP4 (the format every browser plays), for structured data and download links.
export function mainMp4(video) {
  return video.sources.filter((source) => source.type.startsWith('video/mp4')).sort((a, b) => b.height - a.height)[0]
}

// The <source> list in the order a browser should try them. MP4 (H.264) comes before WebM: at these settings the H.264
// encode is the smaller file, and every browser plays it; WebM stays as the fallback for a browser without H.264.
// A film's 1080p sources carry a media query, so a phone-width screen takes the 720p ones.
export function orderedSources(video) {
  const rank = (source) => (source.type.startsWith('video/mp4') ? 0 : 1)
  return [...video.sources]
    .sort((a, b) => b.height - a.height || rank(a) - rank(b))
    .map((source) => ({
      ...source,
      src: mediaUrl(source.file),
      media:
        video.kind === 'film' && source.height >= 1080 && video.sources.some((s) => s.height < 1080) ? '(min-width: 768px)' : undefined,
    }))
}

// VideoObject for structured data (src/seo.js).
export function videoObject(id, siteUrl) {
  const video = MEDIA[id]
  const film = FILMS[id]
  if (!video || !film) return null
  return {
    '@type': 'VideoObject',
    name: film.name,
    description: film.description,
    thumbnailUrl: [siteUrl + mediaUrl(video.poster.jpg.file), ...video.poster.webp.map((image) => siteUrl + mediaUrl(image.file))],
    uploadDate: film.uploadDate,
    duration: isoDuration(video.duration),
    contentUrl: siteUrl + mediaUrl(mainMp4(video).file),
    width: video.width,
    height: video.height,
    inLanguage: 'en',
  }
}

// What a clip does, from what is true right now (pure, so the tests can walk every case):
// - mounted: the <video> exists (and so starts loading). Never before the clip reaches the screen, never with reduce
//   motion until the visitor presses play, never after it failed (the poster stays).
// - wantsPlay: it should be playing. On screen, unless reduce motion is on or the visitor paused it; a visitor's play
//   wins over reduce motion. Off screen it always pauses.
// - large: the big centred play button over the poster (reduce motion, or paused by the visitor) instead of the small
//   corner pause/play button.
export function clipState({ reduce, near, inView, userChoice, playing, failed }) {
  const wantsPlay = userChoice ? userChoice === 'play' && inView : inView && !reduce
  const mounted = !failed && (userChoice === 'play' || (near && !reduce))
  const large = !failed && !playing && (reduce || userChoice === 'pause')
  return { wantsPlay, mounted, large }
}

// The poster for a <video> element that is playing (its `poster` attribute takes one URL, no srcset): the smallest WebP
// at least as wide as the player is in device pixels, so a phone gets the 960 px poster instead of the 1920 px JPEG.
// Runs in the browser only (after a play button is pressed); `boxWidth` is the player's width in CSS pixels.
export function playerPoster(video, boxWidth, pixelRatio = 1) {
  const need = boxWidth * pixelRatio
  const webp = [...(video.poster.webp || [])].sort((a, b) => a.width - b.width)
  const fit = webp.find((image) => image.width >= need) || webp.at(-1)
  return mediaUrl((fit || video.poster.jpg).file)
}
