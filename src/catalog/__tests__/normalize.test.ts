import { parseCatalogFile } from '../file';
import { cleanBarcode, compareVersions, strengthOrder, versionLabel } from '../normalize';

describe('compareVersions', () => {
  it('compara mês e republicação como números', () => {
    expect(compareVersions('2027-01', '2026-12')).toBeGreaterThan(0);
    expect(compareVersions('2026-12.2', '2026-12')).toBeGreaterThan(0);
    expect(compareVersions('2026-12.10', '2026-12.9')).toBeGreaterThan(0);
    expect(compareVersions('2026-12', '2026-12')).toBe(0);
    expect(compareVersions('2026-12', null)).toBeGreaterThan(0);
    expect(compareVersions(null, null)).toBe(0);
  });
});

describe('cleanBarcode e strengthOrder', () => {
  it('UPC-A e EAN-13 com zero viram o mesmo código', () => {
    expect(cleanBarcode('012345678905')).toBe(cleanBarcode('0012345678905'));
    expect(cleanBarcode('789-1234')).toBe('7891234');
  });
  it('lê o número da concentração', () => {
    expect(strengthOrder('0,5 mg')).toBe(0.5);
    expect(strengthOrder('1.000 UI')).toBe(1000);
    expect(strengthOrder('2,5 mg/ml')).toBe(2.5);
    expect(strengthOrder('')).toBeNull();
  });
  it('mostra o mês da lista', () => {
    expect(versionLabel('2026-12')).toBe('dez/2026');
    expect(versionLabel('teste')).toBe('teste');
  });
});

describe('parseCatalogFile', () => {
  it('preenche o que falta, ignora entradas sem id/nome e repetidas', () => {
    const file = parseCatalogFile(
      JSON.stringify({
        version: '2026-12',
        entries: [
          { id: 'anvisa:1', kind: 'name_only', brand: 'Maracugina', packageSize: 10 },
          { id: 'anvisa:1', brand: 'Repetida' },
          { brand: 'Sem id' },
          { id: 'cmed:2', brand: 'X', unit: 'litro', packageSize: null, prescriptionType: '??' },
        ],
      }),
    );
    expect(file.source).toBe('ANVISA/CMED');
    expect(file.entries.map((e) => e.id)).toEqual(['anvisa:1', 'cmed:2']);
    expect(file.entries[0]).toMatchObject({ kind: 'name_only', packageSize: null, strength: '', barcodes: [] });
    expect(file.entries[1]).toMatchObject({ unit: 'unidade', packageSize: null, prescriptionType: 'SIMPLES', kind: 'presentation' });
  });
  it('recusa arquivo sem versão ou sem entradas', () => {
    expect(() => parseCatalogFile('{"entries":[]}')).toThrow('version');
    expect(() => parseCatalogFile('{"version":"x","entries":[]}')).toThrow('entradas');
  });
});
