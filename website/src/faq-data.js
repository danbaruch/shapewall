// The questions on the home page. Plain JS: the page renders them and the build writes the same
// words into the FAQPage structured data, so the two can never disagree.
import { LAUNCHED, LICENSE_SUMMARY } from './launch.js'

export const FAQ = [
  LAUNCHED
    ? {
        q: 'What does Shapewall cost?',
        a: `Nothing. ${LICENSE_SUMMARY}`,
      }
    : {
        q: 'How is Shapewall licensed?',
        a: LICENSE_SUMMARY,
      },
  {
    q: 'Which coding agents does it work with?',
    a: 'Bring Claude Code, Codex, Gemini CLI or another agent that can read JSON or use MCP. Shapewall does not include a model.',
  },
  {
    q: 'Can it capture pages behind a login?',
    a: 'Yes. Run shapewall auth record and sign in with a test account. Shapewall saves the session for future captures. Keep it out of git.',
  },
  {
    q: 'Where does my data go?',
    a: 'Captures and comments stay in your project by default. You choose which agents and services to connect and what to share with them.',
  },
  {
    q: 'Can my team use it together?',
    a: 'Yes. Invite teammates over your private network or run the self-hosted team server (beta) for shared boards, roles and expiring links.',
  },
]
