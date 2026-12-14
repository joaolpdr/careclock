import { db, repositories } from '@/db/client';
import { prescriptions } from '@/db/schema';

import { deleteOrphanPhotos } from './prescription-photo';

function cleanPhotos() {
  try {
    deleteOrphanPhotos(db.select({ photoUri: prescriptions.photoUri }).from(prescriptions).all().map((p) => p.photoUri));
  } catch (e) {
    // Os dados já saíram do banco; a próxima exclusão tenta apagar os arquivos de novo.
    console.warn('Fotos: não foi possível apagar', e);
  }
}

/** Exclui o remédio com receitas, doses, estoque e fotos. */
export function removeMedication(id: number) {
  repositories.medications.remove(id);
  cleanPhotos();
}

/** Exclui a pessoa e tudo o que é dela (RF-02), inclusive as fotos. */
export function removeProfile(id: number) {
  repositories.profiles.remove(id);
  cleanPhotos();
}
