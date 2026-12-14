import { Directory, File, Paths } from 'expo-file-system';

import { deletePrescriptionPhoto, toSmallJpeg } from '@/data/prescription-photo';

import type { PhotoFiles } from './types';

/** A mesma pasta de `prescription-photo.ts`, que também apaga as fotos sem receita. */
const FOLDER = 'receitas';

export const photoFiles: PhotoFiles = {
  async read(localPath) {
    const file = new File(Paths.document, localPath);
    if (!file.exists) return null;
    if (/\.jpe?g$/i.test(localPath)) return file.bytes();
    // Fotos da primeira versão do app ficaram no formato original, às vezes com a localização embutida.
    const converted = new File(await toSmallJpeg(file.uri));
    try {
      return await converted.bytes();
    } finally {
      converted.delete();
    }
  },

  async write(prescriptionUid, bytes) {
    const folder = new Directory(Paths.document, FOLDER);
    folder.create({ intermediates: true, idempotent: true });
    const name = `${prescriptionUid}.jpg`;
    await new File(folder, name).write(bytes);
    return `${FOLDER}/${name}`;
  },

  async remove(localPaths) {
    for (const path of localPaths) deletePrescriptionPhoto(path);
  },
};
