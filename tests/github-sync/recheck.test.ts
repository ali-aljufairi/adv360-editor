import { describe, expect, it, vi } from 'vitest'
import { createSyncStore } from '../../src/lib/github-sync/store'
import type { LoadedConfig, RepositoryAccess } from '../../src/lib/github/types'

const config: LoadedConfig = {
  profileId: 'p',
  owner: 'ali',
  repo: 'config',
  branch: 'V3.0',
  headSha: 'head',
  files: { a: 'a' },
  loadedAt: '',
}
const access = (reason: RepositoryAccess['reason']): RepositoryAccess => ({
  reason,
  message: reason === 'ready' ? null : `blocked: ${reason}`,
  canPush: reason === 'ready' || reason === 'actions-readonly',
  canReadBuilds: reason === 'ready',
  settingsUrl: 'https://github.com/settings/installations/1',
})

function setup(initial: RepositoryAccess['reason']) {
  let clock = 0
  let current = access(initial)
  let loadError: Error | null = null
  const deps = {
    profileId: 'p',
    branch: 'V3.0',
    getSession: vi.fn(async () => ({ login: 'ali', name: null, avatarUrl: '' })),
    loadConfig: vi.fn(async () => {
      if (loadError) throw loadError
      return config
    }),
    commitChanges: vi.fn(),
    getBuildStatus: vi.fn(async () => ({ commitSha: 'head', run: null, artifacts: [] })),
    getRepositoryAccess: vi.fn(async () => current),
    now: () => new Date(clock),
    setTimeout: vi.fn(),
    onLoaded: vi.fn(),
  }
  return {
    deps,
    store: createSyncStore(deps),
    grant: (reason: RepositoryAccess['reason']) => {
      current = access(reason)
    },
    failLoad: (error: Error | null) => {
      loadError = error
    },
    tick: (ms: number) => {
      clock += ms
    },
  }
}

describe('recheckAccess', () => {
  it('heals a blocked repository once access is granted, without a manual retry', async () => {
    const { store, grant, deps } = setup('repo-not-selected')
    await store.init()
    expect(store.getSnapshot().access?.reason).toBe('repo-not-selected')
    grant('ready')
    await store.recheckAccess()
    expect(store.getSnapshot().access?.reason).toBe('ready')
    expect(store.getSnapshot().checkingAccess).toBe(false)
    expect(deps.getRepositoryAccess).toHaveBeenCalledTimes(2)
  })

  it('does nothing when nothing is blocked', async () => {
    const { store, deps } = setup('ready')
    await store.init()
    await store.recheckAccess()
    expect(deps.getRepositoryAccess).toHaveBeenCalledTimes(1)
    expect(deps.loadConfig).toHaveBeenCalledTimes(1)
  })

  it('keeps the loaded config when the access check fails and retries on focus', async () => {
    const { store, deps } = setup('ready')
    deps.getRepositoryAccess.mockRejectedValueOnce(new Error('rate-limited: GitHub API'))
    await store.init()
    expect(store.getSnapshot()).toMatchObject({
      phase: 'ready',
      source: { headSha: 'head' },
      error: null,
      accessError: { code: 'rate-limited' },
    })

    await store.recheckAccess()
    expect(store.getSnapshot()).toMatchObject({ access: { canPush: true }, accessError: null })
    expect(deps.onLoaded).toHaveBeenCalledTimes(1)
  })

  it('leaves repository data loaded while denying commits with a missing installation', async () => {
    const { store, deps } = setup('not-installed')
    await store.init()
    await store.commit({ message: 'Change binding', changedFiles: { a: 'b' } })
    expect(store.getSnapshot()).toMatchObject({ phase: 'ready', source: { headSha: 'head' } })
    expect(deps.commitChanges).not.toHaveBeenCalled()
  })

  it('allows a push without Actions permission and starts build polling after access is granted', async () => {
    const { store, deps, grant } = setup('actions-readonly')
    deps.commitChanges.mockResolvedValueOnce({ branch: 'editor/test', commitSha: 'pushed' })
    await store.init()
    await store.commit({ message: 'Change binding', changedFiles: { a: 'b' }, branch: 'editor/test' })
    expect(deps.getBuildStatus).not.toHaveBeenCalled()

    grant('ready')
    deps.loadConfig.mockResolvedValueOnce({ ...config, branch: 'editor/test', headSha: 'pushed' })
    await store.recheckAccess(true)
    expect(deps.getBuildStatus).toHaveBeenCalledWith({ profileId: 'p', commitSha: 'pushed' })
  })

  it('throttles focus re-checks but lets Retry force one', async () => {
    const { store, deps, tick } = setup('not-installed')
    await store.init()
    await store.recheckAccess()
    await store.recheckAccess()
    expect(deps.getRepositoryAccess).toHaveBeenCalledTimes(2)
    await store.recheckAccess(true)
    expect(deps.getRepositoryAccess).toHaveBeenCalledTimes(3)
    tick(3000)
    await store.recheckAccess()
    expect(deps.getRepositoryAccess).toHaveBeenCalledTimes(4)
  })

  it('recovers from a failed first load (forbidden) when focus returns', async () => {
    const { store, failLoad, grant } = setup('repo-not-selected')
    failLoad(new Error('forbidden: no access'))
    await store.init()
    expect(store.getSnapshot().phase).toBe('error')
    failLoad(null)
    grant('ready')
    await store.recheckAccess()
    expect(store.getSnapshot().phase).toBe('ready')
    expect(store.getSnapshot().error).toBeNull()
    expect(store.getSnapshot().source?.headSha).toBe('head')
  })

  it('reports checkingAccess while the re-check runs', async () => {
    const { store, grant } = setup('suspended')
    await store.init()
    grant('ready')
    const seen: boolean[] = []
    const unsubscribe = store.subscribe(() => seen.push(store.getSnapshot().checkingAccess))
    await store.recheckAccess()
    unsubscribe()
    expect(seen[0]).toBe(true)
    expect(seen.at(-1)).toBe(false)
  })
})
