const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Migrations do Drizzle são arquivos .sql
config.resolver.sourceExts.push('sql');

// Catálogo de medicamentos (docs/CATALOGO.md, "No app"). O Metro sempre trata .json como código: uma cópia de
// assets/catalog/catalogo.json com a extensão .catalog entra como arquivo (asset). Gerada a cada `expo start`/build;
// à mão: `npm run catalog:embed`.
config.resolver.assetExts.push('catalog');
require('./src/catalog/prepare-embedded').prepareEmbeddedCatalog(__dirname);

module.exports = config;
