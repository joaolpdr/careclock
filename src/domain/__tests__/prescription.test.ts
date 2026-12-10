import {
  DEFAULT_VALIDITY_DAYS,
  prescriptionRenewal,
  requiresPrescription,
} from '../prescription';

describe('requiresPrescription', () => {
  it('apenas ISENTO dispensa receita', () => {
    expect(requiresPrescription('ISENTO')).toBe(false);
    expect(requiresPrescription('SIMPLES')).toBe(true);
    expect(requiresPrescription('CONTROLE_ESPECIAL')).toBe(true);
    expect(requiresPrescription('ANTIMICROBIANO')).toBe(true);
  });
});

describe('DEFAULT_VALIDITY_DAYS', () => {
  it('fornece sugestões editáveis por tipo', () => {
    expect(DEFAULT_VALIDITY_DAYS.CONTROLE_ESPECIAL).toBe(30);
    expect(DEFAULT_VALIDITY_DAYS.ANTIMICROBIANO).toBe(10);
  });
});

describe('prescriptionRenewal (alerta pela validade da receita)', () => {
  const rx = { issuedOn: '2026-12-01', validityDays: 30 };

  it('vence em emissão + validade; alerta com antecedência', () => {
    const r = prescriptionRenewal(rx, '2026-12-05', 7);
    expect(r.expiresOn).toBe('2026-12-31');
    expect(r.alertOn).toBe('2026-12-24');
    expect(r.daysUntilExpiry).toBe(26);
    expect(r.status).toBe('VALID');
  });

  it('RENEW_SOON a partir da data de alerta', () => {
    expect(prescriptionRenewal(rx, '2026-12-24', 7).status).toBe('RENEW_SOON');
    expect(prescriptionRenewal(rx, '2026-12-30', 7).status).toBe('RENEW_SOON');
  });

  it('EXPIRED no dia do vencimento em diante', () => {
    const r = prescriptionRenewal(rx, '2027-01-02', 7);
    expect(r.status).toBe('EXPIRED');
    expect(r.daysUntilExpiry).toBe(-2);
  });

  it('antecedência maior que a validade alerta já na emissão', () => {
    const r = prescriptionRenewal({ issuedOn: '2026-12-01', validityDays: 10 }, '2026-12-01', 15);
    expect(r.alertOn).toBe('2026-12-01');
    expect(r.status).toBe('RENEW_SOON');
  });

  it('rejeita validade ou antecedência inválidas', () => {
    expect(() => prescriptionRenewal({ ...rx, validityDays: 0 }, '2026-12-05')).toThrow();
    expect(() => prescriptionRenewal(rx, '2026-12-05', -1)).toThrow();
  });
});
