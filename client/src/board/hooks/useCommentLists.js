import { useMemo } from 'react'
import { narrowComments } from '../flow'
import { journeyPages } from '../../../../src/journey-paths.js'

// The comments to show: narrowed by search, state and mention, then by the
// Open/Resolved filter and the journey; their pins by card; the counts.
export function useCommentLists({
  comments,
  query,
  stateFilter,
  mentionFilter,
  people = [],
  titleOfPage,
  filter,
  journey,
  journeyComments,
}) {
  const narrowedWithoutMention = useMemo(
    () => narrowComments(comments, { query, state: stateFilter, mention: null, people, titleOf: titleOfPage }),
    [comments, people, query, stateFilter, titleOfPage],
  )
  const narrowedComments = useMemo(
    () =>
      mentionFilter
        ? narrowComments(narrowedWithoutMention, { query: '', state: null, mention: mentionFilter, people, titleOf: titleOfPage })
        : narrowedWithoutMention,
    [mentionFilter, narrowedWithoutMention, people, titleOfPage],
  )
  const inJourney = useMemo(
    () => (journeyComments && journey ? new Set(journey.pages || journeyPages(journey.steps)) : null),
    [journey, journeyComments],
  )
  const tabComments = useMemo(
    () =>
      narrowedWithoutMention.filter(
        (comment) => (filter === 'all' || comment.status === filter) && (!inJourney || inJourney.has(comment.pageId)),
      ),
    [narrowedWithoutMention, filter, inJourney],
  )
  const visibleComments = useMemo(
    () =>
      narrowedComments.filter(
        (comment) => (filter === 'all' || comment.status === filter) && (!inJourney || inJourney.has(comment.pageId)),
      ),
    [narrowedComments, filter, inJourney],
  )
  const pinsByTarget = useMemo(() => {
    const map = new Map()
    for (const comment of visibleComments) {
      const key = `${comment.pageId}|${comment.viewport}`
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(comment)
    }
    return map
  }, [visibleComments])
  const counts = {
    open: narrowedComments.filter((item) => item.status === 'open').length,
    resolved: narrowedComments.filter((item) => item.status === 'resolved').length,
  }
  return { narrowedComments, tabComments, visibleComments, pinsByTarget, counts }
}
