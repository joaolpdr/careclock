import fs from 'node:fs';
import path from 'node:path';
import { readSheet } from 'read-excel-file/node';

import { buildCatalog, versionFromFileName } from '../../src/catalog/build/assemble';
import { parseCsv } from '../../src/catalog/build/csv';
import { encodeCatalog } from '../../src/catalog/build/encode';

/** Lê os argumentos: dois caminhos (PMC e ANVISA) e opções --out / --version. */
function readArgs(argv: string[]): { pmc: string; anvisa: string; out: string; version: string | null } {
  const positional: string[] = [];
  let out = path.resolve(process.cwd(), 'assets/catalog/catalogo.json');
  let version: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') out = path.resolve(argv[++i]);
    else if (a === '--version') version = argv[++i];
    else if (a === '--pmc' || a === '--anvisa') positional[a === '--pmc' ? 0 : 1] = argv[++i];
    else positional.push(a);
  }
  const [pmc, anvisa] = positional;
  if (!pmc || !anvisa) {
    console.error('Uso: npm run catalog:build -- <Lista_PMC.xlsx> <DADOS_ABERTOS_MEDICAMENTOS.csv> [--out arquivo] [--version AAAA-MM]');
    process.exit(1);
  }
  return { pmc, anvisa, out, version };
}

function percent(part: number, total: number): string {
  return total ? `${((part / total) * 100).toFixed(1)}%` : '0%';
}

async function main(): Promise<void> {
  const args = readArgs(process.argv.slice(2));
  const version = args.version ?? versionFromFileName(path.basename(args.pmc)) ?? new Date().toISOString().slice(0, 7);

  console.log(`Lendo ${path.basename(args.pmc)} (aba "Lista PMC")…`);
  const cmed = await readSheet(args.pmc, 'Lista PMC');

  console.log(`Lendo ${path.basename(args.anvisa)} (Latin-1)…`);
  const anvisaText = new TextDecoder('latin1').decode(fs.readFileSync(args.anvisa));
  const anvisa = parseCsv(anvisaText, ';');

  const { file, stats } = buildCatalog(cmed, anvisa, { version });
  const json = encodeCatalog(file);
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, json);

  const total = file.entries.length;
  const rx = Object.entries(stats.byPrescription)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${v} (${percent(v, stats.cmedEntries)})`)
    .join(', ');
  const bytes = Buffer.byteLength(json);
  console.log('');
  console.log(`Catálogo ${version} → ${path.relative(process.cwd(), args.out)}`);
  console.log(`  Linhas CMED lidas: ${stats.cmedRows}`);
  console.log(`  Fora: hospitalar ${stats.skippedHospital}, registro inativo ${stats.skippedInactive}, sem registro na ANVISA ${stats.skippedNotInAnvisa}, repetidas ${stats.skippedDuplicate}`);
  console.log(`  Entradas: ${total} (CMED ${stats.cmedEntries} + só nome ${stats.nameOnly})`);
  console.log(`  Caixa reconhecida (packageSize): ${stats.withPackageSize} de ${stats.cmedEntries} (${percent(stats.withPackageSize, stats.cmedEntries)})`);
  console.log(`  Forma não reconhecida: ${stats.formNotRecognized}; tarja não informada ("- (*)", tipo deduzido): ${stats.tarjaUnknown}`);
  console.log(`  Tipo de receita (CMED): ${rx}`);
  console.log(`  Tamanho do arquivo: ${(bytes / 1024 / 1024).toFixed(2)} MB (${bytes} bytes)`);
  if (process.env.CATALOG_VERBOSE) {
    console.log('\nAmostra sem caixa reconhecida:');
    for (const s of stats.noPackageSamples) console.log(`  ${s}`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
