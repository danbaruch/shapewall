// The chat panel: a thread per board and per comment with the agent the
// person connected (docs/agents.md). Markdown replies that stream in as they
// are written, with a live activity line and cards while the agent works; images from the file picker, paste,
// drop or the board screenshots; voice in and read aloud where supported.
//
// This file is the orchestrator (state, the streaming turn, threads). The
// pieces it renders live beside it: header.jsx (header, settings, the chat
// history button and New chat, the agent picker, not connected), history.jsx
// (chat history: search, rename, archive, export, delete), messages.jsx (the message list), cards.jsx
// (tool, plan and permission cards) and composer.jsx (the composer).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Lock } from 'lucide-react'
import { api, fileUrl } from '../lib/api'
import { RespondSetting } from './RespondSetting'
import { cn } from '../lib/utils'
import { useResource } from '../lib/hooks'
import { useAgentsChanged } from '../lib/agentEvents'
import { cropCapture, ATTACH_MAX, fromFile, imageFiles } from './images'
import { savedVoice, saveVoice, useDictation, useSpeaker } from './speech'
import { loadReadAloud, saveReadAloud } from './tts/settings.js'
import { answerPermission, branchAction, stopThread, threadPath, undoTurn } from './stream'
import { useFollowScroll } from './follow'
import { RefsContext } from './RefChip'
import { buildRefIndex } from './refs'
import { abortOf, isSending, registerHost, setRun as storeRun, takeStash, updateQueue, useTurns } from './turns'
import { ConnectedNote } from './QuickConnect'
import { ChatHeader, ConnectAgent } from './header'
import { CONTINUE_PROMPT, isFixPrompt, MessageList } from './messages'
import { choice, otherProfile, pickerProfiles, switchedNote } from './profiles'
import { Composer } from './composer'
import { commentOfThread, mergeBy, ownerOnlyError, useChatTurn } from './useChatTurn'
import { useAutoAllow } from './useAutoAllow'
import { useAgentOptions, useOnScreen } from './agentOptions'
import { useHostedTurn } from './useHostedTurn'
import { excerpt } from './text'
import { ChatHistory, exportThread, restoreVersion } from './history'
import { fallbackTitle, historyAgentOf, isChatThread, newChatId, shownTitle, threadKind } from './threads'
import { mentionDelivery, tokenAuthorHandles } from './delivery'
import { agentHandles } from '../../../src/agent/triggers.js'
import { useAnswerRatings } from './actions'
import { AllowForChat } from './allowForChat'
import { HostedAnswer, HostedPush, answerHostedPermission } from './hostedPermissions.js'
import { confirmHostedPasskey } from '../board/HostedApprovals'
import { AutoAllowSettings } from './composerParts'
import BranchModeToggle from './BranchModeToggle'
import { BatchProgress } from '../board/BatchFixes'
import {
  MENTIONS_MAX,
  TEXT_FILES_MAX,
  availableCommands,
  chatPermissionState,
  commandPrompt,
  followUps as followUpsFor,
  isTextFile,
  loadPermissionPref,
  mentionCandidates,
  modeInEffect,
  readTextFile,
  savePermissionPref,
  slashInput,
} from './composerModel.js'
import { commentText } from '../../../src/comment-fields.js'

const PAGE_ITEMS_MAX = 40

// Several file reads can finish before React paints. Keep additions, removals and
// restores in order so the upload limit and its notice agree on what was added.
function useDraftItems(limit) {
  const [items, setItems] = useState([])
  const current = useRef(items)
  const update = useCallback((next) => {
    current.current = typeof next === 'function' ? next(current.current) : next
    setItems(current.current)
  }, [])
  const append = useCallback(
    (item) => {
      if (current.current.length >= limit) return false
      update([...current.current, item])
      return true
    },
    [limit, update],
  )
  return [items, update, append]
}

// A local board's ACP agent runs commands as the person, so the server lets
// only its owner use it (403 control_needs_owner; `agent.chatNeedsOwner` says
// so up front). Said once, calmly, in place of a composer that would fail.
export const OWNER_ONLY =
  'Only the owner can run this agent. Open the owner link from your terminal (shapewall serve --open), or use a paired device.'

// A hosted board whose thread or its stream answers 401 or 403: this tab was
// signed out, or its role no longer reaches the chat (demoted, removed). The
// panel stops polling and says so once, instead of asking again every few seconds.
export const ACCESS_LOST_TEXT = {
  signed_out: 'You have been signed out.',
  no_access: 'You no longer have access to this board.',
}
const lostAccessKind = (error) => (error?.status === 401 ? 'signed_out' : error?.status === 403 ? 'no_access' : null)

export { threadForComment } from './threads'
export { commentOfThread }
// ---- The panel -------------------------------------------------------------------

export default function ChatPanel({
  boardId,
  agent: defaultAgent,
  threadId,
  onThread,
  onClose,
  comments,
  pages,
  captures,
  imageVersion,
  defaultViewport,
  focused,
  touch = false,
  heading = true,
  onOpenSettings = null,
  manageAgentsUrl = null,
  canManageAgent = null,
  settingsHint = null,
  onAgentChanged = null,
  fixRequest = null,
  onFixDone = null,
  // References in answers (refs.js): journeys and checks counts to link to,
  // and the board's navigation for a chip (null: chips are plain text).
  journeys = [],
  checksCounts = null,
  onNavigate = null,
  // "Recapture to verify" on a run summary (a list of page ids) and the
  // composer's /recapture (one page id); null: the whole board.
  onRecapture = null,
  // After an Undo: the board's comments may have changed.
  onBoardChanged = null,
  // The composer's "@" list and "/" commands (composer track).
  people = [],
  onRunChecks = null,
  // Pre-filled prompt sent from the Comments list (single or bulk "Send to chat").
  prefillPrompt = null,
  onPrefillConsumed = null,
  // Batch fixes (board/BatchFixes.jsx): the board's batch as a card here.
  batch = null,
}) {
  // The test result of a one-click Connect, shown above the new thread.
  const [connected, setConnected] = useState(null)
  // A starter agent run (shapewall agent) writes this thread from another
  // process: poll it while one is running or waits for an answer.
  const [starterBusy, setStarterBusy] = useState(false)
  // A turn the server is running in this thread that this tab did not start
  // (another tab or person, or this tab before a reload): poll until it ends.
  const [remoteBusy, setRemoteBusy] = useState(false)
  // A hosted board's connected agent (src/hosted/chat-routes.js): the turn
  // runs on the server and the agent's machine, other members share the
  // board's threads, and the agent only reads and answers.
  const hosted = Boolean(defaultAgent?.hosted)
  // Hosted: access to this board ended while the panel was open ({ boardId, kind }).
  const [lost, setLost] = useState(null)
  const accessLost = hosted && lost?.boardId === boardId ? lost.kind : null
  const thread = useResource(defaultAgent ? threadPath(boardId, threadId) : null, {
    // Hosted: a look every few seconds finds a turn another member started.
    // Never again once access ended: every look would be refused.
    pollMs: accessLost ? 0 : starterBusy || remoteBusy ? 3000 : hosted ? 5000 : 0,
  })
  const lostKind = hosted ? lostAccessKind(thread.error) : null
  useEffect(() => {
    if (lostKind) setLost({ boardId, kind: lostKind })
  }, [lostKind, boardId])
  const threads = useResource(defaultAgent ? `/api/agent/boards/${encodeURIComponent(boardId)}/threads` : null)
  // useResource loads the thread; a changed agent (connected, settings saved)
  // loads it again.
  const refetchThread = thread.refetch
  // The agents changed elsewhere (another tab, the Agents page, the agents
  // file): the picker's list and the header's agent come with the thread.
  useAgentsChanged(refetchThread, Boolean(defaultAgent))
  const agentSeen = useRef(defaultAgent)
  useEffect(() => {
    if (agentSeen.current === defaultAgent) return
    agentSeen.current = defaultAgent
    refetchThread()
  }, [defaultAgent, refetchThread])
  const selectedThread = thread.data?.id === threadId ? thread.data : null
  const agent = selectedThread?.agent ? { ...defaultAgent, ...selectedThread.agent } : defaultAgent
  const configured = Boolean(agent?.configured)
  const [selectingProfile, setSelectingProfile] = useState(false)
  // Resolves to whether the chat now uses `profileId`.
  const chooseProfile = async (profileId) => {
    setSelectingProfile(true)
    try {
      await api.post(`/api/agent/boards/${encodeURIComponent(boardId)}/threads/${encodeURIComponent(threadId)}/profile`, { profileId })
      await thread.refetch()
      return true
    } catch (error) {
      setNotice({ tone: 'bad', text: error.message })
      return false
    } finally {
      setSelectingProfile(false)
    }
  }
  const [draft, setDraft] = useState('')
  const consumedPrefill = useRef(null)
  useEffect(() => {
    if (!prefillPrompt?.text || consumedPrefill.current === prefillPrompt.at) return
    consumedPrefill.current = prefillPrompt.at
    setDraft((current) => (current.trim() ? `${current.trimEnd()}\n\n${prefillPrompt.text}` : prefillPrompt.text))
    onPrefillConsumed?.()
  }, [prefillPrompt, onPrefillConsumed])
  // Threads this person sent something in since the panel opened: their
  // starter prompts are put away.
  const [sentIn, setSentIn] = useState(() => new Set())
  const [attachments, setAttachments, appendAttachment] = useDraftItems(ATTACH_MAX)
  // "@" mentions and text files waiting to go with the next message.
  const [mentions, setMentions] = useState([])
  const [files, setFiles, appendFile] = useDraftItems(TEXT_FILES_MAX)
  // The turn in flight and the messages written while it runs (sent one by
  // one when it finishes: [{ id, threadId, text, fix, attachments, mentions,
  // files }]) live in turns.js, so they outlast this panel closing.
  const { run: localRun, queue, stashed } = useTurns(boardId)
  const setRun = useCallback((value) => storeRun(boardId, value), [boardId])
  const setQueue = useCallback((update) => updateQueue(boardId, update), [boardId])
  const [help, setHelp] = useState(false)
  const [notice, setNotice] = useState(null)
  // The server refused a send or an approval with control_needs_owner.
  const [ownerRefused, setOwnerRefused] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [voiceUri, setVoiceUri] = useState(savedVoice)
  const [readAloud, setReadAloud] = useState(loadReadAloud)
  const speaker = useSpeaker()
  // The thread on screen now, for async work that started in another one.
  const threadRef = useRef(threadId)
  threadRef.current = threadId
  // Closing the panel leaves a turn running: the server stops the agent when
  // the stream disconnects, so the stream is not aborted, only detached. The
  // turn finds the panel that is on screen when it ends through this host.
  const host = useRef(null)
  host.current = { threadId, thread, threads, onFixDone }
  useEffect(() => registerHost(boardId, host), [boardId])
  const listRef = useRef(null)
  // Whether the panel is on screen (a hidden one starts no agent for its options).
  const panelRef = useRef(null)
  const onScreen = useOnScreen(panelRef)
  const dictationBase = useRef('')
  const commentId = commentOfThread(threadId)
  const comment = commentId ? comments.find((item) => item.id === commentId) || null : null
  const messages = useMemo(
    () => (thread.data?.id === threadId && Array.isArray(thread.data.messages) ? thread.data.messages : []),
    [thread.data, threadId],
  )
  useEffect(() => {
    setStarterBusy(
      messages.some(
        (message) =>
          message.starter?.state === 'running' || message.cards?.some((card) => card.answerable === true && card.state === 'pending'),
      ),
    )
  }, [messages])
  // Hosted: a turn this tab did not start is joined live (useHostedTurn.js).
  const remoteRunning = Boolean(selectedThread?.running) && localRun?.threadId !== threadId
  const observed = useHostedTurn({ enabled: hosted && !accessLost, boardId, threadId, thread, running: remoteRunning })
  const run = observed || localRun
  useEffect(() => setRemoteBusy(remoteRunning), [remoteRunning])
  const running = Boolean(run) || selectingProfile || remoteRunning
  const answerRatings = useAnswerRatings({ boardId, threadId, thread: thread.data })

  const sendAfterVoice = useRef(false)
  const dictation = useDictation((text) => {
    const base = dictationBase.current
    setDraft(`${base}${base && !/\s$/.test(base) ? ' ' : ''}${text}`)
  })

  const readMessage = (message) => {
    dictation.cancel()
    speaker.speak(message.id, message.text, { voiceUri, readAloud })
  }
  const cancelDictation = dictation.cancel
  const stopSpeaking = speaker.stop
  useEffect(() => {
    cancelDictation()
    stopSpeaking()
  }, [boardId, threadId, cancelDictation, stopSpeaking])

  // Follow the answer while the reader is at the bottom (follow.js).
  const scroll = useFollowScroll(listRef, threadId)
  const followScroll = scroll.follow
  useEffect(() => {
    followScroll()
  }, [messages, run, followScroll])

  const shownThread = useRef(threadId)
  useEffect(() => {
    if (shownThread.current === threadId) return
    shownThread.current = threadId
    setNotice(null)
    setAttachments([])
    setMentions([])
    setFiles([])
    setHelp(false)
  }, [threadId, setAttachments, setFiles])
  // What a turn that ended badly gave back to this thread (turns.js stash):
  // the unsent draft, its queued messages, a notice.
  useEffect(() => {
    for (const op of takeStash(boardId, threadId)) op({ setDraft, setAttachments, setMentions, setFiles, setNotice, setOwnerRefused })
  }, [boardId, threadId, stashed, setAttachments, setFiles])

  const addAttachments = useCallback(
    async (makers) => {
      const started = threadRef.current
      setNotice(null)
      for (const make of makers) {
        try {
          const item = await make()
          // The thread changed while the image was cropped: it belonged to the old one.
          if (threadRef.current !== started) return
          if (!appendAttachment(item)) setNotice({ tone: 'warn', text: `Attach at most ${ATTACH_MAX} images to a message.` })
        } catch (error) {
          if (threadRef.current !== started) return
          setNotice({ tone: 'bad', text: error.message })
        }
      }
    },
    [appendAttachment],
  )
  // Images (when the model takes them) and text files (.txt, .log, .md,
  // .json, .csv), from the picker, a paste or a drop. True when any was taken.
  const addTextFiles = async (list) => {
    const started = threadRef.current
    for (const file of list) {
      try {
        const item = await readTextFile(file)
        if (threadRef.current !== started) return
        if (!appendFile(item)) setNotice({ tone: 'warn', text: `Attach at most ${TEXT_FILES_MAX} text files to a message.` })
      } catch (error) {
        if (threadRef.current === started) setNotice({ tone: 'bad', text: error.message })
      }
    }
  }
  const addFiles = (list) => {
    const texts = [...(list || [])].filter(isTextFile)
    const images = vision ? imageFiles(list) : []
    if (images.length) addAttachments(images.map((file) => () => fromFile(file)))
    if (texts.length) addTextFiles(texts)
    if (!vision && imageFiles(list).length && !texts.length) setNotice({ tone: 'warn', text: 'This model does not take images.' })
    // Other kinds (a PDF, a zip) say so, like a file that is too big.
    const known = new Set([...texts, ...imageFiles(list)])
    const other = [...(list || [])].filter((file) => !known.has(file))
    if (other.length) {
      const what = other.length === 1 ? `${other[0].name || 'That file'} can't be attached` : `${other.length} files can't be attached`
      setNotice({
        tone: 'bad',
        text: `${what}. Attach ${vision ? 'images (PNG, JPEG, WebP, GIF) or ' : ''}text files (.txt, .log, .md, .json, .csv).`,
      })
    }
    return images.length + texts.length > 0
  }
  const captureFor = (pageId, viewport) => captures?.[pageId]?.[viewport] || null
  // `mentionKey`: the image came with an "@" mention and goes when it is removed.
  const attachPage = (page, viewport, mentionKey = null) =>
    addAttachments([
      async () => {
        const files = captureFor(page.id, viewport)
        if (!files) throw new Error(`${page.title} has no ${viewport} capture yet.`)
        const item = await cropCapture(fileUrl(boardId, 'captures', files.file, imageVersion), {
          name: `${page.id}.${viewport}.jpg`,
          source: { kind: 'page', pageId: page.id, viewport },
        })
        return mentionKey ? { ...item, mentionKey } : item
      },
    ])
  const attachElement = (item, mentionKey = null) =>
    addAttachments([
      async () => {
        const files = captureFor(item.pageId, item.viewport)
        if (!files) throw new Error('That page has no capture yet.')
        const image = await cropCapture(fileUrl(boardId, 'captures', files.file, imageVersion), {
          name: `comment-${item.id}.${item.viewport}.png`,
          point: { x: item.x, y: item.y },
          source: { kind: 'element', pageId: item.pageId, viewport: item.viewport, commentId: item.id },
        })
        return mentionKey ? { ...image, mentionKey } : image
      },
    ])
  // An "@" pick: a chip, and for a page or an element its screenshot too
  // (the same path as the attach menu) when the model takes images.
  const addMention = (item) => {
    if (mentions.length >= MENTIONS_MAX) {
      setNotice({ tone: 'warn', text: `Mention at most ${MENTIONS_MAX} things in a message.` })
      return
    }
    if (mentions.some((entry) => entry.key === item.key)) return
    setMentions((current) => [...current, item])
    if (!vision || attachments.length >= ATTACH_MAX) return
    if (item.kind === 'page') {
      const page = pages.find((entry) => entry.id === item.id)
      const view = page && (captureFor(page.id, viewport) ? viewport : page.viewports?.find((name) => captureFor(page.id, name)))
      if (view) attachPage(page, view, item.key)
    } else if (item.kind === 'element') {
      const target = comments.find((entry) => entry.id === item.id)
      if (target && captureFor(target.pageId, target.viewport)) attachElement(target, item.key)
    }
  }
  const removeMention = (item) => {
    setMentions((current) => current.filter((entry) => entry.key !== item.key))
    setAttachments((current) => current.filter((entry) => entry.mentionKey !== item.key))
  }

  // The agent's options for this chat (agentOptions.js), set below; a
  // message takes the chat's choices with it.
  const optionsRef = useRef(null)
  const permissionRef = useRef(null)
  // One turn: send, stream, finish (useChatTurn.js).
  const submit = useChatTurn({
    optionChoices: () => optionsRef.current?.forMessage() || null,
    permissionMode: () => (hosted ? permissionRef.current || null : null),
    hostedFix: () => (hosted && fixRequest?.hosted && fixRequest.commentId === commentId ? fixRequest.hosted : null),
    confirmPasskey: hosted ? confirmHostedPasskey : null,
    boardId,
    threadId,
    draft,
    attachments,
    mentions,
    files,
    running,
    dictation,
    speaker,
    messages,
    comment,
    comments,
    captureFor,
    imageVersion,
    scroll,
    setHelp,
    setNotice,
    setDraft,
    setAttachments,
    setMentions,
    setFiles,
    setSentIn,
    setRun,
    onFixDone,
  })

  const submitRef = useRef(null)
  submitRef.current = submit
  const startedFix = useRef(null)
  useEffect(() => {
    if (!fixRequest || fixRequest.commentId !== commentId || !configured || startedFix.current === fixRequest.nonce) return
    // A hosted fix names its agent; a thread still loading is not the one to send from.
    if (fixRequest.hosted && !hosted) return
    const nonce = fixRequest.nonce
    startedFix.current = nonce
    // Not sent (a turn still running, dictation on): try again when that ends.
    submitRef.current('', true).then((started) => {
      if (!started && startedFix.current === nonce) startedFix.current = null
    })
  }, [fixRequest, commentId, configured, hosted, running, dictation.listening])

  // The composer's send: while a turn runs (or a message is still going
  // out), the message waits in the queue instead.
  // `ask`: Send to agent (a shared thread's agent answers that, or an @mention).
  const send = (textValue = draft, fix = false, ask = false) => {
    // "/word" on its own is a command: a known one runs, an unknown one says
    // so instead of going to the agent; "//" sends text that starts with "/".
    const slash = fix ? null : slashInput(textValue, commands)
    if (slash?.command) {
      setDraft('')
      setNotice(null)
      runCommand(slash.command)
      return
    }
    if (slash?.unknown) {
      setNotice({
        tone: 'info',
        text: `Unknown command ${slash.unknown}. Type / to see the commands, or start with // to send text that begins with /.`,
      })
      return
    }
    if (slash?.text) textValue = slash.text
    const item = { text: String(textValue ?? '').trim(), fix, ask: ask === true, attachments, mentions, files }
    const empty = !fix && !item.text && !item.attachments.length && !item.mentions.length && !item.files.length
    if (empty || dictation.listening) return
    // A turn another tab started in this thread: the server takes one at a time.
    if (run || isSending(boardId) || remoteRunning) {
      if (selectingProfile) return
      const id = `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      setQueue((current) => [...current, { id, threadId, ...item }])
      setDraft('')
      setAttachments([])
      setMentions([])
      setFiles([])
      setHelp(false)
      return
    }
    submit(item.text, fix, { ask: item.ask })
  }
  // "Send now" from the voice bar: the mic stops first, then the box is sent.
  useEffect(() => {
    if (dictation.listening || !sendAfterVoice.current) return
    sendAfterVoice.current = false
    send()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one send, when the mic goes off
  }, [dictation.listening])
  // Edit: the queued message back in the box (whatever is there stays, after it).
  const editQueued = (item) => {
    setQueue((current) => current.filter((entry) => entry.id !== item.id))
    setDraft((current) => [item.text, current.trim()].filter(Boolean).join('\n\n'))
    setMentions((current) => mergeBy(item.mentions, current, 'key').slice(0, MENTIONS_MAX))
    setFiles((current) => [...item.files, ...current].slice(0, TEXT_FILES_MAX))
    setAttachments((current) => [...item.attachments, ...current].slice(0, ATTACH_MAX))
  }
  // The next queued message of the thread on screen goes once nothing runs.
  const [flushTick, setFlushTick] = useState(0)
  useEffect(() => {
    if (running || isSending(boardId) || dictation.listening || !configured) return
    const next = queue.find((entry) => entry.threadId === threadId)
    if (!next) return
    setQueue((current) => current.filter((entry) => entry.id !== next.id))
    submitRef.current(next.text, next.fix, { queued: next }).then((started) => {
      // Not sent after all (a race with another send): back to the front.
      if (!started) setQueue((current) => [next, ...current])
      setFlushTick((value) => value + 1)
    })
  }, [boardId, queue, running, setQueue, threadId, configured, dictation.listening, flushTick])

  // "Allow for this chat": a rule per thread for the exact same request (useAutoAllow.js).
  const ownerWrites = Boolean(agent?.ownerWrites)
  const { allowRules, setAllowRules, allowForChat, revokeRule } = useAutoAllow({ boardId, run, threadId, threadRef, ownerWrites })

  // "/" commands. /fix and /review send (or queue) a prompt; the others act here.
  const runCommand = async (id) => {
    if (id === 'help') return setHelp(true)
    if (id === 'fix' || id === 'review') {
      const prompt = commandPrompt(id, { comment, mentions, fixWithAgent: Boolean(agent?.fixWithAgent) })
      return send(prompt.text, Boolean(prompt.fix))
    }
    if (id === 'checks') {
      if (!onRunChecks) return
      const started = await onRunChecks()
      if (started === false) setNotice({ tone: 'bad', text: 'Page checks did not start. See Checks for why.' })
      return
    }
    if (id === 'recapture') {
      if (!onRecapture) return
      onRecapture(comment?.pageId || focusedPage?.id || null)
      return
    }
    if (id === 'new' || id === 'clear') {
      if (running) return setNotice({ tone: 'warn', text: 'Stop the answer first.' })
      if (id === 'new') return newChat()
      return clear()
    }
  }

  // The turn in flight may belong to another thread than the one on screen.
  const stop = async () => {
    try {
      await stopThread(boardId, remoteRunning ? threadId : localRun?.threadId || threadId)
    } catch (error) {
      if (remoteRunning) setNotice({ tone: 'bad', text: error.message || 'Could not stop this answer.' })
      else abortOf(boardId)?.abort()
    }
  }

  // Resolves false when the answer was not taken (the card stays as it was).
  const answer = async (permissionId, optionId, target = threadId) => {
    // A hosted board's card goes back with its hash; Allow may ask for the passkey first.
    const card = hosted
      ? [...(run?.reply?.cards || []), ...messages.flatMap((message) => message.cards || [])].find(
          (item) => item.id === permissionId && item.kind === 'permission' && item.hosted,
        )
      : null
    try {
      if (card) await answerHostedPermission({ boardId, threadId: target, card, optionId, confirmPasskey: confirmHostedPasskey })
      else await answerPermission(boardId, target, permissionId, optionId)
      if (!running && target === threadRef.current) thread.refetch()
      return true
    } catch (error) {
      if (ownerOnlyError(error)) setNotice({ tone: 'info', text: OWNER_ONLY })
      else setNotice({ tone: 'bad', text: error.message || 'That answer was not taken.' })
      // Answered meanwhile, expired or changed: show the card as it is now.
      if (card && target === threadRef.current) thread.refetch()
      return false
    }
  }

  const clear = async () => {
    try {
      await api.delete(threadPath(boardId, threadId).replace(/^api\//, '/api/'))
      speaker.stop()
      // A cleared thread starts over: no "Allow for this chat" rules either.
      setAllowRules((current) => ({ ...current, [threadId]: [] }))
      thread.setData({ id: threadId, messages: [] })
      threads.refetch()
    } catch (error) {
      setNotice({ tone: 'bad', text: error.message })
    }
  }

  // ---- Chat history (history.jsx) ----
  const [historyOpen, setHistoryOpen] = useState(false)
  const closeHistory = useCallback(() => {
    setHistoryOpen(false)
    // Back to the button that opened it (the drawer unmounts with the focus in it).
    requestAnimationFrame(() => document.querySelector('[data-sw-chat-history-open]')?.focus())
  }, [])
  useEffect(() => setHistoryOpen(false), [threadId])
  // A fresh board conversation: the agent starts without this chat's context
  // (its own thread, so its own agent session). An empty New chat is reused.
  const newChat = () => {
    setHistoryOpen(false)
    if (isChatThread(threadId) && !messages.length && !run) {
      requestAnimationFrame(() => document.querySelector('[data-sw-chat-input]')?.focus())
      return
    }
    onThread(newChatId())
  }
  const threadTitle = useMemo(() => {
    if (selectedThread?.title) return shownTitle(selectedThread.title)
    if (commentId) return comment ? excerpt(commentText(comment), 48) : 'Comment chat'
    return fallbackTitle(threadId)
  }, [comment, commentId, selectedThread, threadId])
  const removedThread = (id) => {
    if (id !== threadId) return
    speaker.stop()
    if (threadKind(id) === 'chat') onThread(newChatId())
    else thread.setData({ id: threadId, messages: [] })
  }
  const exportCurrent = async (how) => {
    try {
      const text = await exportThread({ boardId, threadId, title: threadTitle, comment, how, messages, refIndex })
      setNotice({ tone: 'info', text })
    } catch (error) {
      setNotice({ tone: 'bad', text: error.message || 'Could not export this chat.' })
    }
  }
  const chooseVersion = async (versionId) => {
    if (!versionId || running) return
    try {
      await restoreVersion(boardId, threadId, versionId)
      speaker.stop()
      await thread.refetch()
      threads.refetch()
    } catch (error) {
      setNotice({ tone: 'bad', text: error.message })
    }
  }
  const editMessage = (message, text) => submit(text, false, { editOf: message.id })

  const viewport = focused?.viewport || defaultViewport
  const pageItems = pages.filter((page) => captureFor(page.id, viewport)).slice(0, PAGE_ITEMS_MAX)
  const focusedPage = focused ? pages.find((page) => page.id === focused.pageId) : null
  const vision = agent?.vision !== false
  const needsOwner = Boolean(defaultAgent?.chatNeedsOwner || agent?.chatNeedsOwner || ownerRefused)
  // Hosted: this person cannot message the thread's agent right now (it is
  // offline, or it is not theirs to use): said in place of the composer.
  const hostedBlocked = hosted && configured && selectedThread && agent?.composer && !agent.composer.ok && !run ? agent.composer : null
  // Hosted: whether this person may answer the agent's permission cards (cards.jsx).
  const editsAnswer = agent?.edits?.answer
  const hostedAnswer = useMemo(
    () => (hosted ? { ok: editsAnswer?.ok === true, reason: editsAnswer?.reason || null } : null),
    [hosted, editsAnswer?.ok, editsAnswer?.reason],
  )
  // "Push this fix" on a held fix: for people who may ask this agent for a fix.
  const canPush = hosted && agent?.edits?.fix?.ok === true && !running
  const hostedPush = useMemo(
    // `commit`: the fix whose card was clicked, so the agent offers that one and no other.
    () => (canPush ? (commit) => submitRef.current('', false, { push: typeof commit === 'string' && commit ? commit : true }) : null),

    [canPush],
  )
  // The turn in flight, until the refetched thread has it (by id, no doubles).
  // Only in its own thread: a comment's Send to agent can switch threads mid-turn.
  const liveRun = run?.threadId === threadId ? run : null
  // An edit in flight: the edited message and what came after it are replaced.
  // A regenerated answer gives its place to the one being written.
  const editCut = liveRun?.editOf ? messages.findIndex((message) => message.id === liveRun.editOf) : -1
  const before = (editCut >= 0 ? messages.slice(0, editCut) : messages).filter((message) => message.id !== liveRun?.replaces)
  const stored = new Set(before.map((message) => message.id))
  const shown = liveRun ? [...before, ...[liveRun.user, liveRun.final].filter((message) => message && !stored.has(message.id))] : messages
  const waitingForPerson = Boolean(
    liveRun?.reply?.cards?.some((card) => card.kind === 'permission' && card.state === 'pending') ||
    messages.at(-1)?.cards?.some((card) => card.kind === 'permission' && card.state === 'pending' && card.answerable === true),
  )
  const agentState = waitingForPerson ? 'waiting' : run || starterBusy || remoteRunning ? 'working' : 'ready'
  // The agent picker on the chip (AgentPicker.jsx): for the owner, when there
  // is a choice or a way to connect another. A switch starts a fresh agent
  // session and keeps the transcript, said once after it.
  const profileChoice = pickerProfiles(selectedThread)
  const agentSettingsHref = agent?.settingsUrl || (onOpenSettings ? '/console?section=agents' : null)
  const selectedAgentId = /^ag_/.test(String(profileChoice.value || '')) ? String(profileChoice.value) : null
  const hostedAgentSettingsHref =
    manageAgentsUrl && hosted
      ? selectedAgentId
        ? !canManageAgent || canManageAgent(selectedAgentId)
          ? `${manageAgentsUrl}&agent=${encodeURIComponent(selectedAgentId)}`
          : null
        : !canManageAgent || canManageAgent(null)
          ? manageAgentsUrl
          : null
      : manageAgentsUrl
  const effectiveAgentSettingsHref = hosted ? hostedAgentSettingsHref : manageAgentsUrl || agentSettingsHref
  const picker =
    (agent?.ownerWrites || hosted) &&
    selectedThread &&
    profileChoice.options.length &&
    (profileChoice.show || hosted || onOpenSettings || effectiveAgentSettingsHref)
      ? {
          options: profileChoice.known
            ? profileChoice.options
            : [{ id: profileChoice.value, label: 'Removed agent', configured: false, state: 'unavailable' }, ...profileChoice.options],
          value: profileChoice.value,
          onChoose: async (picked) => {
            const next = choice(selectedThread, picked)
            if (!next || running) return
            const label = profileChoice.options.find((option) => option.id === next)?.label || 'the agent'
            if (await chooseProfile(next)) setNotice({ tone: 'info', text: switchedNote(label) })
          },
          onConnect: hosted ? null : onOpenSettings,
          settingsHref: effectiveAgentSettingsHref,
          disabledReason: running
            ? 'Wait for the answer or stop it to switch'
            : agent?.state === 'testing' || profileChoice.options.some((option) => option.state === 'testing')
              ? 'Wait for the connection test to finish to switch'
              : null,
        }
      : null
  // Prompt chips are the demo's alone: they show what its scripted agent
  // answers. A real agent gets the box and nothing pre-written.
  const offersPrompts = Boolean(agent?.demo)
  const showStarters =
    offersPrompts && !running && !dictation.listening && !draft.trim() && !attachments.length && !sentIn.has(threadId) && !thread.loading
  // After an answer (demo): the agent's suggested next steps (or a few that
  // fit), while the box is empty.
  const composing = Boolean(draft.trim() || attachments.length || mentions.length || files.length)
  const lastShown = shown.at(-1)
  const followUps =
    offersPrompts && !showStarters && !running && !dictation.listening && !composing && !liveRun
      ? followUpsFor({ message: lastShown, comment, comments, fixWithAgent: Boolean(agent?.fixWithAgent) })
      : []
  const candidates = useMemo(() => mentionCandidates({ pages, comments, journeys, people }), [pages, comments, journeys, people])
  // Under a person's message that names an agent handle nobody answers here
  // (another agent, a login token's name): say so, and which handle works (B-04).
  const deliveryFor = useMemo(() => {
    const threadHandles = selectedThread?.respond?.handles || agentHandles({ name: agent?.label })
    const agents = people
      .filter((person) => person.agent && person.known && person.handle !== 'agent')
      .map((person) => ({ name: person.name, handles: [person.handle, ...(person.aliases || [])], online: true }))
    const tokenHandles = tokenAuthorHandles(comments)
    const suggest = threadHandles.find((handle) => handle !== 'agent') || 'agent'
    return (message) => mentionDelivery({ text: message.text, where: 'chat', agents, threadHandles, people, tokenHandles, suggest })
  }, [selectedThread?.respond?.handles, agent?.label, people, comments])
  const commands = availableCommands({
    comment,
    ownerWrites,
    fixWithAgent: Boolean(agent?.fixWithAgent),
    checks: Boolean(onRunChecks),
    recapture: Boolean(onRecapture),
    clear: messages.length > 0,
    newChat: true,
  })
  // Usage of the turn in flight, else of the last answer that reported it.
  const usage = liveRun?.reply?.usage || messages.findLast((message) => message.role === 'assistant' && message.usage)?.usage || null
  // The agent's options from the moment the panel shows a chat (agentOptions.js):
  // only on screen, with a ready agent this viewer may use.
  const agentOptions = useAgentOptions({
    boardId,
    threadId,
    // The agent itself: a chat on the default counts as the profile the default runs.
    profileId: profileChoice.value || 'default',
    enabled: Boolean(
      onScreen && configured && selectedThread && !needsOwner && !thread.loading && (ownerWrites || (hosted && agent?.options?.length)),
    ),
    fresh: !messages.length,
    live: selectedThread?.options || null,
    staticOptions: hosted ? agent?.options || null : null,
    onLive: (options) => thread.setData((current) => (current?.id === threadId ? { ...current, options } : current)),
    onNotice: setNotice,
  })
  const [pickedPermByAgent, setPickedPermByAgent] = useState({})
  const permAgentKey = hosted ? agent?.id || agent?.label || null : null
  const pickedPerm = permAgentKey ? (pickedPermByAgent[permAgentKey] ?? loadPermissionPref(permAgentKey)) : null
  const permissionState = chatPermissionState({ hosted, agent, options: agentOptions.options, pickedMode: pickedPerm })
  permissionRef.current = hosted && permissionState.visible ? permissionState.current : null
  const onChoosePermission = (choice) => {
    if (!choice?.available) return
    if (!hosted && choice.localOption) {
      agentOptions.choose(choice.localOption.id, choice.localOption.value)
      return
    }
    if (hosted && permAgentKey) {
      savePermissionPref(permAgentKey, choice.id)
      setPickedPermByAgent((current) => ({ ...current, [permAgentKey]: choice.id }))
    }
  }
  const hostedManageHref = useMemo(() => {
    if (!hosted || !agent?.id) return null
    const match = /^\/w\/([^/]+)\/p\/([^/]+)/.exec(globalThis.location?.pathname || '')
    if (!match) return null
    return `/w/${match[1]}/projects/${match[2]}?tab=agents&agent=${encodeURIComponent(agent.id)}`
  }, [hosted, agent?.id])
  optionsRef.current = agentOptions
  // A local agent's line says which mode its session is in, once one has started.
  const mode = agent?.local ? modeInEffect(agentOptions.options) : null
  const shownAgent = mode ? { ...agent, mode } : agent
  const threadQueue = queue.filter((entry) => entry.threadId === threadId)

  // Put the request of a failed or stopped turn back in the composer, to review.
  const retry = (request) => {
    if (!request || running || draft.trim() || attachments.length) return
    setDraft(request.text || '')
    setNotice({
      tone: 'info',
      text: request.attachments?.length
        ? 'Check the request and reattach any images before sending again. The previous attempt may have made changes.'
        : 'Check it before sending again. The previous attempt may have made changes; retrying can repeat them.',
    })
  }
  // The agent could not start (not logged in, not set up): switch this chat to
  // another connected agent and send the same request again.
  const otherAgent = otherProfile(selectedThread)
  const tryOther = async (message, request) => {
    if (!otherAgent || running || !request) return
    if (!(await chooseProfile(otherAgent.id))) return
    if (isFixPrompt(request.text)) await submit('', true)
    else await submit('', false, { regenerate: { message, request } })
  }
  // Not signed in, then Check again: the agent starts afresh (prepare, which
  // also says whether it signed in); once it does, the same request goes
  // again. False: still not signed in.
  const checkAgain = async (message, request) => {
    if (running || !request) return false
    const result = await agentOptions.recheck()
    if (!result || result.error) return false
    if (isFixPrompt(request.text)) await submit('', true)
    else await submit('', false, { regenerate: { message, request } })
    return true
  }
  const readAloudProps = useMemo(() => ({ voiceUri, settings: readAloud }), [voiceUri, readAloud])

  // Board references in answers: what they can link to and where a chip goes.
  const refIndex = useMemo(
    () => buildRefIndex({ comments, pages, journeys, checks: checksCounts }),
    [comments, pages, journeys, checksCounts],
  )
  const refs = useMemo(
    () => ({
      index: refIndex,
      onNavigate,
      touch,
      thumbFor: (pageId) => {
        const shots = captures?.[pageId] || {}
        const image = shots[viewport] || Object.values(shots)[0]
        const file = image?.thumb || image?.file
        return file ? fileUrl(boardId, 'captures', file, imageVersion) : null
      },
    }),
    [refIndex, onNavigate, touch, captures, viewport, boardId, imageVersion],
  )
  // Undo a turn's change (RunSummary): the server checks and does it; the
  // stored answer comes back marked undone.
  const undo = async (messageId) => {
    const result = await undoTurn(boardId, threadId, messageId)
    if (result?.message && threadRef.current === threadId) {
      thread.setData((current) =>
        current ? { ...current, messages: current.messages.map((item) => (item.id === messageId ? result.message : item)) } : current,
      )
      // Only the latest change offers Undo: the one before it may offer it now.
      thread.refetch()
    }
    // The comment may need a person again (no longer "Agent done").
    onBoardChanged?.()
  }
  // Agent branch mode (RunSummary): apply, discard or open the branch of an answer.
  const onBranch = async (messageId, id, action) => {
    const result = await branchAction(id, action)
    if (action === 'open') return result
    if (result?.message && threadRef.current === threadId) {
      thread.setData((current) =>
        current ? { ...current, messages: current.messages.map((item) => (item.id === messageId ? result.message : item)) } : current,
      )
    }
    thread.refetch()
    onBoardChanged?.()
    return result
  }

  return (
    <section
      ref={panelRef}
      className="relative flex h-full min-h-0 flex-col"
      aria-label="Agent chat"
      data-sw-chat={threadId}
      onDragOver={(event) => {
        if (!configured || ![...event.dataTransfer.types].includes('Files')) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false)
      }}
      onDrop={(event) => {
        setDragging(false)
        if (!configured) return
        event.preventDefault()
        addFiles(event.dataTransfer.files)
      }}
    >
      {heading || configured || onClose ? (
        <ChatHeader
          heading={heading}
          configured={configured}
          agent={shownAgent}
          agentState={agentState}
          picker={picker}
          voiceUri={voiceUri}
          onVoice={(uri) => {
            setVoiceUri(uri)
            saveVoice(uri)
          }}
          readAloud={readAloud}
          onReadAloud={(next) => {
            speaker.stop()
            setReadAloud(saveReadAloud(next))
          }}
          onClear={clear}
          canClear={!running && messages.length > 0 && (!hosted || isChatThread(threadId))}
          onOpenSettings={onOpenSettings}
          agentSettingsHref={effectiveAgentSettingsHref}
          settingsHint={settingsHint}
          onClose={onClose}
          threadId={threadId}
          threadTitle={threadTitle}
          threadBadge={commentId ? `#${commentId}` : threadKind(threadId) === 'board' ? 'Shared' : null}
          onOpenHistory={() => setHistoryOpen(true)}
          onNewChat={running ? null : newChat}
          onExport={exportCurrent}
          touch={touch}
          settingsExtra={
            <>
              <AutoAllowSettings rules={allowRules[threadId]} onRevoke={revokeRule} touch={touch} />
              <RespondSetting
                boardId={boardId}
                threadId={threadId}
                respond={selectedThread?.respond || null}
                onChanged={() => thread.refetch()}
                touch={touch}
                disabled={running}
              />
              {agent?.ownerWrites ? <BranchModeToggle touch={touch} disabled={running} /> : null}
            </>
          }
        />
      ) : null}
      {configured ? (
        <ChatHistory
          open={historyOpen}
          onClose={closeHistory}
          touch={touch}
          boardId={boardId}
          threads={threads.data?.threads || null}
          loading={threads.loading}
          currentId={threadId}
          comments={comments}
          refIndex={refIndex}
          agentOf={historyAgentOf(picker?.options)}
          onSelect={(id) => {
            setHistoryOpen(false)
            if (id !== threadId && !running) onThread(id)
          }}
          onNew={newChat}
          onChanged={() => Promise.all([threads.refetch(), thread.refetch()])}
          onRemoved={removedThread}
        />
      ) : null}

      {!configured && hosted ? (
        <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted" data-sw-chat-empty="hosted">
          No agent that chats is connected to this project right now.
        </div>
      ) : !configured ? (
        <ConnectAgent
          agent={agent}
          touch={touch}
          onOpenSettings={onOpenSettings}
          settingsHint={settingsHint}
          onConnected={(result) => {
            setConnected(result)
            onAgentChanged?.()
          }}
        />
      ) : (
        <>
          {/* Above the thread, which may already hold messages from an agent connected before. */}
          {batch?.offered && batch.batch ? (
            <div className="shrink-0 px-3 pt-3" data-sw-chat-batch="true">
              <BatchProgress
                batch={batch.batch}
                boardId={boardId}
                comments={comments}
                touch={touch}
                className="rounded-lg border border-line bg-surface-2/60 p-2.5"
                onOpenThread={batch.onOpenThread}
                onCancel={batch.cancel}
                onDismiss={batch.dismiss}
              />
            </div>
          ) : null}
          {connected ? (
            <div className="shrink-0 px-3 pt-3">
              <ConnectedNote result={connected} onDismiss={() => setConnected(null)} touch={touch} />
            </div>
          ) : null}
          <AllowForChat.Provider value={allowForChat}>
            <HostedAnswer.Provider value={hostedAnswer}>
              <HostedPush.Provider value={hostedPush}>
                <RefsContext.Provider value={refs}>
                  <MessageList
                    listRef={listRef}
                    scroll={scroll}
                    onContinue={() => submit(CONTINUE_PROMPT)}
                    comment={comment}
                    loading={thread.loading}
                    messages={messages}
                    shown={shown}
                    liveRun={liveRun}
                    remoteRunning={remoteRunning}
                    boardId={boardId}
                    pages={pages}
                    agent={shownAgent}
                    speaker={speaker}
                    readAloud={readAloudProps}
                    touch={touch}
                    onAnswer={answer}
                    onRead={readMessage}
                    onRetry={retry}
                    retryDisabled={running || Boolean(draft.trim() || attachments.length)}
                    owner={Boolean(agent?.ownerWrites)}
                    onUndo={running ? null : undo}
                    onBranch={running ? null : onBranch}
                    onRecapture={onRecapture}
                    versions={selectedThread?.versions || null}
                    onEdit={hosted ? null : editMessage}
                    onVersion={chooseVersion}
                    editDisabled={running || dictation.listening}
                    deliveryFor={deliveryFor}
                    ratings={answerRatings.ratings}
                    onRate={hosted ? null : answerRatings.rate}
                    onRegenerate={hosted ? null : (message, request) => submit('', false, { regenerate: { message, request } })}
                    regenerateDisabled={running || dictation.listening}
                    otherAgent={agent?.ownerWrites && otherAgent ? otherAgent : null}
                    onTryOther={tryOther}
                    onCheckAgain={agent?.ownerWrites ? checkAgain : null}
                  />
                </RefsContext.Provider>
              </HostedPush.Provider>
            </HostedAnswer.Provider>
          </AllowForChat.Provider>
          {accessLost ? (
            <div className="shrink-0 p-3" data-sw-chat-access-lost={accessLost}>
              <p
                className="flex flex-wrap items-start gap-2 rounded-lg border border-line bg-surface-2/60 px-3 py-2.5 text-ui text-muted"
                role="alert"
              >
                <Lock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">{ACCESS_LOST_TEXT[accessLost]}</span>
                {accessLost === 'signed_out' ? (
                  <a
                    href={`/signin?next=${encodeURIComponent(window.location.pathname + window.location.search)}`}
                    className="inline-flex min-h-11 items-center font-medium text-accent underline-offset-2 hover:underline lg:min-h-0"
                    data-sw-chat-access-signin="true"
                  >
                    Sign in
                  </a>
                ) : null}
              </p>
            </div>
          ) : hostedBlocked ? (
            <div className="shrink-0 p-3" data-sw-chat-blocked={hostedBlocked.code || 'true'}>
              <p
                className="flex items-start gap-2 rounded-lg border border-line bg-surface-2/60 px-3 py-2.5 text-ui text-muted"
                role="note"
              >
                <Lock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  {hostedBlocked.reason || 'You cannot message this agent right now.'}
                  {hostedBlocked.code === 'agent_offline' ? ' Chat needs it online; a comment sent to it waits until it is back.' : ''}
                </span>
              </p>
              {/* Never switched for the person: another agent only when they choose it. */}
              {['agent_offline', 'agent_gone'].includes(hostedBlocked.code) && otherAgent ? (
                <button
                  type="button"
                  disabled={selectingProfile}
                  onClick={async () => {
                    if (await chooseProfile(otherAgent.id)) setNotice({ tone: 'info', text: switchedNote(otherAgent.label) })
                  }}
                  className="mt-2 inline-flex min-h-11 items-center rounded-md border border-line bg-surface px-3 text-sm font-medium text-fg outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60 lg:min-h-8"
                  data-sw-chat-ask-other={otherAgent.id}
                >
                  Ask {otherAgent.label} instead
                </button>
              ) : null}
            </div>
          ) : needsOwner ? (
            <div className="shrink-0 p-3" data-sw-chat-needs-owner="true">
              <p
                className="flex items-start gap-2 rounded-lg border border-line bg-surface-2/60 px-3 py-2.5 text-ui text-muted"
                role="note"
              >
                <Lock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{OWNER_ONLY}</span>
              </p>
              {notice && notice.text !== OWNER_ONLY ? (
                <p
                  className={cn('mt-2 text-xs', notice.tone === 'bad' ? 'text-bad' : 'text-muted')}
                  role={notice.tone === 'bad' ? 'alert' : 'status'}
                >
                  {notice.text}
                </p>
              ) : null}
            </div>
          ) : (
            <Composer
              agentName={agent?.label || null}
              touch={touch}
              notice={notice}
              dictation={dictation}
              showStarters={showStarters}
              followUps={followUps}
              comment={comment}
              draft={draft}
              onDraft={setDraft}
              attachments={attachments}
              onRemoveAttachment={(id) => setAttachments((current) => current.filter((entry) => entry.id !== id))}
              mentions={mentions}
              candidates={candidates}
              onMention={addMention}
              onRemoveMention={removeMention}
              commands={commands}
              onCommand={runCommand}
              files={files}
              onRemoveFile={(item) => setFiles((current) => current.filter((entry) => entry.id !== item.id))}
              queue={threadQueue}
              onEditQueued={editQueued}
              onRemoveQueued={(item) => setQueue((current) => current.filter((entry) => entry.id !== item.id))}
              help={help}
              onCloseHelp={() => setHelp(false)}
              usage={usage}
              options={agentOptions.options}
              optionsLoading={agentOptions.loading}
              onChooseOption={agentOptions.choose}
              permission={permissionState}
              onChoosePermission={onChoosePermission}
              manageHref={hostedManageHref}
              onSubmit={send}
              // A shared thread that answers mentions only: Send to agent, and the line that says so.
              respond={selectedThread?.respond || null}
              onAsk={() => send(draft, false, true)}
              onStop={stop}
              onMicCancel={() => {
                dictation.cancel()
                setDraft(dictationBase.current)
              }}
              onMicSend={() => {
                // Stop now and send what is in the box once the mic is off.
                dictation.cancel()
                sendAfterVoice.current = true
              }}
              onMic={() => {
                if (dictation.listening) dictation.stop()
                else {
                  speaker.stop()
                  dictationBase.current = draft
                  dictation.start()
                }
              }}
              addFiles={addFiles}
              vision={vision}
              running={running}
              turnRunning={Boolean(run) || remoteRunning}
              selectingProfile={selectingProfile}
              captureFor={captureFor}
              attachElement={attachElement}
              attachPage={attachPage}
              focused={focused}
              focusedPage={focusedPage}
              pageItems={pageItems}
              viewport={viewport}
            />
          )}
          {dragging ? (
            <div className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-lg border-2 border-dashed border-accent bg-accent/10 text-sm font-medium text-fg">
              {vision ? 'Drop images or text files to attach' : 'Drop text files to attach'}
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
