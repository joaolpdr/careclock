const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Migrations do Drizzle são arquivos .sql
config.resolver.sourceExts.push('sql');

module.exports = config;
