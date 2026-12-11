// Workspace settings: the name, share links on or off (admins), when the
// workspace asks for a passkey again (owners, ./step-up.jsx), leaving,
// and deleting the workspace (the owner, with the name typed back).

import { useState } from 'react'
import { Bot, DoorOpen, Download, Globe, Link2, Pencil, PencilLine, Trash2 } from 'lucide-react'
import { Button, Dialog, Input, Spinner, Tooltip } from '../../components/ui'
import {
  Card,
  CardHeader,
  ConfirmDialog,
  DangerButton,
  DangerCard,
  Field,
  FormError,
  Notice,
  PageHeader,
  Switch,
  WorkspaceBadge,
  demoNote,
} from '../components'
import { DEMO } from '../../lib/demo'
import { api, download, wsUrl } from '../lib/api'
import { useAction, useSession, useToast } from '../state'
import { useWorkspace } from './workspace'
import { leaveTo } from '../lib/router'
import { StepUpCard } from './step-up'

export function SettingsSection() {
  const { data, isAdmin, isOwner, workspaceId, reload } = useWorkspace()
  const { me, refresh } = useSession()
  const toast = useToast()
  // The name being typed in the Rename dialog (null: closed), as for a project.
  const [renaming, setRenaming] = useState(null)
  const rename = useAction()
  const share = useAction()
  const memberAgentsSwitch = useAction()
  const publicSwitch = useAction()
  const leave = useAction()
  const destroy = useAction()
  const exporter = useAction()
  const [leaving, setLeaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  // Turning share links, public projects, or member agents off stops active access at once: ask first.
  const [turningOff, setTurningOff] = useState(null) // 'shares' | 'public' | 'memberAgents'
  const owners = data.members.filter((item) => item.role === 'owner').length
  const lastOwner = isOwner && owners <= 1
  const shareOn = data.workspace.settings.shareLinks
  const memberAgentsOn = data.workspace.settings.memberAgents !== false
  // Older servers (and the demo) have no public projects.
  const publicSupported = Boolean(data.features?.publicProjects)
  const publicOn = Boolean(data.workspace.settings.publicProjects)
  // The demo keeps its main workspace, so there is always something to look at.
  const deletable = data.features?.deleteWorkspace !== false

  const setShareLinks = (next) =>
    share.run(async () => {
      await api.patch(wsUrl(workspaceId, '/settings'), { shareLinks: next })
      await reload()
      setTurningOff(null)
      toast(next ? 'Share links are on' : 'Share links are off. Every link stopped working.')
    })
  const setMemberAgents = (next) =>
    memberAgentsSwitch.run(async () => {
      await api.patch(wsUrl(workspaceId, '/settings'), { memberAgents: next })
      await reload()
      setTurningOff(null)
      toast(next ? 'Members can connect their own agents' : 'Member-connected agents are off. Active member agents were paused.')
    })
  const setPublicProjects = (next) =>
    publicSwitch.run(async () => {
      await api.patch(wsUrl(workspaceId, '/public-projects'), { enabled: next })
      await reload()
      setTurningOff(null)
      toast(next ? 'Public projects are on' : 'Public projects are off. Every public URL was cleared.')
    })

  const renamedTo = (renaming || '').replace(/\s+/g, ' ').trim()
  const renameProblem = renamedTo ? (renamedTo.length > 80 ? 'At most 80 characters.' : null) : 'Give it a name.'
  const saveRename = () =>
    rename.run(async () => {
      await api.patch(wsUrl(workspaceId), { name: renamedTo })
      await Promise.all([reload(), refresh()])
      setRenaming(null)
      toast(`Renamed the workspace to ${renamedTo}`)
    })

  return (
    <>
      <PageHeader
        title="Workspace settings"
        badge={<WorkspaceBadge />}
        description="What applies to everyone in this workspace. A switch saves at once; turning one off asks first."
      />
      <div className="grid gap-5">
        <Card>
          <CardHeader
            icon={PencilLine}
            title="Name"
            description={
              isAdmin ? 'Shown to members, in invites and to guests of share links.' : 'Only admins and owners can rename the workspace.'
            }
            actions={
              isAdmin ? (
                <Button
                  size="touch"
                  className="lg:h-9"
                  onClick={() => {
                    rename.setError(null)
                    setRenaming(data.workspace.name)
                  }}
                  data-sw-rename-workspace
                >
                  <Pencil size={13} aria-hidden="true" /> Rename
                </Button>
              ) : null
            }
          />
          <p className="px-4 py-4 text-sm font-medium text-fg sm:px-5" data-sw-settings-name>
            {data.workspace.name}
          </p>
        </Card>
        <Dialog
          open={renaming !== null}
          onClose={() => (rename.busy ? null : setRenaming(null))}
          title="Rename workspace"
          description="Its projects, members, tokens and links stay the same."
          wrapDescription
          size="md"
          footer={
            <>
              <Button size="touch" className="lg:h-9" onClick={() => setRenaming(null)} disabled={rename.busy}>
                Cancel
              </Button>
              <Button
                size="touch"
                variant="default"
                className="lg:h-9"
                onClick={saveRename}
                disabled={rename.busy || Boolean(renameProblem) || renamedTo === data.workspace.name}
                data-sw-rename-workspace-save
              >
                {rename.busy ? <Spinner /> : null} Save
              </Button>
            </>
          }
        >
          <form
            className="space-y-3 p-5"
            onSubmit={(event) => {
              event.preventDefault()
              if (!rename.busy && !renameProblem && renamedTo !== data.workspace.name) saveRename()
            }}
          >
            <Field label="Workspace name" error={renaming !== null && renameProblem ? renameProblem : null}>
              {(field) => (
                <Input
                  {...field}
                  size="touch"
                  className="lg:h-9"
                  value={renaming || ''}
                  maxLength={80}
                  autoComplete="off"
                  onChange={(event) => setRenaming(event.target.value)}
                  data-sw-rename-workspace-input
                />
              )}
            </Field>
            <FormError error={rename.error} />
          </form>
        </Dialog>

        <Card data-sw-settings-shares>
          <CardHeader
            icon={Link2}
            title="Share links"
            info="Each link reaches one project, expires, can have a passcode and can be revoked."
            description="Let admins share a project's boards with people outside the workspace, view-only or with guest comments."
            actions={
              isAdmin ? (
                <Switch
                  checked={shareOn}
                  label="Share links"
                  disabled={share.busy}
                  onChange={(next) => {
                    share.setError(null)
                    if (next) setShareLinks(true)
                    else setTurningOff('shares')
                  }}
                />
              ) : null
            }
          />
          <div className="space-y-2 px-4 py-4 text-sm text-muted sm:px-5">
            <p>
              {shareOn
                ? 'On. Turning this off stops every link at once; turning it back on restores the ones still valid.'
                : isAdmin
                  ? 'Off. No share link works in this workspace.'
                  : 'Off. No share link works in this workspace. An admin can turn them on.'}
            </p>
            {turningOff === 'shares' ? null : <FormError error={share.error} />}
          </div>
        </Card>

        {publicSupported ? (
          <Card data-sw-settings-public>
            <CardHeader
              icon={Globe}
              title="Public projects"
              info="Public boards are view-only and not indexed by search engines."
              description="Let the owner put a project on the open web: anyone with its URL can view the boards and comments, and change nothing."
              actions={
                isOwner || (isAdmin && publicOn) ? (
                  <Switch
                    checked={publicOn}
                    label="Public projects"
                    disabled={publicSwitch.busy}
                    onChange={(next) => {
                      publicSwitch.setError(null)
                      if (next) setPublicProjects(true)
                      else setTurningOff('public')
                    }}
                  />
                ) : null
              }
            />
            <div className="space-y-2 px-4 py-4 text-sm text-muted sm:px-5">
              <p>
                {publicOn
                  ? 'On. An owner makes a project public on its page. Turning this off clears every public URL for good.'
                  : isOwner
                    ? 'Off. Each project still stays private until you make it public.'
                    : 'Off. Only an owner can turn public projects on.'}
              </p>
              {turningOff === 'public' ? null : <FormError error={publicSwitch.error} />}
            </div>
          </Card>
        ) : null}

        <Card data-sw-settings-member-agents>
          <CardHeader
            icon={Bot}
            title="Member-connected agents"
            info="Each agent starts usable only by the person who connected it and obeys every project's guardrails. Only that person can widen who may use it; admins and owners can always narrow or revoke it."
            description={demoNote("Let members connect their own machine's coding agent.")}
            actions={
              isOwner ? (
                <Tooltip content={DEMO ? 'Not available in the demo; requires a real Shapewall server.' : null}>
                  <Switch
                    checked={memberAgentsOn}
                    label="Member-connected agents"
                    disabled={memberAgentsSwitch.busy || DEMO}
                    onChange={(next) => {
                      memberAgentsSwitch.setError(null)
                      if (next) setMemberAgents(true)
                      else setTurningOff('memberAgents')
                    }}
                    data-sw-settings-member-agents-toggle
                  />
                </Tooltip>
              ) : null
            }
          />
          <div className="space-y-2 px-4 py-4 text-sm text-muted sm:px-5">
            <p>
              {memberAgentsOn
                ? 'On. Members manage only their own agents. Turning this off pauses them at once.'
                : isOwner
                  ? 'Off. Only admins and owners can connect agents in this workspace.'
                  : 'Off. Only admins and owners can connect agents in this workspace. An owner can turn this on.'}
            </p>
            {turningOff === 'memberAgents' ? null : <FormError error={memberAgentsSwitch.error} />}
          </div>
        </Card>

        <StepUpCard />

        {isAdmin ? (
          <Card data-sw-settings-export>
            <CardHeader
              icon={Download}
              title="Export"
              description={demoNote(
                "A zip of the workspace: members, projects, every board's pages and screenshots, comments and the audit log. No secrets.",
              )}
              actions={
                <Tooltip content={DEMO ? 'Not available in the demo; workspace exports require a real Shapewall server.' : null}>
                  <Button
                    size="touch"
                    variant="secondary"
                    disabled={exporter.busy || DEMO}
                    onClick={() =>
                      exporter.run(async () => {
                        const saved = await download('POST', wsUrl(workspaceId, '/export'), {}, 'shapewall-export.zip')
                        toast(`Saved ${saved.name}`)
                      })
                    }
                    className="lg:h-9"
                    data-sw-export
                  >
                    {exporter.busy ? <Spinner /> : <Download size={15} aria-hidden="true" />} Download a copy
                  </Button>
                </Tooltip>
              }
            />
            {exporter.error ? (
              <div className="px-4 pb-4 sm:px-5">
                <FormError error={exporter.error} />
              </div>
            ) : null}
          </Card>
        ) : null}

        <DangerCard>
          <CardHeader
            icon={DoorOpen}
            title="Leave workspace"
            description={lastOwner ? 'You are the only owner. Make someone else an owner first.' : 'You lose access to every project here.'}
            actions={
              <Tooltip content={lastOwner ? 'You are the only owner; promote another member to owner before leaving.' : null}>
                <DangerButton
                  onClick={() => {
                    leave.setError(null)
                    setLeaving(true)
                  }}
                  disabled={lastOwner}
                  data-sw-leave-workspace
                >
                  Leave
                </DangerButton>
              </Tooltip>
            }
          />
        </DangerCard>

        {isOwner ? (
          <DangerCard>
            <CardHeader
              icon={Trash2}
              title="Delete workspace"
              description={
                deletable
                  ? 'Every project, board, capture, comment, token, invite, share link and the audit log are deleted. This cannot be undone.'
                  : 'The demo keeps this workspace, so there is always something to look at. On a real server, the owner deletes a workspace here.'
              }
              actions={
                <Tooltip content={!deletable ? 'Disabled in the demo so the sample workspace stays available.' : null}>
                  <DangerButton
                    disabled={!deletable}
                    onClick={() => {
                      destroy.setError(null)
                      setDeleting(true)
                    }}
                    data-sw-delete-workspace
                  >
                    Delete workspace
                  </DangerButton>
                </Tooltip>
              }
            />
            {deletable ? (
              <div className="px-4 py-3 sm:px-5">
                <Notice tone="info">Download a copy first (Export, above) if you may want any of it later.</Notice>
              </div>
            ) : null}
          </DangerCard>
        ) : null}
      </div>

      <ConfirmDialog
        open={turningOff === 'memberAgents'}
        onClose={() => setTurningOff(null)}
        onConfirm={() => setMemberAgents(false)}
        busy={memberAgentsSwitch.busy}
        error={memberAgentsSwitch.error}
        title="Turn member-connected agents off?"
        confirmLabel="Turn off"
        tone="danger"
      >
        <p>
          Every agent connected by a regular member stops working immediately and new member connections are blocked. Turning this back on
          restores non-revoked agents.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={leaving}
        onClose={() => setLeaving(false)}
        title={`Leave ${data.workspace.name}?`}
        confirmLabel="Leave workspace"
        tone="danger"
        busy={leave.busy}
        error={leave.error}
        onConfirm={() =>
          leave.run(async () => {
            await api.delete(wsUrl(workspaceId, `/members/${me.user.id}`))
            leaveTo('/')
          })
        }
      >
        <p>
          You lose access to every project here, and your pending invites, share links and API tokens are revoked. An admin can invite you
          again.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={turningOff === 'shares'}
        onClose={() => setTurningOff(null)}
        title="Turn share links off?"
        confirmLabel="Turn off"
        tone="danger"
        busy={share.busy}
        error={share.error}
        onConfirm={() => setShareLinks(false)}
      >
        <p>
          Every share link in this workspace stops working at once, including for guests who have a board open now. Turning this back on
          restores the links that are not revoked or expired.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={turningOff === 'public'}
        onClose={() => setTurningOff(null)}
        title="Turn public projects off?"
        confirmLabel="Turn off"
        tone="danger"
        busy={publicSwitch.busy}
        error={publicSwitch.error}
        onConfirm={() => setPublicProjects(false)}
      >
        <p>Every public URL in this workspace stops working at once, for everyone you sent one to.</p>
        <p className="text-bad">
          This cannot be undone. The public URLs are cleared for good: turning public projects back on publishes nothing, and a project made
          public again gets a new URL.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title={`Delete ${data.workspace.name}?`}
        confirmLabel="Delete forever"
        tone="danger"
        confirmText={data.workspace.name}
        busy={destroy.busy}
        error={destroy.error}
        onConfirm={() =>
          destroy.run(async () => {
            await api.delete(wsUrl(workspaceId), { confirm: data.workspace.name })
            leaveTo('/')
          })
        }
      >
        <p>
          {data.members.length} {data.members.length === 1 ? 'person loses' : 'people lose'} access, and {data.projects.length}{' '}
          {data.projects.length === 1 ? 'project is' : 'projects are'} deleted with all their boards and comments. API tokens and share
          links stop working.
        </p>
      </ConfirmDialog>
    </>
  )
}
