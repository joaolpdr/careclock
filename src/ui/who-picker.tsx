import { useProfiles } from '@/data/hooks';

import { Chip, ChipGroup, Field } from './primitives';

/** "Para quem?" — já vem com a pessoa do filtro da aba Remédios (A6). */
export function WhoPicker({ value, onChange }: { value: number | null; onChange: (id: number) => void }) {
  const profiles = useProfiles();
  if (profiles.length < 2) return null;
  return (
    <Field label="Para quem?">
      <ChipGroup>
        {profiles.map((p) => (
          <Chip
            key={p.id}
            label={p.isOwner ? 'Eu' : p.name}
            avatar={{ name: p.name, color: p.color }}
            selected={value === p.id}
            onPress={() => onChange(p.id)}
          />
        ))}
      </ChipGroup>
    </Field>
  );
}
