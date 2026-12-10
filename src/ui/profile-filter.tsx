import type { ProfileRow } from '@/db/schema';

import { Chip, ChipScroller } from './primitives';

export type ProfileFilterValue = 'all' | number;

/** Filtro "Todos" / pessoa (US-04), usado em Hoje e Remédios. */
export function ProfileFilter({
  profiles,
  value,
  onChange,
}: {
  profiles: ProfileRow[];
  value: ProfileFilterValue;
  onChange: (value: ProfileFilterValue) => void;
}) {
  if (profiles.length < 2) return null;
  return (
    <ChipScroller>
      <Chip label="Todos" selected={value === 'all'} onPress={() => onChange('all')} />
      {profiles.map((p) => (
        <Chip
          key={p.id}
          label={p.isOwner ? 'Eu' : p.name}
          avatar={{ name: p.name, color: p.color }}
          selected={value === p.id}
          onPress={() => onChange(p.id)}
        />
      ))}
    </ChipScroller>
  );
}

export function profileLabel(profile: ProfileRow | undefined): string {
  if (!profile) return '';
  return profile.isOwner ? 'Você' : profile.name;
}
