import type { DosageUnit } from '../../domain/types';
import { stripAccents } from './text';

/**
 * Interpreta a coluna APRESENTAÇÃO da lista CMED.
 *
 * Formato típico: "<concentração> <forma> <embalagem> X <quantidade> [+ acessórios]", ex.:
 *   "10 MG COM REV CT BL AL AL X 30"
 *   "500 MG/ML SOL OR CT FR GOT X 20 ML"
 *   "(50 + 1000) MG COM REV CT 2 BL AL AL X 14"
 *
 * Regra de ouro: isto vira estoque de remédio. Quando a quantidade da caixa não é certa
 * (kit, embalagem hospitalar/fracionável, gotas sem contagem, caneta multidose…),
 * `packageSize` fica `null` e a pessoa digita.
 */
export interface ParsedPresentation {
  /** Ex.: "0,5 mg", "2,5 mg/ml", "50 + 1000 mg". Vazio quando a planilha não traz. */
  strength: string;
  /** Forma por extenso, ex.: "Comprimido revestido". Vazio quando não reconhecida. */
  form: string;
  unit: DosageUnit;
  /** Quantidade da embalagem na `unit`; `null` quando não dá para ter certeza. */
  packageSize: number | null;
  /** Ex.: "caixa com 30", "frasco de 120 ml". */
  packageLabel: string;
  /** A forma farmacêutica foi reconhecida? (para o resumo do gerador) */
  formRecognized: boolean;
}

// ---------------------------------------------------------------------------
// Normalização

/** Arruma espaços e grafias soltas da planilha antes de quebrar em palavras. */
export function normalizePresentation(raw: string): string {
  return stripAccents(raw.toUpperCase())
    .replace(/[ \t]/g, ' ')
    .replace(/Μ/g, 'M') // "μ" grego que às vezes aparece
    .replace(/\bCTBL\b/g, 'CT BL')
    .replace(/\bCOMREV\b/g, 'COM REV')
    .replace(/\b([A-Z]{2,})X(?= ?\d)/g, '$1 X') // "TRANSX 0,4 ML", "ALX 90"
    .replace(/([A-Z])\.(?=\s|$)/g, '$1') // "SOL. INJ."
    .replace(/([A-Z])\+(?=[A-Z])/g, '$1/') // "PVC+PVDC" é material, não kit
    .replace(/\bX(?=\d)/g, 'X ')
    .replace(/(\d)([A-Z%])/g, '$1 $2') // "5MG" → "5 MG", "8G" → "8 G"
    .replace(/\s*\+\s*/g, ' + ')
    .replace(/\s*\/\s*/g, '/')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Concentração

const STRENGTH_UNITS = new Set([
  'MG', 'MCG', 'G', 'KG', 'ML', 'L', 'UI', 'U', 'UFC', 'UFP', 'MEQ', 'MMOL', 'MOL', '%', 'DOSE', 'DOSES',
  'ACION', 'H', 'GOTA', 'GT', 'MUI', 'KUI', 'UTR', 'MCL', 'UEL', 'IMU', 'MU', 'M', 'CM', 'CM2', 'CH', 'DH',
  'UI.', 'U.I.', 'DIA', 'MILHOES', 'BILHOES', 'MICROG', 'NG', 'UNT', 'UPF', 'SBU',
]);

function isNumber(token: string): boolean {
  return /^\d[\d.,]*$/.test(token);
}

function isStrengthToken(token: string): boolean {
  if (token === '+') return true;
  const core = token.replace(/[()]/g, '');
  if (!core) return true;
  return core.split('/').every((part) => {
    if (part === '' || isNumber(part)) return true;
    return STRENGTH_UNITS.has(part.replace(/^\d[\d.,]*/, ''));
  });
}

const UNIT_DISPLAY: Record<string, string> = {
  MG: 'mg', MCG: 'mcg', G: 'g', KG: 'kg', ML: 'ml', L: 'l', MEQ: 'mEq', MMOL: 'mmol', MOL: 'mol',
  DOSE: 'dose', DOSES: 'doses', ACION: 'acionamento', H: 'h', GOTA: 'gota', GT: 'gota', CM: 'cm', CM2: 'cm²',
  MICROG: 'mcg', NG: 'ng', MCL: 'mcl', DIA: 'dia', 'U.I.': 'UI', 'UI.': 'UI', MILHOES: 'milhões', BILHOES: 'bilhões',
};

/** "125,0" → "125"; "0,50" → "0,5"; "1.000" fica. */
function tidyNumber(n: string): string {
  if (!n.includes(',')) return n;
  const [int, dec] = n.split(',');
  const trimmed = dec.replace(/0+$/, '');
  return trimmed ? `${int},${trimmed}` : int;
}

function formatStrengthToken(token: string): string {
  return token.replace(/[A-Z.%²]+|\d[\d.,]*/g, (piece) => {
    if (/^\d/.test(piece)) return tidyNumber(piece);
    return UNIT_DISPLAY[piece] ?? piece;
  });
}

/** Junta os pedaços da concentração em texto legível: "(50 + 1000) MG" → "50 + 1000 mg". */
export function formatStrength(tokens: string[]): string {
  let text = tokens.map(formatStrengthToken).join(' ');
  // Parênteses que só agrupam números: "(50 + 1000) mg" → "50 + 1000 mg".
  text = text.replace(/^\(([\d.,+ ]+)\)\s*(?=[a-zA-Zµ%])/, '$1 ');
  text = text.replace(/(\d) %/g, '$1%');
  const open = (text.match(/\(/g) ?? []).length;
  const close = (text.match(/\)/g) ?? []).length;
  if (open !== close) text = text.replace(/[()]/g, '');
  return text.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Forma farmacêutica

type HeadKind = 'tablet' | 'capsule' | 'countable' | 'liquid' | 'powder' | 'topical' | 'spray';

interface Head {
  name: string;
  fem: boolean;
  kind: HeadKind;
}

/** Palavra que abre a forma farmacêutica. */
const HEADS: Record<string, Head> = {
  COM: { name: 'Comprimido', fem: false, kind: 'tablet' },
  COMP: { name: 'Comprimido', fem: false, kind: 'tablet' },
  DRG: { name: 'Drágea', fem: true, kind: 'tablet' },
  CAP: { name: 'Cápsula', fem: true, kind: 'capsule' },
  CAPS: { name: 'Cápsula', fem: true, kind: 'capsule' },
  SOL: { name: 'Solução', fem: true, kind: 'liquid' },
  SUS: { name: 'Suspensão', fem: true, kind: 'liquid' },
  SUSP: { name: 'Suspensão', fem: true, kind: 'liquid' },
  EMU: { name: 'Emulsão', fem: true, kind: 'liquid' },
  EMUL: { name: 'Emulsão', fem: true, kind: 'liquid' },
  XPE: { name: 'Xarope', fem: false, kind: 'liquid' },
  ELX: { name: 'Elixir', fem: false, kind: 'liquid' },
  ELIXIR: { name: 'Elixir', fem: false, kind: 'liquid' },
  LIQ: { name: 'Líquido', fem: false, kind: 'liquid' },
  TINT: { name: 'Tintura', fem: true, kind: 'liquid' },
  PO: { name: 'Pó', fem: false, kind: 'powder' },
  GRAN: { name: 'Granulado', fem: false, kind: 'powder' },
  CREM: { name: 'Creme', fem: false, kind: 'topical' },
  CREME: { name: 'Creme', fem: false, kind: 'topical' },
  CR: { name: 'Creme', fem: false, kind: 'topical' },
  POM: { name: 'Pomada', fem: true, kind: 'topical' },
  GEL: { name: 'Gel', fem: false, kind: 'topical' },
  GELE: { name: 'Gel', fem: false, kind: 'topical' },
  GL: { name: 'Gel', fem: false, kind: 'topical' },
  LOC: { name: 'Loção', fem: true, kind: 'topical' },
  LOCAO: { name: 'Loção', fem: true, kind: 'topical' },
  XAMP: { name: 'Xampu', fem: false, kind: 'topical' },
  SHAMP: { name: 'Xampu', fem: false, kind: 'topical' },
  SHAMPOO: { name: 'Xampu', fem: false, kind: 'topical' },
  ESM: { name: 'Esmalte', fem: false, kind: 'topical' },
  ESMALTE: { name: 'Esmalte', fem: false, kind: 'topical' },
  SAB: { name: 'Sabonete', fem: false, kind: 'topical' },
  COLUT: { name: 'Colutório', fem: false, kind: 'topical' },
  OLEO: { name: 'Óleo', fem: false, kind: 'topical' },
  AER: { name: 'Aerossol', fem: false, kind: 'spray' },
  SPR: { name: 'Spray', fem: false, kind: 'spray' },
  SPRAY: { name: 'Spray', fem: false, kind: 'spray' },
  SUP: { name: 'Supositório', fem: false, kind: 'countable' },
  OVL: { name: 'Óvulo', fem: false, kind: 'countable' },
  ADES: { name: 'Adesivo', fem: false, kind: 'countable' },
  PAS: { name: 'Pastilha', fem: true, kind: 'countable' },
  PAST: { name: 'Pastilha', fem: true, kind: 'countable' },
  GOMA: { name: 'Goma de mascar', fem: true, kind: 'countable' },
  FIL: { name: 'Filme', fem: false, kind: 'countable' },
  IMPL: { name: 'Implante', fem: false, kind: 'countable' },
  IMPLANTE: { name: 'Implante', fem: false, kind: 'countable' },
  DIU: { name: 'Dispositivo intrauterino', fem: false, kind: 'countable' },
  ANEL: { name: 'Anel', fem: false, kind: 'countable' },
  EMPL: { name: 'Emplastro', fem: false, kind: 'countable' },
  LIOF: { name: 'Liofilizado', fem: false, kind: 'countable' },
};

/** Adjetivos e complementos: [masculino, feminino]. */
const MODIFIERS: Record<string, [string, string]> = {
  REV: ['revestido', 'revestida'],
  RV: ['revestido', 'revestida'],
  VER: ['revestido', 'revestida'],
  DURA: ['duro', 'dura'],
  DUR: ['duro', 'dura'],
  MOLE: ['mole', 'mole'],
  ORODISP: ['orodispersível', 'orodispersível'],
  SUBL: ['sublingual', 'sublingual'],
  'SUB-LING': ['sublingual', 'sublingual'],
  SUB: ['sublingual', 'sublingual'],
  EFEV: ['efervescente', 'efervescente'],
  EFERV: ['efervescente', 'efervescente'],
  MAST: ['mastigável', 'mastigável'],
  DISP: ['dispersível', 'dispersível'],
  VAG: ['vaginal', 'vaginal'],
  GIN: ['ginecológico', 'ginecológica'],
  GINEC: ['ginecológico', 'ginecológica'],
  OR: ['oral', 'oral'],
  ORAL: ['oral', 'oral'],
  INJ: ['injetável', 'injetável'],
  OFT: ['oftálmico', 'oftálmica'],
  OF: ['oftálmico', 'oftálmica'],
  OCU: ['oftálmico', 'oftálmica'],
  DERM: ['dermatológico', 'dermatológica'],
  DER: ['dermatológico', 'dermatológica'],
  NAS: ['nasal', 'nasal'],
  NASAL: ['nasal', 'nasal'],
  OTO: ['otológico', 'otológica'],
  OTOL: ['otológico', 'otológica'],
  TOP: ['tópico', 'tópica'],
  CAPI: ['capilar', 'capilar'],
  BUC: ['bucal', 'bucal'],
  BUCAL: ['bucal', 'bucal'],
  URET: ['uretral', 'uretral'],
  RETAL: ['retal', 'retal'],
  TRANSD: ['transdérmico', 'transdérmica'],
  LIOF: ['liofilizado', 'liofilizada'],
  LIOFILO: ['liofilizado', 'liofilizada'],
  LIOFILIZADO: ['liofilizado', 'liofilizada'],
  GEL: ['gelatinoso', 'gelatinosa'],
  ENCAP: ['encapsulado', 'encapsulada'],
  AQUOSA: ['aquoso', 'aquosa'],
  PED: ['pediátrico', 'pediátrica'],
  INF: ['infantil', 'infantil'],
  AD: ['adulto', 'adulto'],
  ADU: ['adulto', 'adulto'],
  AP: ['de ação prolongada', 'de ação prolongada'],
  INAL: ['para inalação', 'para inalação'],
  INALACAO: ['para inalação', 'para inalação'],
  NEB: ['para nebulização', 'para nebulização'],
  NEBUL: ['para nebulização', 'para nebulização'],
  INFUS: ['para infusão', 'para infusão'],
  DIL: ['para diluição', 'para diluição'],
  AER: ['aerossol', 'aerossol'],
  SPR: ['spray', 'spray'],
  SPRAY: ['spray', 'spray'],
  MICROG: ['com microgrânulos', 'com microgrânulos'],
  MCGRAN: ['com microgrânulos', 'com microgrânulos'],
  MGRAN: ['com microgrânulos', 'com microgrânulos'],
};

const RELEASE: Record<string, string> = {
  PROL: 'de liberação prolongada',
  PROLONG: 'de liberação prolongada',
  RETARD: 'de liberação retardada',
  RET: 'de liberação retardada',
  CONT: 'de liberação controlada',
  CONTROL: 'de liberação controlada',
  MOD: 'de liberação modificada',
};

const PASTE: Head = { name: 'Pasta', fem: true, kind: 'topical' };

/** Vias que tornam o produto injetável (conta por ampola/seringa/frasco-ampola). */
const INJECTION_WORDS = new Set(['INJ', 'INFUS', 'DEPOT']);

/** Palavras que encerram a forma e começam a embalagem. */
const PACK_START = new Set([
  'CT', 'CX', 'EMB', 'FR', 'FRS', 'BL', 'BLS', 'ENV', 'ENVOL', 'BG', 'TB', 'AMP', 'FA', 'SER', 'CAR', 'CARP', 'CAN',
  'BOLS', 'STR', 'SACH', 'POTE', 'PT', 'FLAC', 'LT', 'X', '+', 'KIT', 'DISPLAY', 'BOMBO', 'EST', 'PACK',
]);

interface FormInfo {
  head: Head | null;
  /** Segunda forma dentro da mesma frase ("PO ... SUS OR" → suspensão). */
  target: string | null;
  text: string;
  words: Set<string>;
  /** Há dois produtos na mesma caixa ("COM REV CAP DURA"). */
  kit: boolean;
}

function parseForm(tokens: string[]): FormInfo {
  const words = new Set(tokens);
  let head: Head | null = null;
  let target: string | null = null;
  let kit = false;
  let fem = false;
  const parts: string[] = [];
  let pendingPara = false;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'P/' || t === 'C/') {
      pendingPara = t === 'P/';
      continue;
    }
    if (t.startsWith('P/') && t.length > 2) {
      // "P/INAL", "P/NEBUL", "P/SUS" (o "/" foi colado na normalização)
      const rest = t.slice(2);
      if (head && HEADS[rest]) {
        target = rest;
        parts.push('para ' + HEADS[rest].name.toLocaleLowerCase('pt-BR'));
        fem = HEADS[rest].fem;
        words.add(rest);
        continue;
      }
      const mod = MODIFIERS[rest];
      if (mod) parts.push(mod[0]);
      words.add(t.slice(2));
      continue;
    }
    if (!head) {
      const h = HEADS[t];
      if (h) {
        head = h;
        fem = h.fem;
        parts.push(h.name);
      }
      continue;
    }
    if (t === 'LIB') {
      const next = tokens[i + 1];
      if (next && RELEASE[next]) {
        parts.push(RELEASE[next]);
        i++;
      }
      continue;
    }
    if ((t === 'RETARD' || t === 'PROL') && RELEASE[t]) {
      parts.push(RELEASE[t]);
      continue;
    }
    if (t === 'RET') {
      parts.push('retal');
      continue;
    }
    if (t === 'GOT' || t === 'GTS') {
      continue; // tratado no fim ("em gotas")
    }
    if (t === 'DUPLA' && tokens[i + 1] === 'CAM') {
      parts.push('de dupla camada');
      i++;
      continue;
    }
    // Segunda forma: "PO SUS OR" → "Pó para suspensão oral"; "COM REV CAP DURA" → kit.
    const second = HEADS[t];
    if (second && t !== 'GEL' && t !== 'AER' && t !== 'SPR' && t !== 'SPRAY' && t !== 'LIOF') {
      if (t === 'CAP' && (head.kind === 'liquid' || head.kind === 'topical')) {
        parts.push('capilar'); // "SOL CAP" = solução capilar
        continue;
      }
      if ((head.kind === 'tablet' || head.kind === 'capsule') && (second.kind === 'tablet' || second.kind === 'capsule')) {
        kit = true;
        parts.push('e ' + second.name.toLocaleLowerCase('pt-BR'));
        fem = second.fem;
        continue;
      }
      if (head.kind === 'capsule' && t === 'PO') {
        parts.push('com pó'); // "CAP DURA PO INAL" = cápsula com pó para inalação
        continue;
      }
      target = t;
      parts.push('para ' + second.name.toLocaleLowerCase('pt-BR'));
      fem = second.fem;
      pendingPara = false;
      continue;
    }
    if (pendingPara && HEADS[t]) {
      target = t;
      parts.push('para ' + HEADS[t].name.toLocaleLowerCase('pt-BR'));
      fem = HEADS[t].fem;
      pendingPara = false;
      continue;
    }
    const mod = MODIFIERS[t];
    if (mod) {
      const word = fem ? mod[1] : mod[0];
      if (!parts.includes(word)) parts.push(word);
    }
    // Palavras desconhecidas (cor, sabor, siglas de via como IV/IM/SC) são ignoradas no texto.
  }

  const drops = words.has('GOT') || words.has('GTS');
  if (drops && head && (head.kind === 'liquid') && !parts.some((p) => p.includes('gotas'))) parts.push('em gotas');

  return { head, target, text: parts.join(' '), words, kit };
}

// ---------------------------------------------------------------------------
// Embalagem

interface ContainerName {
  one: string;
  many: string;
}

const CONTAINERS: Record<string, ContainerName> = {
  BL: { one: 'blister', many: 'blisters' },
  BLS: { one: 'blister', many: 'blisters' },
  STR: { one: 'strip', many: 'strips' },
  STRIP: { one: 'strip', many: 'strips' },
  FR: { one: 'frasco', many: 'frascos' },
  FRS: { one: 'frasco', many: 'frascos' },
  FA: { one: 'frasco-ampola', many: 'frascos-ampola' },
  AMP: { one: 'ampola', many: 'ampolas' },
  SER: { one: 'seringa', many: 'seringas' },
  CAR: { one: 'carpule', many: 'carpules' },
  CARP: { one: 'carpule', many: 'carpules' },
  CAN: { one: 'caneta', many: 'canetas' },
  ENV: { one: 'envelope', many: 'envelopes' },
  SACH: { one: 'sachê', many: 'sachês' },
  BG: { one: 'bisnaga', many: 'bisnagas' },
  TB: { one: 'tubo', many: 'tubos' },
  POTE: { one: 'pote', many: 'potes' },
  PT: { one: 'pote', many: 'potes' },
  FLAC: { one: 'flaconete', many: 'flaconetes' },
  BOLS: { one: 'bolsa', many: 'bolsas' },
  LT: { one: 'lata', many: 'latas' },
};

/** Embalagens que podem vir dentro de um blister. */
const INNER_CONTAINERS = new Set(['SER', 'AMP', 'FA', 'CAR', 'CARP', 'CAN', 'FR', 'FLAC']);

/** Embalagens de dose única: cada uma conta como 1 unidade. */
const SINGLE_DOSE = new Set(['AMP', 'SER', 'FLAC', 'ENV', 'SACH', 'FA']);

/** Palavras que podem ficar entre "CT" e a embalagem ("CT 4 ENVOL SER", "CT 2 X SER"). */
const FILLER = new Set(['X', 'ENVOL', 'EST', 'C/', 'EMB', 'CT', 'CX']);

const DOSE_WORDS = new Set(['DOSES', 'DOSE', 'DOS', 'ACION', 'ACIONAMENTOS', 'APLIC', 'APLICACOES', 'JATOS', 'PUFF', 'PUFFS']);
const MEASURE_WORDS: Record<string, string> = { ML: 'ml', G: 'g', MG: 'mg', L: 'l', KG: 'kg' };

/** Partes depois de "+" que indicam outro produto na caixa (e não um copo ou uma agulha). */
const KIT_CONTAINERS = new Set(['BL', 'BLS', 'STR', 'FR', 'FRS', 'AMP', 'FA', 'ENV', 'SACH', 'TB', 'BG', 'POTE']);

interface PackInfo {
  outer: boolean;
  container: string | null;
  containerCount: number | null;
  qty: number | null;
  /** 'count' = sem unidade (30 comprimidos), 'doses', ou unidade de medida ('ml', 'g'…). */
  qtyUnit: 'count' | 'doses' | string | null;
  qtyText: string;
  doses: number | null;
  kit: boolean;
  hospital: boolean;
  fractional: boolean;
  dropper: boolean;
  spray: boolean;
}

/** "1,5" → 1.5; "1.000" → 1000; "0,50" → 0.5. */
export function parseQuantity(text: string): number | null {
  if (!/^\d[\d.,]*$/.test(text)) return null;
  let t = text;
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  t = t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Número em português: 1.5 → "1,5". */
export function formatQuantity(n: number): string {
  return String(Math.round(n * 1000) / 1000).replace('.', ',');
}

function hasFormWord(tokens: string[]): boolean {
  return tokens.some((t) => HEADS[t] && t !== 'GEL' && t !== 'SPR' && t !== 'LIOF');
}

function parsePack(text: string, formKit: boolean): PackInfo {
  const hospital = /\bEMB\.? ?HOSP|\bHOSPITALAR/.test(text);
  const fractional = /\bFRAC/.test(text);
  // Tira observações entre parênteses ("(EMB FRAC)", "(SABOR UVA)") e parêntese que ficou aberto.
  let clean = text;
  for (let k = 0; k < 3; k++) clean = clean.replace(/\([^()]*\)/g, ' ');
  clean = clean.replace(/\(.*$/, ' ').replace(/\)/g, ' ').replace(/\s+/g, ' ').trim();

  const startsWithPlus = clean.startsWith('+');
  const pieces = clean.split(' + ').map((p) => p.trim()).filter(Boolean);
  let kit = formKit || startsWithPlus;
  let main = pieces[0] ?? '';
  let extras = pieces.slice(1);
  if (startsWithPlus) {
    // "50 MG COM REV + 100 MG COM REV CT BL X 14": a caixa vem depois do último produto.
    const withOuter = pieces.findIndex((p) => /\b(CT|CX)\b/.test(p));
    main = withOuter >= 0 ? pieces[withOuter].replace(/^.*?\b(?=CT|CX)/, '') : main.replace(/^\+\s*/, '');
    extras = withOuter >= 0 ? pieces.slice(withOuter + 1) : extras;
  }

  const tokens = main.split(' ').filter(Boolean);
  const outerIdx = tokens.findIndex((t) => t === 'CT' || t === 'CX');
  const searchFrom = outerIdx >= 0 ? outerIdx + 1 : 0;
  let containerIdx = -1;
  for (let i = searchFrom; i < tokens.length; i++) {
    if (CONTAINERS[tokens[i]]) {
      containerIdx = i;
      break;
    }
    if (tokens[i] === 'X' && i + 1 < tokens.length && parseQuantity(tokens[i + 1]) && !CONTAINERS[tokens[i + 2] ?? '']) break;
  }
  // "CT BL X 6 SER PREENC": o blister só embala; o que conta é a seringa.
  // "CT 5 BL 10 FA": 5 blisters com 10 frascos-ampola cada = 50.
  let blisterIdx = -1;
  if (containerIdx >= 0 && (tokens[containerIdx] === 'BL' || tokens[containerIdx] === 'BLS')) {
    for (let i = containerIdx + 1; i < tokens.length; i++) {
      if (tokens[i] === 'X' && parseQuantity(tokens[i + 1] ?? '') && !INNER_CONTAINERS.has(tokens[i + 2] ?? '')) break;
      if (INNER_CONTAINERS.has(tokens[i])) {
        blisterIdx = containerIdx;
        containerIdx = i;
        break;
      }
    }
  }
  const container = containerIdx >= 0 ? tokens[containerIdx] : null;

  let containerCount: number | null = null;
  /** Número logo antes da posição `idx`, pulando palavras de recheio, sem passar de `stop`. */
  const countBefore = (idx: number, stop: number): number | null => {
    for (let i = idx - 1; i >= stop; i--) {
      const t = tokens[i];
      if (/^\d+$/.test(t) && Number(t) > 0) return Number(t);
      if (!FILLER.has(t) || t === 'BL' || t === 'BLS') return null;
    }
    return null;
  };
  if (containerIdx >= 0) {
    if (blisterIdx >= 0) {
      const inner = countBefore(containerIdx, blisterIdx + 1);
      const blisters = countBefore(blisterIdx, searchFrom);
      containerCount = inner !== null || blisters !== null ? (inner ?? 1) * (blisters ?? 1) : null;
    } else {
      containerCount = countBefore(containerIdx, searchFrom);
    }
  }

  // Quantidade: primeiro "X <número>" depois da embalagem.
  let qty: number | null = null;
  let qtyUnit: PackInfo['qtyUnit'] = null;
  let qtyText = '';
  for (let i = containerIdx >= 0 ? containerIdx + 1 : searchFrom; i < tokens.length - 1; i++) {
    if (tokens[i] !== 'X') continue;
    const n = parseQuantity(tokens[i + 1]);
    if (n === null) continue;
    // "CT 2 X SER" (o número é das embalagens) já foi lido acima; aqui é a quantidade.
    if (CONTAINERS[tokens[i + 2] ?? ''] && containerIdx < 0) continue;
    qty = n;
    const next = tokens[i + 2] ?? '';
    if (MEASURE_WORDS[next]) qtyUnit = MEASURE_WORDS[next];
    else if (DOSE_WORDS.has(next)) qtyUnit = 'doses';
    else qtyUnit = 'count';
    qtyText = tokens[i + 1];
    break;
  }

  // Doses podem aparecer depois de um "+" ("TB AL + DISPOSITIVO X 200 DOSES").
  let doses: number | null = null;
  const doseMatch = text.match(/(?:\bX |\()(\d[\d.]*) (DOSES|DOSE|DOS|ACION|ACIONAMENTOS|APLICACOES|JATOS|PUFFS?)\b/);
  if (doseMatch) doses = parseQuantity(doseMatch[1]);

  // Partes extras que são outro produto → kit.
  for (const extra of extras) {
    const et = extra.split(' ');
    if (et.every((t) => /^\d+$/.test(t))) {
      kit = true; // "X 14 + 14 + 14"
      continue;
    }
    if (et.includes('DIL') || et.includes('DILUENTE')) continue; // diluente do injetável
    if (hasFormWord(et)) {
      kit = true;
      continue;
    }
    const startsWithContainer = KIT_CONTAINERS.has(et[0]) || (/^\d+$/.test(et[0]) && KIT_CONTAINERS.has(et[1] ?? ''));
    if (startsWithContainer && /\bX \d/.test(extra) && !/\b(ML|G|DOSES?|ACION)\b/.test(extra)) kit = true;
  }

  const all = clean.split(' ');
  return {
    outer: outerIdx >= 0,
    container,
    containerCount,
    qty,
    qtyUnit,
    qtyText,
    doses,
    kit,
    hospital,
    fractional,
    dropper: all.includes('GOT') || all.includes('CGT') || all.includes('GTS') || /\bCONTA[- ]?GOTAS\b/.test(clean),
    spray: all.includes('SPR') || all.includes('SPRAY') || all.includes('VALV'),
  };
}

// ---------------------------------------------------------------------------
// Rótulos

function containerWord(code: string | null, count: number): string {
  if (!code) return count === 1 ? 'unidade' : 'unidades';
  const c = CONTAINERS[code];
  return count === 1 ? c.one : c.many;
}

/** "frasco de 120 ml", "caixa com 2 frascos de 100 ml", "caixa com 4 seringas de 0,9 ml". */
function measureLabel(pack: PackInfo, measure: string | null): string {
  const n = pack.containerCount ?? 1;
  const what = pack.container ? containerWord(pack.container, n) : '';
  const amount = measure ? ` de ${measure}` : '';
  if (pack.container && (n > 1 || (pack.outer && SINGLE_DOSE.has(pack.container)))) {
    return `caixa com ${n} ${what}${amount}`;
  }
  if (what) return `${what}${amount}`;
  return measure ? `embalagem de ${measure}` : '';
}

function measureText(pack: PackInfo): string | null {
  if (pack.qty === null || pack.qtyUnit === null || pack.qtyUnit === 'count') return null;
  if (pack.qtyUnit === 'doses') return `${formatQuantity(pack.qty)} ${pack.qty === 1 ? 'dose' : 'doses'}`;
  return `${pack.qtyText ? formatQuantity(pack.qty) : ''} ${pack.qtyUnit}`.trim();
}

// ---------------------------------------------------------------------------
// Tudo junto

function capitalizeFirst(text: string): string {
  return text ? text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1) : text;
}

export function parsePresentation(raw: string): ParsedPresentation {
  const norm = normalizePresentation(raw ?? '');
  const tokens = norm.split(' ').filter(Boolean);

  let i = 0;
  while (i < tokens.length && isStrengthToken(tokens[i])) i++;
  // Concentração não termina em "+" solto.
  let strengthEnd = i;
  while (strengthEnd > 0 && tokens[strengthEnd - 1] === '+') strengthEnd--;
  const strength = formatStrength(tokens.slice(0, strengthEnd));

  const formTokens: string[] = [];
  while (i < tokens.length && !PACK_START.has(tokens[i])) formTokens.push(tokens[i++]);
  const form = parseForm(formTokens);
  const pack = parsePack(tokens.slice(i).join(' '), form.kit);

  let head = form.head;
  const w = form.words;
  let formText = form.text;
  // "PAST CT BG X 10 G" com concentração em mg/g é pasta (de passar), não pastilha.
  if (head?.name === 'Pastilha' && (pack.qtyUnit === 'g' || /\/g\b/.test(strength))) {
    head = PASTE;
    formText = formText.replace(/^Pastilha( dura)?/, 'Pasta');
  }
  const uncertain = pack.kit || pack.hospital || pack.fractional;
  const measure = measureText(pack);
  const count = pack.containerCount ?? 1;

  let unit: DosageUnit = 'unidade';
  let packageSize: number | null = null;
  let packageLabel = '';

  /** Comprimidos, cápsulas, supositórios…: "CT 2 BL X 15" = 30. */
  const countable = (): void => {
    if (pack.qty !== null && pack.qtyUnit === 'count') {
      packageSize = count * pack.qty;
      if (pack.outer) packageLabel = `caixa com ${formatQuantity(packageSize)}`;
      else if (pack.container) packageLabel = `${containerWord(pack.container, 1)} com ${formatQuantity(packageSize)}`;
      else packageLabel = `embalagem com ${formatQuantity(packageSize)}`;
    } else if (pack.container && SINGLE_DOSE.has(pack.container)) {
      // "CT 50 ENV X 5 G": cada envelope é 1 unidade.
      packageSize = count;
      packageLabel = measureLabel(pack, measure);
      if (!pack.outer && count === 1) packageLabel = measureLabel({ ...pack, outer: true }, measure);
    } else if (pack.container !== 'BL' && pack.container !== 'BLS' && pack.container !== 'STR') {
      packageLabel = measureLabel(pack, measure);
    }
  };

  /** Injetáveis: conta ampolas, seringas e frascos-ampola de dose única. */
  const injectable = (): void => {
    unit = 'unidade';
    packageLabel = measureLabel({ ...pack, outer: true }, measure);
    const c = pack.container;
    const volumeOk = pack.qtyUnit !== 'ml' || (pack.qty !== null && pack.qty <= 5);
    // Pó para injetável vem em frasco de dose única; frasco de solução pode ser multidose.
    const powderVial = head?.kind === 'powder' && (c === 'FA' || c === 'FR');
    // "CX FA X 100": número solto depois da embalagem é ambíguo (100 frascos? 100 ml?).
    if (pack.qtyUnit === 'count') return;
    if (c === 'AMP' || c === 'SER' || powderVial || (c === 'FA' && volumeOk)) packageSize = count;
  };

  /** Líquido medido em ml: "CT FR X 120 ML" = 120; "CT 2 FR X 100 ML" = 200. */
  const oralLiquid = (): void => {
    unit = 'ml';
    packageLabel = measureLabel(pack, measure);
    if (pack.qty === null) return;
    if (pack.qtyUnit === 'ml' && count <= 6) packageSize = count * pack.qty;
    else if (pack.qtyUnit === 'l' && count <= 6) packageSize = count * pack.qty * 1000;
  };

  const applications = (): void => {
    unit = 'aplicacao';
    if (pack.doses !== null) {
      packageSize = count * pack.doses;
      packageLabel = count > 1 ? `caixa com ${count} ${containerWord(pack.container, count)} de ${formatQuantity(pack.doses)} doses`
        : `${pack.container ? containerWord(pack.container, 1) : 'embalagem'} com ${formatQuantity(pack.doses)} doses`;
    } else {
      packageLabel = measureLabel(pack, measure);
    }
  };

  const isInjection = [...INJECTION_WORDS].some((x) => w.has(x));
  const singleDoseContainer = pack.container !== null && SINGLE_DOSE.has(pack.container) && pack.container !== 'FA';

  if (!head) {
    unit = 'unidade';
    packageLabel = measureLabel(pack, measure);
  } else if (head.kind === 'tablet') {
    unit = 'comprimido';
    countable();
  } else if (head.kind === 'capsule') {
    unit = 'capsula';
    countable();
  } else if (head.kind === 'countable') {
    unit = 'unidade';
    countable();
  } else if (isInjection) {
    injectable();
  } else if (head.kind === 'spray' || w.has('AER') || ((w.has('SPR') || w.has('SPRAY')) && !w.has('CAPI'))) {
    applications();
  } else if (head.kind === 'topical') {
    applications();
  } else {
    // Líquidos e pós.
    const target = form.target ? HEADS[form.target] : null;
    const oralRoute = w.has('OR') || w.has('ORAL') || head.name === 'Xarope' || head.name === 'Elixir';
    const drops = w.has('GOT') || w.has('GTS') || pack.dropper;
    if (w.has('INAL') || w.has('P/INAL') || w.has('INALACAO') || w.has('NEB') || w.has('NEBUL') || w.has('P/NEBUL')) {
      if (pack.doses !== null || head.kind === 'powder') applications();
      else if (singleDoseContainer) { unit = 'unidade'; countable(); }
      else { unit = drops ? 'gota' : 'ml'; packageLabel = measureLabel(pack, measure); }
    } else if (singleDoseContainer && head.kind === 'liquid') {
      unit = 'unidade';
      countable();
    } else if (w.has('OFT') || w.has('OF') || w.has('OCU') || w.has('OTO') || w.has('OTOL')) {
      unit = 'gota';
      packageLabel = measureLabel(pack, measure);
    } else if (w.has('NAS') || w.has('NASAL')) {
      if (pack.spray || pack.doses !== null) applications();
      else { unit = 'gota'; packageLabel = measureLabel(pack, measure); }
    } else if (drops && (head.kind === 'liquid' || target?.kind === 'liquid')) {
      unit = 'gota';
      packageLabel = measureLabel(pack, measure);
    } else if (['DERM', 'DER', 'TOP', 'CAPI', 'VAG', 'BUC', 'GIN', 'GINEC', 'URET', 'RET', 'RETAL'].some((x) => w.has(x)) || formTokens.includes('CAP')) {
      applications();
    } else if (head.kind === 'powder' && singleDoseContainer) {
      unit = 'unidade';
      countable();
    } else if (oralRoute && (head.kind === 'liquid' || target?.kind === 'liquid')) {
      oralLiquid();
    } else if (head.kind === 'powder') {
      unit = 'unidade';
      packageLabel = measureLabel(pack, measure);
    } else {
      // Solução sem via na planilha: não dá para saber se é de beber ou passar.
      unit = 'ml';
      packageLabel = measureLabel(pack, measure);
    }
  }

  // Frasco gotejador: deixa claro na forma que a dose é em gotas.
  if (unit === 'gota' && head?.kind === 'liquid' && !/gotas|oft|otol|nasal/.test(formText)) formText += ' em gotas';

  if (uncertain) packageSize = null;
  if (packageSize !== null && (!Number.isFinite(packageSize) || packageSize <= 0)) packageSize = null;
  if (packageSize !== null) packageSize = Math.round(packageSize * 1000) / 1000;
  // Kit com mais de um produto: a contagem da planilha não é de um item só.
  if (pack.kit) packageLabel = 'kit com mais de um item';
  if (pack.hospital) packageLabel = packageLabel ? `${packageLabel} (hospitalar)` : 'embalagem hospitalar';
  else if (pack.fractional) packageLabel = packageLabel ? `${packageLabel} (fracionável)` : 'embalagem fracionável';

  return {
    strength,
    form: capitalizeFirst(formText),
    unit,
    packageSize,
    packageLabel,
    formRecognized: head !== null,
  };
}
