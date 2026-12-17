import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useProfiles } from '@/data/hooks';
import { MAX_MARGIN_DAYS, validateTripForm, type TripForm, type TripFormErrors } from '@/data/trip-view';
import { repositories } from '@/db/client';
import { DEFAULT_TRAVEL_MARGIN_DAYS } from '@/domain/travel';
import { formatDateBR, todayLocal } from '@/lib/format';
import { successBuzz } from '@/lib/haptics';
import { AppText, Button, Chip, ChipGroup, Field, Row, Screen, ScreenTitle, Stepper, TextField } from '@/ui/primitives';

/** `profileIds: null` = ninguém mexeu ainda; com uma pessoa só, ela já vai. */
type FormState = Omit<TripForm, 'profileIds'> & { profileIds: number[] | null };

/** Leitura direta do banco: o useLiveQuery vem vazio no primeiro render e deixaria o formulário em branco. */
function loadForm(id: number): { editing: boolean; form: FormState } {
  const trip = Number.isInteger(id) ? repositories.trips.get(id) : undefined;
  if (!trip) {
    return { editing: false, form: { destination: '', departure: '', return: '', profileIds: null, marginDays: DEFAULT_TRAVEL_MARGIN_DAYS } };
  }
  return {
    editing: true,
    form: {
      destination: trip.destination ?? '',
      departure: formatDateBR(trip.departureOn),
      return: formatDateBR(trip.returnOn),
      profileIds: repositories.trips.profileIds(id),
      marginDays: trip.marginDays,
    },
  };
}

/** T17 — Nova viagem; com ?id= edita a existente (US-27). */
export default function NewTripScreen() {
  const id = Number(useLocalSearchParams<{ id?: string }>().id ?? NaN);
  const profiles = useProfiles();
  const [{ editing, form: initial }] = useState(() => loadForm(id));
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<TripFormErrors>({});
  const saved = useRef(false);
  const set = (patch: Partial<FormState>) => setForm((current) => ({ ...current, ...patch }));

  const onlyPerson = profiles.length === 1 ? profiles[0].id : null;
  const going = form.profileIds?.length ? form.profileIds : onlyPerson != null ? [onlyPerson] : [];

  const toggle = (profileId: number) =>
    set({ profileIds: going.includes(profileId) ? going.filter((x) => x !== profileId) : [...going, profileId] });

  const save = () => {
    if (saved.current) return; // toque duplo criaria a viagem duas vezes
    const result = validateTripForm({ ...form, profileIds: going }, todayLocal(), editing);
    setErrors(result.errors);
    if (Object.keys(result.errors).length || !result.departureOn || !result.returnOn) return;
    const input = {
      destination: form.destination.trim() || null,
      departureOn: result.departureOn,
      returnOn: result.returnOn,
      marginDays: form.marginDays,
      profileIds: going,
    };
    try {
      if (editing) {
        repositories.trips.update(id, input);
        saved.current = true;
        router.back();
      } else {
        const trip = repositories.trips.create(input);
        saved.current = true;
        successBuzz();
        router.replace(`/viagem/${trip.id}`);
      }
    } catch (e) {
      Alert.alert('Não foi possível salvar', e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Screen
      edges={['left', 'right', 'bottom']}
      contentStyle={{ paddingBottom: Spacing.six }}
      footer={<Button title={editing ? 'Salvar alterações' : 'Calcular o que levar'} onPress={save} />}>
      <ScreenTitle
        title={editing ? 'Editar viagem' : 'Nova viagem'}
        subtitle={editing ? undefined : 'Diga as datas e quem vai. Calculamos quanto de cada remédio levar.'}
      />

      <Field label="Destino" optional>
        <TextField
          value={form.destination}
          onChangeText={(destination) => set({ destination })}
          placeholder="Ex.: Florianópolis"
          accessibilityLabel="Destino, opcional"
          autoCapitalize="words"
          maxLength={60}
        />
      </Field>

      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <Field label="Ida">
            <TextField
              value={form.departure}
              onChangeText={(departure) => set({ departure })}
              placeholder="dd/mm/aaaa"
              keyboardType="numbers-and-punctuation"
              accessibilityLabel="Data da ida"
              error={errors.departure}
            />
          </Field>
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Volta">
            <TextField
              value={form.return}
              onChangeText={(value) => set({ return: value })}
              placeholder="dd/mm/aaaa"
              keyboardType="numbers-and-punctuation"
              accessibilityLabel="Data da volta"
              error={errors.return}
            />
          </Field>
        </View>
      </Row>

      {profiles.length > 1 ? (
        <Field label="Quem vai?">
          <ChipGroup>
            {profiles.map((p) => (
              <Chip
                key={p.id}
                label={p.isOwner ? 'Eu' : p.name}
                avatar={{ name: p.name, color: p.color }}
                selected={going.includes(p.id)}
                onPress={() => toggle(p.id)}
              />
            ))}
          </ChipGroup>
          {errors.profiles ? (
            <AppText variant="small" color="danger" style={{ marginTop: Spacing.two }} accessibilityLiveRegion="polite">
              {errors.profiles}
            </AppText>
          ) : null}
        </Field>
      ) : null}

      <Field label="Dias extras de segurança" hint="Para atrasos de voo ou se algum comprimido cair.">
        <Stepper
          label={form.marginDays === 0 ? 'Nenhum' : `+${form.marginDays} ${form.marginDays === 1 ? 'dia' : 'dias'}`}
          accessibilityLabel="Dias extras de segurança"
          onDecrement={() => set({ marginDays: Math.max(0, form.marginDays - 1) })}
          onIncrement={() => set({ marginDays: Math.min(MAX_MARGIN_DAYS, form.marginDays + 1) })}
        />
      </Field>
    </Screen>
  );
}
