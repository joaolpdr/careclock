# Regras de layout do CareClock

Saíram da crítica de 17/12/2026 (14 telas). Valem para todas as telas; na dúvida, siga a tela Hoje.
Tokens em `src/constants/theme.ts`, peças em `src/ui/primitives.tsx`.

## 1. Um título por tela
- Toda tela começa com `ScreenTitle`: grande, à esquerda, no conteúdo. `eyebrow` acima (data, pessoa), `subtitle` abaixo.
- A barra de cima só navega: voltar, Cancelar/Fechar, Salvar. Sem texto de título nela (`title: ""`), para não haver dois títulos.
- Seções dentro da tela: `SectionTitle`.

## 2. Marca-texto (`Highlight`)
- É a assinatura do app. Um por tela, no número que importa agora:
  Hoje → próxima dose; Remédio → "Dura até"; Comprei mais → novo total; Viagem → data de ida; Histórico → doses tomadas no período.
- Nunca em texto longo, nunca em dois lugares da mesma tela.

## 3. Botões
- `primary` (verde cheio): a ação principal da tela, no máximo um visível. Ações do mesmo tipo têm o mesmo peso em todas as telas
  (ex.: "Adicionar remédio", "Adicionar dependente", "Nova viagem" são iguais).
- `secondary`: alternativas. `ghost`/`LinkButton`: navegação e ações pequenas.
- Botão desativado já sai cinza com texto legível. Logo acima ou abaixo dele, uma frase curta dizendo o que falta ("Digite o e-mail para continuar").
- Nada de botão verde dentro de bloco vermelho/rosa: dentro de um aviso, use `secondary` ou `LinkButton`.

## 4. Cor
- Vermelho (`danger`) só para o que pede ação agora ou é risco: receita vencida, dose atrasada de hoje, estoque acabando.
  Repetição de vermelho cansa: em listas (histórico), o estado vai em texto neutro com ícone pequeno colorido; só o título do problema fica em cor.
- Etiquetas (`Badge`): `neutral` por padrão. Cor só para `danger`/`warn` (pede ação). "Uso contínuo", "Controle especial" e parecidos são neutros.
- Verde é da marca e das ações principais; amarelo é só do marca-texto.

## 5. Cartões
- Um estilo: `Card` padrão (papel branco, borda fina, sombra quente). Sem bordas pretas.
- Destaque de um cartão (ex.: a próxima dose) vem do marca-texto e do botão, não da borda.

## 6. Toque e leitura
- Alvos de toque ≥ 44 pt (`MinTouch`), inclusive "×" de remover.
- Hora sempre pelo seletor nativo (`@react-native-community/datetimepicker`, se já instalado; senão o que a SDK 58 recomenda), nunca digitada.
- Texto de apoio: `textSecondary`, nunca menor que `small` (15).
- O fim da rolagem não pode ficar escondido atrás do rodapé (`Screen` com `footer` já reserva espaço; confira).

## 7. Movimento (skill apple-design)
- Retorno no toque já existe (`pressed`: encolhe 3%). Não adicionar animações decorativas.
- Transições do sistema (folhas, modais) ficam as nativas. Respeitar "Reduzir movimento".
