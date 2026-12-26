import type { AccessAction, AccessPolicy, AccessRule } from '@shared/access'
import { useId } from 'react'
import { Input } from '../../components/form'
import { Button } from '../../components/primitives'
import { t } from '../../lib/i18n'
import { useNotes } from '../../store/notes'

const actions: AccessAction[] = ['read', 'create', 'update', 'delete']
const labels = { read: 'access.read', create: 'access.create', update: 'access.update', delete: 'access.delete' } as const

export function AccessEditor({ value, onChange, ownResources = false }: {
  value: AccessPolicy
  onChange: (value: AccessPolicy) => void
  ownResources?: boolean
}) {
  const editorId = useId()
  const folders = useNotes(s => s.folders)
  const notes = useNotes(s => s.notes)
  const tags = useNotes(s => s.tags)
  const rules = value.mode === 'rules' ? value.rules : []
  const change = (index: number, patch: Partial<AccessRule>) =>
    onChange({ mode: 'rules', rules: rules.map((r, i) => i === index ? { ...r, ...patch } : r) })
  return <div className="space-y-2 text-[12px]">
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={value.mode === 'all'} onChange={e =>
        onChange(e.target.checked ? { mode: 'all' } : { mode: 'rules', rules: [] })} />
      {t('access.all')}
    </label>
    {value.mode === 'rules' && <>
      {rules.map((rule, index) => <div key={index} className="space-y-2 rounded border border-[var(--border-default)] p-2">
        <select className="w-full rounded border border-[var(--border-default)] bg-[var(--bg-inset)] p-1"
          value={rule.type} onChange={e => change(index, { type: e.target.value as AccessRule['type'], id: undefined, descendants: false, actions: ['read'] })}>
          {(['folder', 'note', 'tag', 'root', 'tag_collection'] as const).map(type => <option key={type} value={type}>{t(({ folder: 'access.folder', note: 'access.note', tag: 'access.tag', root: 'access.root', tag_collection: 'access.tag_collection' } as const)[type])}</option>)}
        </select>
        {rule.type !== 'root' && rule.type !== 'tag_collection' && <Input value={rule.id ?? ''} placeholder={t('access.resource_id')}
          list={ownResources ? editorId + '-access-' + rule.type + '-' + index : undefined}
          onChange={e => change(index, { id: e.target.value })} />}
        {ownResources && rule.type !== 'root' && rule.type !== 'tag_collection' && <datalist id={editorId + '-access-' + rule.type + '-' + index}>
          {(rule.type === 'folder' ? folders.map(f => ({ id: f.id, name: f.name })) :
            rule.type === 'note' ? Object.values(notes).map(n => ({ id: n.id, name: n.title })) : tags)
            .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </datalist>}
        {rule.type === 'folder' && <label className="flex items-center gap-2">
          <input type="checkbox" checked={!!rule.descendants} onChange={e => change(index, { descendants: e.target.checked })} />
          {t('access.descendants')}
        </label>}
        <div className="flex flex-wrap gap-3">
          {actions.filter(action => rule.type !== 'tag_collection' || action === 'read' || action === 'create').map(action => <label key={action} className="flex items-center gap-1">
            <input type="checkbox" checked={rule.actions.includes(action)} disabled={action === 'read'}
              onChange={e => change(index, { actions: e.target.checked ? [...rule.actions, action] : rule.actions.filter(a => a !== action) })} />
            {t(labels[action])}
          </label>)}
        </div>
        <Button size="sm" variant="ghost" onClick={() => onChange({ mode: 'rules', rules: rules.filter((_, i) => i !== index) })}>
          {t('access.remove')}
        </Button>
      </div>)}
      <Button size="sm" variant="secondary" onClick={() => onChange({ mode: 'rules',
        rules: [...rules, { type: 'folder', actions: ['read'], descendants: true }] })}>{t('access.add')}</Button>
    </>}
  </div>
}
