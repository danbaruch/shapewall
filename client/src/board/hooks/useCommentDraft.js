import { useEffect, useRef } from 'react'
import { api } from '../../lib/api'
import { saveAuthor } from '../../lib/utils'
import { imagesPayload, useImageDraft } from '../commentImages'
import { drawing, drawingPayload } from '../drawing'
import { viewportLabel } from '../viewports'
import { frameKey } from '../commentSide'
import { anchorName } from '../../../../src/capture/element-name.js'

// The new comment being written (`draft`, placed by a click in comment mode):
// saving it, the line that says where it goes, and the composer's props.
// `media`: who may attach images and draw ({ attach, draw, attachNote }),
// and `pageImage(pageId, viewport, env)` -> { src, native } for the phone's
// drawing sheet. `envTitle(id)` names a compare side, for the line that
// says where the comment goes.
export function useCommentDraft({
  draft,
  setDraft,
  busy,
  setBusy,
  commentsUrl,
  applyComment,
  markSeen,
  setLocalName,
  setNotice,
  updateParams,
  filter,
  targetTitle,
  people,
  info,
  media = { attach: false, draw: false, attachNote: null },
  pageImage = () => null,
  envTitle = (id) => id,
  // After a Post: the board opens the new thread and leaves comment mode.
  onPosted = null,
}) {
  const images = useImageDraft({ enabled: media.attach })
  // A compare card shows a page twice: the drawing is on the side the draft is on.
  const drawKey = draft ? frameKey(draft.pageId, draft.viewport, draft.environment) : null
  // The composer's drawing lives with the draft: it starts with it, starts
  // over when the draft moves to another frame, and ends with it.
  useEffect(() => {
    if (!drawKey || !media.draw) {
      drawing.end('composer')
      return
    }
    if (drawing.get()?.owner === 'composer') drawing.moveTo(drawKey, 'composer')
    else drawing.start(drawKey, 'composer')
  }, [drawKey, media.draw])
  const { clear: clearImages } = images
  useEffect(() => {
    if (!draft) clearImages()
  }, [draft, clearImages])
  useEffect(() => () => drawing.end('composer'), [])

  // This comment's POST is out: a second Send (a double click, or the board's
  // shared busy flag turned off by another action) never posts it twice.
  const saving = useRef(false)
  const saveDraft = async () => {
    if (!draft || busy || saving.current || images.reading) return
    const session = drawing.get()
    const shapes = session?.owner === 'composer' && session.key === drawKey ? session.shapes : []
    const attached = imagesPayload(images.images)
    // A drawing or an image can be the whole comment.
    if (!draft.body.trim() && !shapes.length && !attached.length) return
    saving.current = true
    setBusy(true)
    try {
      const author = (draft.author || '').trim()
      saveAuthor(author)
      const { comment } = await api.post(commentsUrl, {
        pageId: draft.pageId,
        viewport: draft.viewport,
        x: draft.x,
        y: draft.y,
        body: draft.body,
        author,
        ...(draft.anchor ? { anchor: draft.anchor } : {}),
        // Placed on one side of a compare card: the environment it is on.
        ...(draft.environment ? { environment: draft.environment } : {}),
        ...(attached.length ? { images: attached } : {}),
        ...(shapes.length ? { drawing: drawingPayload(shapes) } : {}),
      })
      drawing.end('composer')
      setDraft(null)
      setLocalName(author)
      applyComment(comment)
      markSeen(comment)
      // The new thread opens and comment mode turns off, on desktop and on a
      // phone alike (B-28): the next click reads the thread, not a new pin.
      updateParams({ c: comment.id, filter: filter === 'all' ? 'all' : null })
      onPosted?.(comment)
    } catch (error) {
      // An image the server refused: said under the images, where it belongs.
      if (/image/.test(error.code || '')) images.setError(error.message || 'An image was not accepted.')
      else setNotice({ tone: 'bad', text: error.message || 'The comment was not saved.' })
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  // What the comment is attached to, in plain words: the picked element
  // ("Heading · Notes that keep up…"), or the spot on a screenshot.
  const draftTarget = draft ? (draft.anchor ? draft.target || anchorName(draft.anchor) : `a spot on ${targetTitle(draft.pageId)}`) : ''
  const draftDescription = draft
    ? [
        targetTitle(draft.pageId),
        viewportLabel(draft.viewport),
        // Compare mode: which side it goes on.
        draft.environment ? envTitle(draft.environment) : null,
        draft.anchor ? draftTarget : `${Math.round(draft.x)}% across, ${Math.round(draft.y)}% down`,
      ]
        .filter(Boolean)
        .join(' · ')
    : ''
  const composerProps = {
    draft,
    onChange: (patch) => setDraft((current) => (current ? { ...current, ...patch } : current)),
    onSubmit: saveDraft,
    onCancel: () => setDraft(null),
    busy,
    people,
    hosted: Boolean(info?.hosted),
    signedInAs: info?.user?.name || null,
    media: {
      ...media,
      images,
      owner: 'composer',
      page: draft && media.draw ? pageImage(draft.pageId, draft.viewport, draft.environment || null) : null,
      pageTitle: draft ? targetTitle(draft.pageId) : '',
    },
  }
  return { draftDescription, draftTarget, composerProps }
}
