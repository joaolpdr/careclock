// Prepara o catálogo que vai dentro do app, A PARTIR de assets/catalog/catalogo.json (docs/CATALOGO.md, "No app").
// O Metro trata todo .json como código, e um JSON de alguns MB dentro do bundle travaria o app ao abrir. Por isso:
// - src/catalog/embedded/catalogo.catalog: cópia byte a byte do JSON, servida como arquivo (asset) e lida só depois
//   da primeira tela;
// - src/catalog/embedded/manifest.json: só a versão, para saber sem abrir o arquivo grande se é preciso importar.
// Os dois ficam fora do git. Chamado pelo metro.config.js (todo `expo start`, build e update) e por `npm run catalog:embed`.
/* global __dirname */
const fs = require('node:fs');
const path = require('node:path');

function prepareEmbeddedCatalog(root) {
  const source = path.join(root, 'assets/catalog/catalogo.json');
  const dir = path.join(root, 'src/catalog/embedded');
  const target = path.join(dir, 'catalogo.catalog');
  const manifestPath = path.join(dir, 'manifest.json');
  fs.mkdirSync(dir, { recursive: true });

  let manifest = { version: null };
  if (fs.existsSync(source)) {
    const bytes = fs.readFileSync(source);
    try {
      manifest = { version: JSON.parse(bytes.toString('utf8')).version ?? null };
    } catch (error) {
      console.warn(`[catálogo] ${source} não é JSON válido: ${error.message}`);
    }
    if (manifest.version && (!fs.existsSync(target) || !fs.readFileSync(target).equals(bytes))) fs.writeFileSync(target, bytes);
  }
  // Sem catálogo gerado, um arquivo vazio: o require continua válido e o app só não importa nada.
  if (!manifest.version && !fs.existsSync(target)) fs.writeFileSync(target, '');
  const text = `${JSON.stringify(manifest)}\n`;
  if (!fs.existsSync(manifestPath) || fs.readFileSync(manifestPath, 'utf8') !== text) fs.writeFileSync(manifestPath, text);
}

module.exports = { prepareEmbeddedCatalog };

if (require.main === module) {
  prepareEmbeddedCatalog(path.resolve(__dirname, '../..'));
  console.log(fs.readFileSync(path.resolve(__dirname, 'embedded/manifest.json'), 'utf8').trim());
}
