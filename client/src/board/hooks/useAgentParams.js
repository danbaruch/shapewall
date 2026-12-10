import { useCallback, useEffect, useRef } from 'react'
import { STATIC, api } from '../../lib/api'
import { DEMO } from '../../lib/demo'
import { chatParamFor, defaultChatThread, lastChatParam, newChatId, rememberChatParam, threadForChatParam } from '../../chat/threads'

// Where the page is now: a reopen that resolves after the person moved on
// (another board, another panel, another chat) changes nothing.
const here = () => (typeof window === 'undefined' ? '' : `${window.location.pathname}${window.location.search}`)

// The agent chat and the settings dialogs: whether this board offers them,
// and which one the URL opens (`chat`, `settings`).
export function useAgentParams({ boardId, info, params, updateParams }) {
  // Chat: on a live board whose server offers it (not static exports, not
  // read-only boards). `chat=board`, `chat=c<comment id>` or `chat=chat-<id>` (a New chat) picks the thread.
  const chatAvailable = !STATIC && Boolean(info?.agent) && !(info?.remote?.noRemoteChat && info?.remote?.kind !== 'host')
  const chatParam = params.get('chat') || ''
  const chatThread = !chatAvailable ? null : threadForChatParam(chatParam)
  // Settings > Agent: only for a browser on the machine that serves the board
  // (the server says so in info.agent.settingsEditable). `settings=agent`.
  const settingsAvailable = Boolean(info?.agent?.settingsEditable || info?.agent?.settingsReadonly)
  const localSettingsAvailable = !STATIC && !DEMO && !info?.consoleUrl && !info?.workspace && !info?.hosted && !info?.guest
  const generalSettingsOpen = localSettingsAvailable && params.get('settings') === 'general'
  const settingsOpen = settingsAvailable && params.get('settings') === 'agent'
  const openSettings = useCallback(() => updateParams({ settings: 'agent' }), [updateParams])
  // Reopening the chat (the Agent toggle, the phone menu, the palette) goes
  // back to the thread that was open last on this board in this tab. With
  // none, it opens the person's own private chat (their most recent one, else
  // a new one that the server keeps only once they write in it): the shared
  // Board chat is one pick away in chat history. The thread list is read
  // first; whatever the person does meanwhile (another chat, another panel,
  // another board) wins over the answer (`opened`, the page address).
  useEffect(() => {
    if (chatThread) rememberChatParam(boardId, chatParamFor(chatThread))
  }, [boardId, chatThread])
  const opened = useRef(0)
  useEffect(() => {
    opened.current += 1
  }, [boardId])
  const reopenChat = useCallback(async () => {
    const remembered = lastChatParam(boardId)
    opened.current += 1
    if (remembered) return updateParams({ chat: remembered, checks: null, cv: null })
    const ticket = opened.current
    const at = here()
    let threadId
    try {
      const data = await api.get(`/api/agent/boards/${encodeURIComponent(boardId)}/threads`)
      threadId = defaultChatThread(data?.threads)
    } catch {
      // The list could not be read: a new chat still opens.
      threadId = newChatId()
    }
    if (ticket !== opened.current || at !== here()) return undefined
    return updateParams({ chat: chatParamFor(threadId), checks: null, cv: null })
  }, [boardId, updateParams])
  const openChat = useCallback(
    (threadId) => {
      opened.current += 1
      updateParams({ chat: chatParamFor(threadId), checks: null, cv: null })
    },
    [updateParams],
  )
  return {
    chatAvailable,
    chatThread,
    reopenChat,
    settingsAvailable,
    localSettingsAvailable,
    generalSettingsOpen,
    settingsOpen,
    openSettings,
    openChat,
  }
}
