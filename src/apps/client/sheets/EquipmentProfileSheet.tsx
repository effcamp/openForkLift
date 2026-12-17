import { useRef, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { ALL_EQUIPMENT, newProfile, profileEquipment, ACC_V, kitOf, knownKit } from '../lib/equipment.ts'
import { MACHINE_EQ, profileMachines, machinesOf, machineFields, machinesSummary } from '../lib/machine-kinds.ts'
import { machinePickerSheet } from '../components/MachinePicker.tsx'
import { t } from '@forklift/core/i18n'
import KitChips from '../components/KitChips.tsx'
import { Button, Row, TextField } from '../components/ui.tsx'
import type { EquipProfile } from '@forklift/core/model'
import { ui } from './shared.ts'

/* ============================ equipment profiles ============================ */
// Create or edit one profile ("Home", "Gym", ...): a name plus a checklist of what you have.
function EquipmentProfileSheet({ profile, close }: { profile?: EquipProfile | null; close: () => void }) {
  const update = useStore(s => s.update)
  const nameRef = useRef<HTMLInputElement>(null)
  const [checked, setChecked] = useState(new Set<string>(profile ? profileEquipment(profile) : []))
  // The machines (#923) are cards of their own, one sheet deeper: null until they are edited
  // there, so a profile saved without touching them keeps its machine fields exactly as they were.
  const [kinds, setKinds] = useState<string[] | null>(null)
  // Your own kit (#323, lib/equipment.ts): tags the catalogue has no word for.
  const [kit, setKit] = useState(() => kitOf(profile))
  const known = knownKit(useStore.getState().S)
  const toggle = (k: string) =>
    setChecked(s => {
      const n = new Set(s)
      n.has(k) ? n.delete(k) : n.add(k)
      return n
    })
  const draft = { equipment: [...checked], machines: kinds ?? profileMachines(profile) }
  const openMachines = () =>
    machinePickerSheet({
      gymName: (nameRef.current?.value || '').trim() || profile?.name || '',
      initial: kinds ?? machinesOf(draft),
      onDone: picked => setKinds(picked)
    })
  const save = () => {
    const name = (nameRef.current?.value || '').trim()
    if (!name) {
      return
    }
    update(s => {
      s.equipProfiles = s.equipProfiles || []
      const fields: { equipment: string[]; machines?: string[] } = kinds
        ? machineFields([...checked], kinds)
        : { equipment: [...checked] }
      if (profile) {
        const p = s.equipProfiles.find(x => x.id === profile.id)
        if (p) {
          p.name = name
          p.equipment = fields.equipment
          p.accV = ACC_V
          if (fields.machines) p.machines = fields.machines
          if (kit.length) p.kit = kit
          else delete p.kit
        }
      } else {
        const p = newProfile(name)
        p.equipment = fields.equipment
        if (kit.length) p.kit = kit
        if (fields.machines?.length) p.machines = fields.machines
        s.equipProfiles.push(p)
        if (!s.activeEquipId) s.activeEquipId = p.id
      }
    })
    close()
  }
  const summaryOf = kinds ? machinesSummary(machineFields([...checked], kinds)) : machinesSummary(draft)
  return (
    <>
      <h3>{profile ? t('Edit profile') : t('New equipment profile')}</h3>
      <div className="muted small" style={{ marginBottom: 14 }}>
        {t('Name it after where you train (like "Home" or "Gym"), then tick what you’ve got there.')}
      </div>
      <TextField ref={nameRef} defaultValue={profile?.name || ''} placeholder={t('Profile name')} maxLength={40} />
      <div style={{ height: 12 }} />
      <div className="chips">
        {ALL_EQUIPMENT.filter(k => !MACHINE_EQ.includes(k)).map(k => (
          <button key={k} className={'chip' + (checked.has(k) ? ' on' : '')} onClick={() => toggle(k)}>
            {t(k)}
          </button>
        ))}
      </div>
      <div className="sect-b" style={{ marginTop: 14 }}>
        <Row
          icon="machine"
          iconTint="var(--indigo)"
          title={t('Machines')}
          subtitle={summaryOf}
          accessory="chevron"
          onClick={openMachines}
        />
      </div>
      <h4 className="sec" style={{ marginTop: 16 }}>
        {t('Your own kit')}
      </h4>
      <KitChips
        value={kit}
        onChange={setKit}
        known={known}
        label={t('Things the list has no word for. Your own exercises that need them show only here.')}
      />
      <div className="dim small" style={{ marginTop: 10 }}>
        {t('Body-weight exercises are always available, unless they need a pull-up bar or a bench.')}
      </div>
      {!profile && (
        <div className="dim small" style={{ marginTop: 6 }}>
          {t('It starts with the plates, dumbbells and bars you have set now. Change them once it’s the active gym.')}
        </div>
      )}
      <div style={{ height: 14 }} />
      <Button variant="primary" onClick={save}>
        {t('Save')}
      </Button>
    </>
  )
}
export const equipmentProfileSheet = (profile?: EquipProfile | null) =>
  ui().openSheet(close => <EquipmentProfileSheet profile={profile} close={close} />)
