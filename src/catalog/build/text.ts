/**
 * Funções de texto usadas pelo gerador do catálogo (scripts/catalog).
 * Tudo aqui é puro: recebe texto da planilha e devolve texto pronto para o app.
 */

/** Tira acentos: "PÓ" → "PO", "SEGURANÇA" → "SEGURANCA". */
export function stripAccents(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Palavras curtas que ficam em minúsculas no meio do nome ("Cloridrato de Metformina"). */
const LOWER_WORDS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'EM', 'COM', 'PARA', 'SEM', 'A', 'O', 'AS', 'OS']);

/** Siglas que têm vogal mas devem ficar em maiúsculas. */
const KNOWN_ACRONYMS = new Set(['EMS', 'UCB', 'AAS', 'ODT', 'HCT', 'XR', 'XL', 'SR', 'CR', 'LP', 'AP', 'MR', 'LA', 'DUO', 'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII']);

function isAcronym(word: string): boolean {
  const plain = stripAccents(word).replace(/[^A-Z0-9]/g, '');
  if (!plain) return true; // só símbolos ("+", "-", "&")
  if (KNOWN_ACRONYMS.has(plain)) return true;
  if (/\d/.test(plain)) return true; // "T4", "B12", "D3"
  if (plain.length === 1) return true; // "Baycuten N"
  // Sem vogal e curta: "XR", "HCT", "MSD", "GSK".
  return plain.length <= 4 && !/[AEIOUY]/.test(plain);
}

function capitalize(word: string): string {
  const lower = word.toLocaleLowerCase('pt-BR');
  // Primeira letra (pula pontuação inicial, ex.: "(teste").
  return lower.replace(/\p{L}/u, (c) => c.toLocaleUpperCase('pt-BR'));
}

/** Uma palavra em caixa de título, respeitando siglas e partes separadas por "-" ou "/". */
function titleWord(word: string): string {
  if (/^[A-Z]\.([A-Z]\.?)+$/.test(stripAccents(word))) return word; // "S.A.", "S.A"
  if (/^[A-Z]\/[A-Z]$/.test(word)) return word; // "S/A"
  return word
    .split(/([-/])/)
    .map((part) => (part === '-' || part === '/' ? part : isAcronym(part) ? part : capitalize(part)))
    .join('');
}

/**
 * Caixa de título: "RIVOTRIL" → "Rivotril", "GLIFAGE XR" → "Glifage XR",
 * "CLORIDRATO DE METFORMINA" → "Cloridrato de Metformina".
 */
export function titleCase(text: string): string {
  const words = text.trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  return words
    .map((w, i) => {
      const upper = w.toLocaleUpperCase('pt-BR');
      if (i > 0 && LOWER_WORDS.has(stripAccents(upper))) return upper.toLocaleLowerCase('pt-BR');
      return titleWord(upper);
    })
    .join(' ');
}

/**
 * Caixa de frase, para nomes de genéricos (que são o próprio princípio ativo):
 * "LEVOTIROXINA SÓDICA" → "Levotiroxina sódica". Siglas continuam em maiúsculas.
 */
export function sentenceCase(text: string): string {
  const words = text.trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  return words
    .map((w, i) => {
      const upper = w.toLocaleUpperCase('pt-BR');
      if (i === 0) return titleWord(upper);
      if (isAcronym(upper) && !/^[A-Z]$/.test(stripAccents(upper))) return upper;
      return upper.toLocaleLowerCase('pt-BR');
    })
    .join(' ');
}

/** SUBSTÂNCIA → princípio ativo: minúsculas, várias separadas por ";" viram "a + b". */
export function formatActiveIngredient(substance: string): string {
  return substance
    .split(';')
    .map((s) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR'))
    .filter(Boolean)
    .join(' + ');
}

/** Nome do laboratório: "BAYER S.A." → "Bayer S.A."; tira o CNPJ do começo ("0000 - EMPRESA"). */
export function formatManufacturer(raw: string): string {
  const name = raw.replace(/^\s*\d[\d./-]*\s*-\s*/, '').trim();
  return titleCase(name).replace(/\bLtda\b\.?/g, 'Ltda');
}

/** Texto de busca: sem acento e em minúsculas (o app usa a mesma ideia na coluna normalizada). */
export function searchKey(text: string): string {
  return stripAccents(text).toLowerCase();
}
