import { useState } from 'react'
import { Monitor, Smartphone, UserMinus } from 'lucide-react'
import type { useRoom } from './useRoom'
import { tr } from './locale'

export default function Members({ session }: { session: ReturnType<typeof useRoom> }) {
  const { roster, participantId, access, manage, rename } = session
  const [draft, setDraft] = useState('')
  const [remove, setRemove] = useState('')
  return <details className="panel members">
    <summary className="panel-title">{tr('მონაწილეები')} · {roster.length}</summary>
    <form onSubmit={e => { e.preventDefault(); rename(draft) }}>
      <label htmlFor="display-name">{tr('სახელი ამ ოთახში')}</label>
      <div className="copy-line">
        <input id="display-name" placeholder={tr('არასავალდებულო')} maxLength={24}
          value={draft} onChange={e => setDraft(e.target.value)} />
        <button className="btn btn-secondary">{tr('დამახსოვრება')}</button>
      </div>
    </form>
    <ul>
      {roster.map(({participantId: id, name, role, device, cohost}) => {
        const title = name || device
        const Icon = device === 'Desktop' ? Monitor : Smartphone
        return <li key={id}>
          <div className="member-id">
            <Icon size={19} aria-hidden="true"/>
            <div>
              <strong><bdi>{title}</bdi>{id === participantId && tr(' (შენ)')}</strong>
              <small>{role === 'host' ? tr('მასპინძელი') : cohost ? tr('თანაწამყვანი') : tr('სტუმარი')}
                {name && ' · ' + device} · #{id.slice(0,4)}</small>
            </div>
          </div>
          {access?.permissions.manage && role === 'guest' && (remove === id ? <>
            <p>{tr('გავთიშო მონაწილე? ღია ოთახში ბმულით დაბრუნება შესაძლებელია.')}</p>
            <div className="member-actions">
              <button onClick={() => setRemove('')}>{tr('გაუქმება')}</button>
              <button className="remove" onClick={() => { manage(id,'remove'); setRemove('') }}>{tr('გათიშვა')}</button>
            </div>
          </> : <div className="member-actions">
            <button onClick={() => manage(id,cohost ? 'revoke' : 'grant')}>
              {cohost ? tr('უფლების გაუქმება') : tr('თანაწამყვანად დანიშვნა')}
            </button>
            <button className="remove" aria-label={tr('გათიშვა') + ' · ' + title} onClick={() => setRemove(id)}>
              <UserMinus size={17} />
            </button>
          </div>)}
        </li>
      })}
    </ul>
    <p className="status-note">{tr('თანაწამყვანი მართავს დაკვრას და არსებულ რიგს. გათიშვისას ეს უფლება უქმდება.')}</p>
  </details>
}
