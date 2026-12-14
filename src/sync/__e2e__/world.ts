import { Phone } from './phone';
import { clearAccounts, createAccount, join, type Account } from './server';
import { settle } from './checks';

/** Dia `daysAgo` dias atrás, às `hour` de São Paulo (UTC-3 o ano todo). */
export function doseAt(daysAgo: number, hour = 8): Date {
  const day = new Date(Date.now() - daysAgo * 86_400_000 - 3 * 3_600_000).toISOString().slice(0, 10);
  return new Date(`${day}T${String(hour).padStart(2, '0')}:00:00-03:00`);
}

export interface Accounts {
  ana: Account;
  bia: Account;
}

/** Ana é a cuidadora principal; Bia é a convidada. Contas novas a cada arquivo de teste. */
export async function createAccounts(): Promise<Accounts> {
  return { ana: await createAccount('Ana'), bia: await createAccount('Bia') };
}

export const cleanUp = ({ ana, bia }: Accounts) => clearAccounts([ana, bia]);

/** Maria com um remédio (30 comprimidos), já nos dois celulares da Ana e no da Bia, tudo sincronizado. */
export async function sharedPatient({ ana, bia }: Accounts) {
  const ana1 = await Phone.create('ana1', ana);
  const ana2 = await Phone.create('ana2', ana);
  const bia1 = await Phone.create('bia1', bia);
  const patient = ana1.addPatient();
  const med = ana1.addMed(patient);
  ana1.share(patient);
  await settle([ana1]);
  const biaMember = await join(ana, patient, bia);
  const phones = [ana1, ana2, bia1];
  await settle(phones);
  return { ana1, ana2, bia1, phones, patient, med, biaMember };
}
