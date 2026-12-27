import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import type { SessionUser } from '../../lib/github/types'
import type { SyncState } from '../../lib/github-sync'

/** Props for the GitHub part of the top bar. Plain data and callbacks only. */
export interface SyncHeaderProps {
  phase: SyncState['phase']
  user: SessionUser | null
  source: SyncState['source']
  /** Sentence to show, or null when there is nothing to report. */
  errorText: string | null
  /** Exact installation settings page, or the repo integrations page. */
  accessUrl?: string | null
  diagnostic?: string
  /** 'info' for messages that don't block work (e.g. builds hidden); defaults to 'error'. */
  errorTone?: 'error' | 'info'
  /** True while access is re-checked in the background; replaces Retry with a quiet note. */
  checking?: boolean
  /** Layout classes for the fixed header status slot. */
  className?: string
  /** Retry handler; null hides the Retry action. */
  onRetry: (() => void) | null
  /** SHA of the newer GitHub version, set while phase is remote-changed. */
  remoteSha: string | null
  onApplyRemote(): void
  onDismiss(): void
}

/** The GitHub mark, sized to the surrounding text. */
export function GitHubMark() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}

/**
 * Sign-in button shown on the left of the top bar while signed out.
 * @param props - The click handler.
 * @returns The button.
 */
export function SignInButton({ onSignIn }: { onSignIn(): void }) {
  return (
    <button
      type="button"
      onClick={onSignIn}
      title="Sign in with GitHub to push changes"
      className="flex shrink-0 items-center gap-1.5 whitespace-nowrap border border-accent-primary px-2.5 py-1 text-sm text-primary hover:bg-hover max-sm:text-xs"
    >
      <GitHubMark />
      <span>Sign in with GitHub</span>
    </button>
  )
}

/**
 * The header status slot: the source line, or an error / remote-changed notice with its actions.
 * It is a single flexible row item that truncates, so it never wraps the header. The signed-out
 * sign-in button is rendered separately with SignInButton.
 * @param props - Sync state and actions.
 * @returns The header items.
 */
export function SyncHeader({
  phase,
  user,
  source,
  errorText,
  errorTone = 'error',
  checking = false,
  className = '',
  accessUrl,
  diagnostic,
  onRetry,
  remoteSha,
  onApplyRemote,
  onDismiss,
}: SyncHeaderProps) {
  const [confirmRemote, setConfirmRemote] = useState(false)
  const loadRemote = () => {
    if (confirmRemote) {
      onApplyRemote()
      setConfirmRemote(false)
    } else setConfirmRemote(true)
  }
  // One status slot that always sits in the header row: it truncates instead of wrapping, so an
  // error never changes the header height or pushes the board down. Actions never truncate.
  const remoteChanged = phase === 'remote-changed' && remoteSha !== null
  const tone = errorText
    ? errorTone === 'error'
      ? 'text-[var(--status-error)]'
      : 'text-secondary'
    : remoteChanged
      ? 'text-[var(--status-warning)]'
      : 'text-muted'
  const action = 'shrink-0 py-1 underline underline-offset-4 hover:text-primary'
  const quiet = 'shrink-0 py-1 text-muted hover:text-primary'
  // Loading the remote version must stay reachable even while an error is showing.
  const remoteActions = remoteChanged ? (
    <>
      <button type="button" onClick={loadRemote} className={action}>
        {confirmRemote ? 'Discard edits & load remote' : 'Load remote'}
      </button>
      {confirmRemote ? (
        <button type="button" className={quiet} onClick={() => setConfirmRemote(false)}>
          Cancel
        </button>
      ) : null}
    </>
  ) : null
  let body: React.ReactNode = null
  if (errorText && !(remoteChanged && confirmRemote)) {
    body = (
      <>
        <span
          className="min-w-0 truncate"
          title={diagnostic ? `${errorText}\n\n${diagnostic}` : errorText}
        >
          {errorText}
        </span>
        {remoteActions}
        {accessUrl ? (
          <a href={accessUrl} target="_blank" rel="noreferrer" className={action}>
            Manage access
          </a>
        ) : null}
        {checking ? (
          <span className="shrink-0 text-muted" aria-live="polite">
            Checking…
          </span>
        ) : onRetry ? (
          <button type="button" onClick={onRetry} className={action}>
            Retry
          </button>
        ) : null}
        <button type="button" onClick={onDismiss} className={quiet}>
          Dismiss
        </button>
      </>
    )
  } else if (remoteChanged) {
    const label = `Changed on GitHub (${remoteSha.slice(0, 7)})`
    body = (
      <>
        <span className="min-w-0 truncate" title={label}>
          {label}
        </span>
        {remoteActions}
      </>
    )
  } else if (phase === 'loading') {
    body = <span className="truncate">Loading…</span>
  } else if (user && source) {
    const label = source.fromCache ? 'Using cached GitHub keymap' : 'Synced with GitHub'
    body = (
      <span className="truncate" title={label}>
        {label}
      </span>
    )
  }
  return (
    <div
      role={(errorText && errorTone === 'error') || remoteChanged ? 'alert' : 'status'}
      aria-busy={checking || undefined}
      data-header-notice={errorText || remoteChanged ? '' : undefined}
      className={`flex min-h-7 max-sm:not-data-header-notice:hidden min-w-0 flex-1 items-center gap-2 text-xs whitespace-nowrap lg:justify-end ${tone} ${className}`}
    >
      {body}
    </div>
  )
}

/**
 * The signed-in account: a square avatar and login that opens a small menu.
 * @param props - The user and the menu actions.
 * @returns The account button and its menu.
 */
export function AccountMenu({
  user,
  onReload,
  onSignOut,
}: {
  user: SessionUser
  onReload(): void
  onSignOut(): void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  const choose = (action: () => void) => {
    setOpen(false)
    action()
  }
  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        aria-label={`GitHub account: ${user.login}`}
        title={user.login}
        className="flex max-w-36 items-center gap-2 px-1 py-1 text-sm text-secondary hover:text-primary max-sm:text-xs"
      >
        <img
          src={user.avatarUrl}
          alt=""
          width={20}
          height={20}
          className="size-5 shrink-0 rounded-none"
        />
        <span className="truncate">{user.login}</span>
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-30 mt-1 flex min-w-44 flex-col border border-subtle bg-raised py-1 text-sm sm:right-auto sm:left-0"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => choose(onReload)}
            className="px-3 py-1.5 text-left text-secondary hover:text-primary"
          >
            Reload from GitHub
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => choose(onSignOut)}
            className="px-3 py-1.5 text-left text-secondary hover:text-primary"
          >
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  )
}
