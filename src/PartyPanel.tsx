import { Check, ListMusic, X } from 'lucide-react'
import type { useRoom } from './useRoom'
import { tr } from './locale'

export default function PartyPanel({ session }: { session: ReturnType<typeof useRoom> }) {
  const { party, partyAction, role, roster } = session
  if (role !== 'host') return null
  return <section className="panel party">
    <h2 className="panel-title"><ListMusic size={20}/>Party Mode</h2>
    {(['suggestions','voting'] as const).map(op =>
      <button key={op} role="switch" aria-checked={party[op]} type="button"
        onClick={() => partyAction({op,enabled:!party[op]})}>
        {op === 'suggestions' ? tr('სტუმრების შეთავაზებები') : tr('რიგის დალაგება ხმებით')}
        <span aria-hidden="true"/>
      </button>
    )}
    <p className="status-note">{party.voting
      ? tr('გამორთვისას ხმები წაიშლება და ხელით დალაგებული რიგი დაბრუნდება.')
      : tr('შემოთავაზებული სიმღერა მხოლოდ შენი თანხმობით დაემატება რიგს.')}</p>
    {party.pending.length > 0 && <ul className="songs">
      {party.pending.map(item => {
        const person = roster.find(member => member.participantId === item.by)
        return <li key={item.key}>
          <div className="credit">
            <strong>{item.title}</strong>
            <small>{person?.name || person?.device || tr('სტუმარი')} · #{item.by.slice(0,4)}</small>
          </div>
          <div className="music-row">
            <button className="approve" onClick={() => partyAction({op:'accept',key:item.key})}>
              <Check size={16}/>{tr('დამტკიცება')}
            </button>
            <button onClick={() => partyAction({op:'reject',key:item.key})}>
              <X size={16}/>{tr('უარყოფა')}
            </button>
          </div>
        </li>
      })}
    </ul>}
  </section>
}
