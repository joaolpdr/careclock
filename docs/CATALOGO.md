# Catálogo de medicamentos

Substitui a amostra de `src/catalog/sample-data.ts` pelo catálogo real. Fonte: dados abertos da ANVISA.

## Fontes (fora do git)
- **CMED, Lista PMC** (`Lista_PMC_*.xlsx`, aba "Lista PMC"): uma linha por apresentação, com
  SUBSTÂNCIA, LABORATÓRIO, CÓDIGO GGREM, REGISTRO (13 dígitos), EAN 1/2/3, PRODUTO, APRESENTAÇÃO,
  CLASSE TERAPÊUTICA, TIPO DE PRODUTO, RESTRIÇÃO HOSPITALAR, TARJA. Sai todo mês.
- **ANVISA, dados abertos** (`DADOS_ABERTOS_MEDICAMENTOS.csv`, `;`, Latin-1): NUMERO_REGISTRO_PRODUTO (9 dígitos),
  SITUACAO_REGISTRO (Ativo/Inativo), PRINCIPIO_ATIVO, CATEGORIA_REGULATORIA.
- Cruzamento: os 9 primeiros dígitos do REGISTRO da CMED = NUMERO_REGISTRO_PRODUTO.
- Preços NÃO entram no catálogo. A lista PMVG não é usada.

## Regras de geração
- Entra: apresentação da CMED com registro **Ativo** na ANVISA e RESTRIÇÃO HOSPITALAR = "Não".
- Entra também: registro **Inativo** na ANVISA, mas com COMERCIALIZAÇÃO <ano> = "Sim" na CMED (troca de titular, como o
  Rivotril 0,5 mg): a caixa ainda está nas casas e farmácias.
- Fica de fora: os outros registros inativos, registro que a ANVISA não conhece, uso hospitalar.
- ANVISA ativo sem CMED (fitoterápicos, homeopáticos…): entra só para busca por nome (`kind: "name_only"`, sem caixa/código).
- `id`: `cmed:<CÓDIGO GGREM>` (estável entre meses). Nome-só: `anvisa:<registro 9 dígitos>`.
- `brand`: PRODUTO em caixa de título ("RIVOTRIL" → "Rivotril"; siglas curtas mantidas).
- `activeIngredient`: SUBSTÂNCIA em minúsculas; várias separadas por ";" viram "a + b".
- `strength`, `form`, `unit`, `packageSize`, `packageLabel`: interpretados da APRESENTAÇÃO
  (ex.: "10 MG COM REV CT BL AL AL X 30" → "10 mg", "Comprimido revestido", comprimido, 30, "caixa com 30").
  Sem caixa reconhecível: `packageSize: null` (a pessoa digita).
- `generic`: TIPO DE PRODUTO = "Genérico".
- `prescriptionType` e `stripe` pela TARJA:
  - Tarja Preta → CONTROLE_ESPECIAL;
  - Tarja Vermelha sob restrição → ANTIMICROBIANO se a classe terapêutica começa com "J01"/"J02"/"J04"/"J05" (anti-infecciosos de uso sistêmico), senão CONTROLE_ESPECIAL;
  - Tarja Vermelha → SIMPLES; Sem Tarja → ISENTO.
  - A CMED usa a classe EphMRA ("J1C1 - PENICILINAS…"): o gerador aceita "J1"/"J01", "J2"/"J02", "J4"/"J04", "J5"/"J05".
  - Tarja "- (*)" (= não informada; ~3.200 apresentações de farmácia, quase todas com receita: olanzapina,
    azitromicina, enoxaparina…) **não** vira ISENTO: usa o tipo mais rigoroso visto para a mesma SUBSTÂNCIA em linhas
    com tarja; sem nenhuma, ANTIMICROBIANO para classe J1/J2/J4/J5 e SIMPLES para o resto. Fica sem `stripe`.
- `barcodes`: EAN 1/2/3 válidos (só dígitos, 8–14).
- Nome-só (ANVISA): `prescriptionType` CONTROLE_ESPECIAL se o nome traz "PORT. 344", ISENTO para categoria "BAIXO RISCO",
  senão SIMPLES; `unit: "unidade"`, campos de apresentação vazios. Gases medicinais, radiofármacos e terapia avançada ficam de fora.

## Gerador
`npm run catalog:build -- <Lista_PMC_*.xlsx> <DADOS_ABERTOS_MEDICAMENTOS.csv> [--out arquivo] [--version AAAA-MM]`
(Node ≥ 22.18, roda o TypeScript direto). Código: `scripts/catalog/` (leitura das planilhas) e `src/catalog/build/`
(regras puras, com testes). A versão sai do nome da planilha (`Lista_PMC_20261209…` → `2026-12`).
Interpretação da APRESENTAÇÃO, na dúvida `packageSize: null`:
- comprimido/cápsula/drágea: "CT 2 BL X 15" = 30; embalagem fracionável ("EMB FRAC") ou hospitalar ("EMB HOSP"),
  kit com mais de um produto ("X 14 + 14", "+ 4 COM INERTE") e caixa sem "X n" → `null`.
- líquido oral (xarope, solução/suspensão oral, pó para suspensão): ml da caixa; "CX 50 FR" → `null`.
- gotas (frasco gotejador, conta-gotas, colírio): `unit: "gota"`, `null` (a caixa diz ml, não gotas).
- creme/pomada/gel/loção: `unit: "aplicacao"`, `null`; aerossol/spray com "X 200 DOSES"/"ACION": número de doses.
- injetável: `unit: "unidade"` contando ampolas, seringas e frascos-ampola de dose única; carpule, caneta e frasco
  multidose (> 5 ml) → `null`.
- adesivo, supositório, óvulo, pastilha, sachê/envelope/flaconete: `unit: "unidade"` contando os itens.

## Arquivo gerado
`assets/catalog/catalogo.json` (entra no app e no git), formato:
```json
{
  "version": "2026-12",            // mês da lista CMED
  "generatedAt": "2026-12-17T…Z",
  "source": "ANVISA/CMED",
  "entries": [ { /* CatalogEntry de src/catalog/types.ts, packageSize pode ser null, kind opcional */ } ]
}
```
Chaves curtas ou compressão são permitidas se o leitor do app acompanhar; o contrato é o objeto acima depois de lido.

**Formato gravado (`"encoding": "short-keys-1"`)**: com as chaves por extenso o arquivo passava de 8 MB, então cada
entrada usa uma letra e omite o que é vazio ou padrão (~5,8 MB):

| curta | campo | omitida = |
|---|---|---|
| `i` | id | — |
| `b` | brand | — |
| `a` | activeIngredient | `""` |
| `s` | strength | `""` |
| `f` | form | `""` |
| `u` | unit | `"unidade"` |
| `n` | packageSize | `null` |
| `l` | packageLabel | `""` |
| `m` | manufacturer | `""` |
| `g` | generic | `false` |
| `p` | prescriptionType | `"SIMPLES"` |
| `t` | stripe | ausente |
| `c` | barcodes | `[]` |
| `k` | kind (`"name_only"`) | ausente (apresentação) |

O cabeçalho (`version`, `generatedAt`, `source`) não muda. `decodeCatalog(JSON.parse(texto))` em
`src/catalog/build/encode.ts` devolve o objeto do contrato (e aceita também o formato por extenso).

## No app
- Primeira abertura (ou versão do arquivo embutido mais nova que a do banco): importa para a tabela local `catalog_entries` (SQLite),
  com coluna de busca normalizada (sem acento, minúscula) e índice de código de barras. Busca e leitura funcionam sem internet.
- `medications.catalog_id` antigo da amostra (ex.: "rivotril-0.5-cp-30") não acha entrada: o remédio continua com o que já tem salvo.
- Ajustes mostra "Lista de medicamentos: ANVISA/CMED, <mês>".

## Atualização sem nova versão
- O servidor publica `catalog/latest.json` (bucket público, só leitura) com `{ version, url, sha256, size, generatedAt }` e o arquivo do catálogo.
  **Mudou (servidor):** entrou `generatedAt`. `url` é o endereço público completo (`<SUPABASE_URL>/storage/v1/object/public/catalog/<version>.json`),
  baixado sem login; `sha256` em hex minúsculo e `size` em bytes, do arquivo como está no servidor (JSON puro, sem gzip, até 20 MiB).
  Uma versão publicada nunca muda. Detalhes: [SERVIDOR.md](SERVIDOR.md), "Catálogo de medicamentos".
- O app confere no máximo 1×/dia, com internet; versão nova → baixa, confere o sha256, importa numa transação e troca.
- Atualizar: baixar as planilhas do mês, rodar o gerador, rodar o publicador (`scripts/catalog/publish.mjs`; passo a passo em SERVIDOR.md).

## Como o app guarda e lê (decisões)
- **Arquivo embutido**: o Metro trata todo `.json` como código (iria inteiro para o bundle). Por isso
  `src/catalog/prepare-embedded.js` gera, A PARTIR de `assets/catalog/catalogo.json`, uma cópia byte a byte
  `src/catalog/embedded/catalogo.catalog` (servida como asset, extensão registrada no `metro.config.js`) e
  `src/catalog/embedded/manifest.json` (só a versão). Os dois ficam fora do git. Roda sozinho a cada `expo start`,
  build e update (o `metro.config.js` chama); à mão: `npm run catalog:embed`. Com o Metro ligado, reinicie-o depois
  de gerar um catálogo novo. O formato do contrato não muda; o download do servidor lê o mesmo JSON.
- **Tabelas**: `catalog_entries` (uma linha por apresentação e versão, com `search_text` sem acento e minúsculo) e
  `catalog_barcodes` (código sem zeros à esquerda, então UPC-A = EAN-13 com 0; chave primária começa pelo código).
  Não entram na sincronização. A versão em uso fica em `app_settings.catalog_version`.
- **Importação sem travar**: a versão nova entra em lotes de 400 (cada lote uma transação curta, com pausa para a
  tela) marcada com a própria versão, que a busca não enxerga; uma transação final troca `catalog_version` de uma vez.
  Interrompida, a anterior continua valendo e as sobras saem na próxima abertura. Começa depois da primeira tela.
  Medido (sql.js, Node): 25 mil entradas em ~0,5 s, lote mais longo ~30 ms; busca ~25 ms; código de barras ~1 ms.
- **Busca**: todas as palavras em qualquer ordem, em marca + princípio ativo + concentração; até 150 linhas;
  nome que começa com o termo primeiro, depois princípio ativo, depois o resto; marcas antes de genéricos.
  Até 6 princípios ativos e 25 apresentações por grupo.
- **Servidor**: no máximo 1×/dia (`catalog_checked_at`). Sem internet não conta como tentativa. Erro (HTTP, JSON,
  sha256 ou versão diferente) fica em `catalog_last_error` e a próxima tentativa é no dia seguinte. O sha256 é
  calculado sobre o texto em UTF-8 (`expo-crypto`), igual ao dos bytes do arquivo publicado.
