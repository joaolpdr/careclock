import { previewPurchase } from '@/data/stock-actions';
import { deleteOrphanPhotos, prescriptionPhotoUri, savePrescriptionPhoto } from '@/data/prescription-photo';

import { createMedicationRepository, type MedicationInput } from '../repositories/medications';
import { createPrescriptionRepository } from '../repositories/prescriptions';
import { createProfileRepository } from '../repositories/profiles';
import { createTestDatabase } from './test-db';

const mockFiles = new Set<string>();
let mockRoot = 'file:///container-A/Documents';

jest.mock('expo-image-picker', () => ({}));
const mockResizes: unknown[] = [];
jest.mock('expo-image-manipulator', () => {
  const image = (width: number, height: number) => ({
    width,
    height,
    saveAsync: async () => {
      mockFiles.add('file:///cache/convertida.jpg');
      return { uri: 'file:///cache/convertida.jpg' };
    },
  });
  const context = (width: number, height: number) => ({
    resize(size: { width?: number; height?: number }) {
      mockResizes.push(size);
      return context(size.width ?? 1500, size.height ?? 1500);
    },
    renderAsync: async () => image(width, height),
  });
  return { SaveFormat: { JPEG: 'jpeg' }, ImageManipulator: { manipulate: () => context(3024, 4032) } };
});
jest.mock('expo-file-system', () => {
  class Entry {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
    }
    get exists() {
      return mockFiles.has(this.uri) || [...mockFiles].some((f) => f.startsWith(`${this.uri}/`));
    }
    create() {}
    async copy(to: Entry) {
      mockFiles.add(to.uri);
    }
    delete() {
      mockFiles.delete(this.uri);
    }
    get name() {
      return this.uri.split('/').pop();
    }
    list() {
      return [...mockFiles].filter((f) => f.startsWith(`${this.uri}/`)).map((f) => new Entry(f));
    }
  }
  return {
    File: Entry,
    Directory: Entry,
    Paths: {
      get document() {
        return new Entry(mockRoot);
      },
    },
  };
});

const now = new Date(2026, 11, 7, 12);
let meds: ReturnType<typeof createMedicationRepository>;
let rx: ReturnType<typeof createPrescriptionRepository>;
let input: MedicationInput;

beforeEach(async () => {
  const db = await createTestDatabase();
  meds = createMedicationRepository(db);
  rx = createPrescriptionRepository(db);
  input = {
    profileId: createProfileRepository(db).createOwner({ name: 'João' }).id,
    name: 'Metformina',
    unit: 'comprimido',
    treatmentType: 'CONTINUOUS',
    prescriptionType: 'SIMPLES',
    startsAt: new Date(2026, 11, 1, 8),
    schedule: { kind: 'FIXED_TIMES', times: ['08:00', '20:00'] },
    doseAmount: 1,
    stockQuantity: 8,
    stockKnown: true,
    unitsPerPackage: 30,
  };
});

describe('addStock (US-26)', () => {
  it('soma a compra ao estoque conhecido', () => {
    expect(meds.addStock(meds.create(input).id, 60)).toMatchObject({ stockQuantity: 68, stockKnown: true });
  });

  it('parte de zero quando o estoque nunca foi informado', () => {
    const med = meds.create({ ...input, stockQuantity: 3, stockKnown: false });
    expect(meds.addStock(med.id, 30)).toMatchObject({ stockQuantity: 30, stockKnown: true });
  });

  it('recusa quantidade inválida sem mexer no estoque', () => {
    const med = meds.create(input);
    for (const bad of [0, -1, NaN, Infinity]) expect(() => meds.addStock(med.id, bad)).toThrow('maior que zero');
    expect(meds.get(med.id)?.stockQuantity).toBe(8);
    expect(() => meds.addStock(999, 1)).toThrow('não encontrado');
  });
});

describe('previewPurchase (US-24, US-26)', () => {
  it('mostra a soma e a nova data de término', () => {
    // 68 doses a partir das 20:00 de 07/12, 2 por dia → a 69ª é 10/01 às 20:00.
    expect(previewPurchase(meds.create(input), 60, now)).toEqual({
      total: 68,
      sum: '8 + 60 = 68 comprimidos',
      lasts: 'Dura até 10/01/2027',
    });
  });

  it('a prévia bate com o que é salvo, inclusive com estoque desconhecido', () => {
    const med = meds.create({ ...input, stockQuantity: 3, stockKnown: false });
    const preview = previewPurchase(med, 10, now);
    expect(preview.sum).toBe('0 + 10 = 10 comprimidos');
    expect(meds.addStock(med.id, 10).stockQuantity).toBe(preview.total);
  });

  it('tratamento temporário coberto: suficiente até o fim', () => {
    const med = meds.create({ ...input, treatmentType: 'TEMPORARY', durationDays: 10 });
    expect(previewPurchase(med, 30, now).lasts).toBe('Suficiente até o fim do tratamento');
  });
});

describe('receitas (US-21, US-23)', () => {
  it('a vigente é a de emissão mais recente, mesmo se uma antiga for cadastrada depois', () => {
    const { id: medicationId } = meds.create(input);
    const recent = rx.add({ medicationId, issuedOn: '2026-12-01', validityDays: 30, prescriber: '  Dra. Ana ' });
    const old = rx.add({ medicationId, issuedOn: '2026-06-01', validityDays: 30, prescriber: '  ' });
    expect(rx.current(medicationId)?.id).toBe(recent.id);
    expect(rx.history(medicationId).map((p) => p.id)).toEqual([recent.id, old.id]);
    expect([recent.prescriber, old.prescriber]).toEqual(['Dra. Ana', null]);
  });

  it('a foto é guardada por caminho relativo e sobrevive à troca do contêiner', async () => {
    const path = await savePrescriptionPhoto('file:///cache/IMG.HEIC', 7, new Date(1000));
    expect(path).toBe('receitas/7-1000.jpg');
    expect(prescriptionPhotoUri(path)).toBe('file:///container-A/Documents/receitas/7-1000.jpg');

    mockRoot = 'file:///container-B/Documents';
    expect(prescriptionPhotoUri(path)).toBeNull(); // arquivo ausente não vira imagem quebrada
    mockFiles.add(`${mockRoot}/${path}`);
    expect(prescriptionPhotoUri(path)).toBe('file:///container-B/Documents/receitas/7-1000.jpg');
    expect(prescriptionPhotoUri(null)).toBeNull();
  });

  it('a foto é reduzida pelo lado maior e o arquivo temporário não sobra', async () => {
    mockResizes.length = 0;
    await savePrescriptionPhoto('file:///cache/IMG.HEIC', 7, new Date(2000));
    expect(mockResizes).toEqual([{ height: 2000 }]);
    expect(mockFiles.has('file:///cache/convertida.jpg')).toBe(false);
  });

  it('apaga só as fotos que nenhuma receita usa', async () => {
    const kept = await savePrescriptionPhoto('file:///cache/a.heic', 1, new Date(1));
    const orphan = await savePrescriptionPhoto('file:///cache/b.heic', 2, new Date(2));
    deleteOrphanPhotos([kept, null]);
    expect([prescriptionPhotoUri(kept) != null, prescriptionPhotoUri(orphan)]).toEqual([true, null]);
  });
});
