import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { UserRound, X, RefreshCw, CloudUpload, Download, Trash2 } from 'lucide-react'
import { language } from './locale'
import { PlaylistSelect, type Playlists } from './Library'
import type { Song } from './protocol'

type Account = {
  enabled: boolean
  demo: boolean
  closed: boolean
  clientId?: string
  operator?: string
  contact?: string
  plans: Record<string, number>
  user?: {
    accountKey: string
    nickname: string
    plan: string
    revision: number
    lists: { key: string; name: string; songs: Song[] }[]
  }
}
export const t = (ka: string, en: string) => (language === 'ka' ? ka : en)
function useProfile() {
  const [data, set] = useState<Account>()
  const [error, report] = useState('')
  const [busy, lock] = useState(false)
  const running = useRef(false)
  const requested = useRef(false)
  async function run(action?: { op: string; [key: string]: unknown }, settings = false) {
    if (running.current) {
      if (!action) requested.current = true
      return false
    }
    running.current = true
    lock(true)
    report('')
    try {
      if (action) {
        const res = await fetch('/api/account', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(14000),
          body: JSON.stringify({
            ...action,
            accountKey: data?.user?.accountKey,
            revision: data?.user?.revision,
          }),
        })
        if (!res.ok) {
          if (res.status === 401) set(undefined)
          report(
            res.status === 409
              ? t('სია შეიცვალა. განაახლე და ისევ სცადე.', 'Library changed. Refresh and retry.')
              : res.status === 403
                ? t('შეამოწმე პაკეტის ლიმიტი.', 'Check your plan limit.')
                : res.status === 401
                  ? t('შედი თავიდან.', 'Sign in again.')
                  : t('მოქმედება ვერ შესრულდა.', 'Action failed.'),
          )
          return false
        }
        if (['logout', 'delete'].includes(action.op)) set(undefined)
      }
      const res = await fetch(settings ? '/api/account?settings' : '/api/account', {
        signal: AbortSignal.timeout(10000),
      })
      if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw Error()
      set(await res.json())
      return true
    } catch {
      if (!settings) set(undefined)
      report(t('პროფილთან კავშირი ვერ დამყარდა.', 'Could not refresh profile.'))
      return false
    } finally {
      running.current = false
      lock(false)
      if (requested.current) {
        requested.current = false
        void run()
      }
    }
  }
  useEffect(() => {
    void run(undefined, true)
  }, [])
  return { data, run, busy, error }
}
const Profile = createContext<ReturnType<typeof useProfile> | null>(null)
export function ProfileProvider({ children }: { children: ReactNode }) {
  const profile = useProfile()
  return <Profile.Provider value={profile}>{children}</Profile.Provider>
}
export function useAccount() {
  return useContext(Profile)!
}

type GoogleId = {
  initialize: (opts: { client_id: string; callback: (v: { credential: string }) => void }) => void
  renderButton: (el: HTMLElement, opts: object) => void
}
function GoogleLogin({ id }: { id: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const { run } = useAccount()
  const [failed, fail] = useState(false)
  useEffect(() => {
    const el = ref.current!
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.referrerPolicy = 'origin'
    script.onload = () => {
      if (!el.isConnected) return
      const api = (window as Window & { google?: { accounts: { id: GoogleId } } }).google?.accounts.id
      if (!api) return fail(true)
      api.initialize({ client_id: id, callback: ({ credential }) => void run({ op: 'login', credential }) })
      api.renderButton(el, { type: 'standard', theme: 'outline', size: 'large' })
    }
    script.onerror = () => fail(true)
    document.head.append(script)
    return () => {
      script.remove()
      el.replaceChildren()
    }
  }, [id])
  return <div ref={ref}>{failed && t('Google ვერ ჩაიტვირთა.', 'Could not load Google.')}</div>
}

export function Legal() {
  const { data } = useAccount()
  return (
    <section className="legal">
      <h3>{t('კონფიდენციალურობა', 'Privacy')}</h3>
      <p>
        {t(
          'სტუმარს ანგარიში არ სჭირდება. ბმულის მქონე პირი ღია ოთახში ხედავს სახელებს, მოწყობილობის ტიპს და რიგს. მონაწილეებს შეუძლიათ აუდიოფაილის მიღება. ცარიელი ოთახი დაახლოებით 6 საათში იშლება. მიკროფონს არ ვითხოვთ.',
          'Guests need no account. Anyone with the link to an open room can see names, device types and the queue, and receive uploaded audio. Empty rooms expire after about six hours. We do not request microphone access.',
        )}
      </p>
      <p>
        {t(
          'ბრაუზერი ინახავს პარამეტრებს, ფლეილისტებს და ოთახის აღდგენის მონაცემებს. წასაშლელად გაასუფთავე საიტის მონაცემები. სერვერი ითვლის ოთახებს, კავშირებსა და შეცდომებს. ქსელის მისამართი გამოიყენება მოთხოვნების შესაზღუდად.',
          'Browser storage holds settings, playlists and room recovery data. Clear site data to erase them. The server counts rooms, connections and errors. Network addresses are used for rate limiting.',
        )}
      </p>
      <p>
        {t(
          'Google-ით შესვლისას ვინახავთ ანგარიშის იდენტიფიკატორს, მეტსახელს, პაკეტსა და შენ მიერ შენახულ სიებს. სესიის cookie მოქმედებს 7 დღე. პროფილიდან შეგიძლია წაშალო ანგარიში და მისი სიები. მოწყობილობაზე არსებული ასლები დარჩება. სერვერზე ტრეკის სათაური და შემსრულებელი დაახლოებით 28 დღის შემდეგ იშლება, ვიდეოს ბმული რჩება.',
          'Google sign-in stores your account ID, nickname, plan and lists you explicitly save. The session cookie lasts seven days. Delete your account and server lists from your profile. Device copies remain. Server copies keep video references and drop track titles and artists after about 28 days.',
        )}
      </p>
      <h3>{t('გამოყენების პირობები', 'Terms of use')}</h3>
      <p>
        {t(
          'გააზიარე მხოლოდ ნებადართული მუსიკა. დაიცავი მონაწილეთა პირადი სივრცე. ბეტაში შესაძლებელია შეფერხება და მონაცემების დაკარგვა. შეინახე სარეზერვო ასლი.',
          'Share only music you have permission to use. Respect other listeners. Beta service may be interrupted or lose data. Keep backups.',
        )}
      </p>
      <p>
        {t(
          'ძიებისა და დაკვრისთვის ვიყენებთ YouTube API-ს. Google-ს შეიძლება გადაეცეს ძიება, ვიდეოს ID, IP და cookie-ები. YouTube-ის გამოყენებით ეთანხმები მის პირობებს.',
          'Search and playback use YouTube API Services. Google may receive searches, video IDs, IP addresses and cookies. By using YouTube you agree to its terms.',
        )}
      </p>
      <p>
        <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">
          YouTube Terms
        </a>{' '}
        ·{' '}
        <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">
          Google Privacy
        </a>{' '}
        ·{' '}
        <a href="https://security.google.com/settings/security/permissions" target="_blank" rel="noreferrer">
          Google permissions
        </a>
      </p>
      <p>
        {data?.operator && data.contact ? (
          <>
            {data.operator} · <a href={'mailto:' + data.contact}>{data.contact}</a>
          </>
        ) : (
          t(
            'სამუშაო ვერსია · ოპერატორი და კონტაქტი ჯერ არ არის მითითებული.',
            'Draft · operator and contact pending.',
          )
        )}
      </p>
    </section>
  )
}

export function AccountMenu({ store, rename }: { store: Playlists; rename?: (name: string) => void }) {
  const { data, run, busy, error } = useAccount()
  const user = data?.user
  const dialog = useRef<HTMLDialogElement>(null)
  const [page, tab] = useState(0)
  const [notice, note] = useState('')
  const [google, load] = useState(false)
  const accountKey = user?.accountKey
  useEffect(() => {
    if (!accountKey || page !== 1) return
    const refresh = () => {
      if (dialog.current?.open && !document.hidden) void run()
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [accountKey, page])
  const selected = store.list
  const existing = user?.lists.find((l) => l.name === selected?.name)
  const title = t('პროფილი', 'Profile')
  return (
    <>
      <button
        className="account-open"
        aria-label={title}
        onClick={() => {
          dialog.current?.showModal()
          void run()
          note('')
        }}
      >
        <UserRound size={19} />
        <span>{user?.nickname || title}</span>
      </button>
      <dialog className="profile-sheet" aria-label={title} ref={dialog} onClose={() => load(false)}>
        <div className="sheet-head">
          <strong>Beatroom</strong>
          <button
            className="icon-action"
            disabled={busy}
            aria-label={t('განახლება', 'Refresh')}
            onClick={() => {
              note('')
              void run()
            }}
          >
            <RefreshCw size={17} />
          </button>
          <button
            className="icon-action"
            aria-label={t('დახურვა', 'Close')}
            onClick={() => dialog.current?.close()}
          >
            <X size={20} />
          </button>
        </div>
        <nav>
          {[title, t('ჩემი სიები', 'My library'), t('წესები', 'Policies')].map((label, i) => (
            <button
              key={i}
              aria-pressed={page === i}
              onClick={() => {
                tab(i)
                note('')
              }}
            >
              {label}
            </button>
          ))}
        </nav>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {page === 2 ? (
          <Legal />
        ) : (
          <>
            {!user && (
              <section>
                <h2>{t('შენი მუსიკა', 'Your music')}</h2>
                <p>
                  {t(
                    'შესვლა სურვილისამებრ შეგიძლია. ოთახში მოსასმენად ბმულიც საკმარისია.',
                    'Sign in to save playlists across devices. A room link is enough to listen.',
                  )}
                </p>
                {data?.demo ? (
                  <button
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => void run({ op: 'login', credential: '' })}
                  >
                    {t('საცდელი პროფილი', 'Local test profile')}
                  </button>
                ) : data?.clientId ? (
                  google ? (
                    <GoogleLogin id={data.clientId} />
                  ) : (
                    <button className="btn" onClick={() => load(true)}>
                      {t('Google-ით შესვლა', 'Sign in with Google')}
                    </button>
                  )
                ) : (
                  <small>
                    {t(
                      'ანგარიშები ამ სერვერზე გამორთულია. სიები ინახება ბრაუზერში.',
                      'Accounts disabled on this server. Lists are stored in this browser.',
                    )}
                  </small>
                )}
              </section>
            )}
            {page === 0 && (
              <>
                {user && (
                  <form
                    className="input-line"
                    onSubmit={async (e) => {
                      e.preventDefault()
                      const name = String(new FormData(e.currentTarget).get('nickname')).trim()
                      if (await run({ op: 'profile', name })) note(t('სახელი შენახულია.', 'Name saved.'))
                    }}
                  >
                    <input
                      key={user.nickname}
                      name="nickname"
                      aria-label={t('მეტსახელი', 'Nickname')}
                      defaultValue={user.nickname}
                      required
                      maxLength={24}
                      placeholder={t('მეტსახელი', 'Nickname')}
                    />
                    <button className="btn" type="submit" disabled={busy}>
                      {t('შენახვა', 'Save')}
                    </button>
                  </form>
                )}
                {user?.nickname && rename && (
                  <button
                    className="btn"
                    onClick={() => {
                      rename(user.nickname)
                      dialog.current?.close()
                    }}
                  >
                    {t('ამ სახელით გამოჩენა ოთახში', 'Use this name in room')}
                  </button>
                )}
                {data && (
                  <section>
                    <h3>{t('პირადი საცავი', 'Private storage')}</h3>
                    {Object.entries(data.plans).map(([plan, n]) => (
                      <p className="plan-row" key={plan}>
                        <b>
                          {plan} {user?.plan === plan ? '✓' : ''}
                        </b>
                        {n} {t('ფლეილისტი', 'playlists')}
                      </p>
                    ))}
                    <small>
                      {t(
                        'ბეტაში გადახდა გამორთულია. Pro-ს ანიჭებს ადმინისტრატორი.',
                        'Billing is off during beta. Pro is assigned by an administrator.',
                      )}
                    </small>
                  </section>
                )}
                {user && (
                  <div className="list-tools">
                    <button
                      disabled={busy}
                      onClick={() => {
                        note('')
                        void run({ op: 'logout' })
                      }}
                    >
                      {t('გასვლა', 'Sign out')}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => {
                        if (
                          confirm(
                            t(
                              'სამუდამოდ წაიშალოს ანგარიში და ყველა სერვერული სია?',
                              'Permanently delete account and all server playlists?',
                            ),
                          )
                        )
                          void run({ op: 'delete' })
                      }}
                    >
                      {t('ანგარიშის წაშლა', 'Delete account')}
                    </button>
                  </div>
                )}
              </>
            )}
            {page === 1 && (
              <>
                <section>
                  <h3>{t('ამ მოწყობილობაზე', 'On this device')}</h3>
                  {selected ? (
                    <PlaylistSelect store={store} />
                  ) : (
                    <p>{t('ოთახში შექმენი პირველი ფლეილისტი.', 'Create a playlist in a room first.')}</p>
                  )}
                  {selected && user && (
                    <button
                      className="btn btn-primary"
                      disabled={busy || !selected.songs.length || selected.songs.length > 200}
                      onClick={async () => {
                        if (
                          existing &&
                          !confirm(t('შეიცვალოს სერვერზე არსებული სია?', 'Replace the server copy?'))
                        )
                          return
                        if (
                          await run({
                            op: 'save',
                            name: selected.name,
                            songs: selected.songs,
                            key: existing?.key,
                          })
                        )
                          note(t('სია შენახულია.', 'Playlist saved.'))
                      }}
                    >
                      <CloudUpload size={17} />
                      {t('სერვერზე შენახვა', 'Save to account')}
                    </button>
                  )}
                </section>
                {user && (
                  <section>
                    <h3>
                      {data?.demo ? t('ლოკალური ტესტი', 'Local preview') : user.plan} · {user.lists.length}/
                      {data?.plans[user.plan]}
                    </h3>
                    <small>
                      {t(
                        'მაქსიმუმ 200 ტრეკი თითო სიაში. ასლები ხელით განახლდება.',
                        'Up to 200 tracks per list. Update copies manually.',
                      )}
                    </small>
                    {user.lists.map((list) => (
                      <div className="plan-row" key={list.key}>
                        <b>
                          {list.name} · {list.songs.length}
                        </b>
                        <button
                          className="icon-action"
                          aria-label={t('ასლის შენახვა', 'Copy to device') + ' ' + list.name}
                          onClick={() =>
                            note(
                              store.addList(list.name, list.songs)
                                ? t('ასლი შენახულია მოწყობილობაზე.', 'Copied to device.')
                                : t('საცავი სავსეა.', 'Storage full.'),
                            )
                          }
                        >
                          <Download size={18} />
                        </button>
                        <button
                          disabled={busy}
                          className="icon-action"
                          aria-label={t('წაშლა', 'Delete') + ' ' + list.name}
                          onClick={() => {
                            if (confirm(t('წავშალო სერვერის ასლი?', 'Delete server copy?')))
                              void run({ op: 'remove', key: list.key })
                          }}
                        >
                          <Trash2 size={17} />
                        </button>
                      </div>
                    ))}
                  </section>
                )}
              </>
            )}
          </>
        )}
      </dialog>
    </>
  )
}
