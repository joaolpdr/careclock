/**
 * Gerador do catálogo de medicamentos (ANVISA/CMED → assets/catalog/catalogo.json).
 *
 * Uso: npm run catalog:build -- <Lista_PMC_*.xlsx> <DADOS_ABERTOS_MEDICAMENTOS.csv> [--out arquivo] [--version AAAA-MM]
 *
 * Roda direto no Node (≥ 22.18), que entende TypeScript sem compilar. Este arquivo só ensina o Node
 * a achar imports sem extensão ("./text" → "./text.ts"), como o resto do projeto escreve.
 */
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith('.') && !/\.[cm]?[jt]s$/.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw error;
    }
  },
});

await import('./main.ts');
