import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchCameraAsync, launchImageLibraryAsync, requestCameraPermissionsAsync, type ImagePickerOptions } from 'expo-image-picker';

const FOLDER = 'receitas';

const OPTIONS: ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };

/** Lado maior da foto guardada: dá para ler a receita sem ocupar espaço à toa. */
const MAX_SIDE = 2000;

export type PhotoResult = { status: 'picked'; uri: string } | { status: 'canceled' } | { status: 'denied' };

/** Abre a câmera ou a galeria. O arquivo devolvido é temporário: só `savePrescriptionPhoto` o guarda de vez. */
export async function pickPrescriptionPhoto(source: 'camera' | 'library'): Promise<PhotoResult> {
  // A galeria usa o seletor do sistema, que não precisa de permissão para imagens.
  if (source === 'camera' && !(await requestCameraPermissionsAsync()).granted) return { status: 'denied' };
  const result = source === 'camera' ? await launchCameraAsync(OPTIONS) : await launchImageLibraryAsync(OPTIONS);
  return result.canceled ? { status: 'canceled' } : { status: 'picked', uri: result.assets[0].uri };
}

/** Refaz a imagem: menor, em JPEG e sem os dados embutidos (local, aparelho). */
export async function toSmallJpeg(uri: string): Promise<string> {
  const original = await ImageManipulator.manipulate(uri).renderAsync();
  const landscape = original.width >= original.height;
  const image =
    Math.max(original.width, original.height) > MAX_SIDE
      ? await ImageManipulator.manipulate(original).resize(landscape ? { width: MAX_SIDE } : { height: MAX_SIDE }).renderAsync()
      : original;
  return (await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.7 })).uri;
}

/**
 * Copia a foto para os documentos do app e devolve o caminho RELATIVO a guardar no banco.
 * No iOS o caminho absoluto do contêiner muda a cada atualização do app.
 */
export async function savePrescriptionPhoto(tempUri: string, medicationId: number, now: Date = new Date()): Promise<string> {
  const folder = new Directory(Paths.document, FOLDER);
  folder.create({ intermediates: true, idempotent: true });
  const name = `${medicationId}-${now.getTime()}.jpg`;
  const temporary = new File(await toSmallJpeg(tempUri));
  await temporary.copy(new File(folder, name));
  temporary.delete();
  return `${FOLDER}/${name}`;
}

/** Endereço atual da foto guardada, ou null se não há foto (ou o arquivo se perdeu, ex.: backup restaurado sem ele). */
export function prescriptionPhotoUri(relativePath: string | null | undefined): string | null {
  if (!relativePath) return null;
  const file = new File(Paths.document, relativePath);
  return file.exists ? file.uri : null;
}

/** Apaga a cópia original que o seletor deixa no cache: ela ainda tem a localização embutida. */
export function discardTemporaryPhoto(tempUri: string): void {
  if (!tempUri.includes('/ImagePicker/')) return; // nunca toca num arquivo que não seja cópia do seletor
  try {
    const file = new File(tempUri);
    if (file.exists) file.delete();
  } catch (e) {
    console.warn('Fotos: não foi possível apagar a cópia temporária', e);
  }
}

export function deletePrescriptionPhoto(relativePath: string): void {
  const file = new File(Paths.document, relativePath);
  if (file.exists) file.delete();
}

/** Apaga as fotos que nenhuma receita usa mais. Chame depois de excluir remédio ou pessoa. */
export function deleteOrphanPhotos(inUse: (string | null)[]): void {
  const folder = new Directory(Paths.document, FOLDER);
  if (!folder.exists) return;
  const keep = new Set(inUse);
  for (const item of folder.list()) if (item instanceof File && !keep.has(`${FOLDER}/${item.name}`)) item.delete();
}
