import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

/**
 * Catálogo que vem dentro do app. Os dois arquivos são criados pelo metro.config.js a partir de
 * assets/catalog/catalogo.json: o manifesto (pequeno, no bundle) diz a versão; o catálogo entra como arquivo
 * (asset) e só é lido quando a versão é mais nova que a do banco.
 */
export function embeddedVersion(): string | null {
  const manifest = require('./embedded/manifest.json') as { version: string | null };
  return manifest.version ?? null;
}

export async function readEmbeddedCatalog(): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- arquivo (asset), não módulo
  const asset = Asset.fromModule(require('./embedded/catalogo.catalog'));
  if (Platform.OS === 'web') return (await fetch(asset.uri)).text();
  await asset.downloadAsync();
  if (!asset.localUri) throw new Error('Catálogo embutido sem arquivo local');
  return new File(asset.localUri).text();
}
