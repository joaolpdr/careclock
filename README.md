<p align="center"><img src="docs/logo/kit/app/icon.png" width="112" alt="Logo do CareClock"></p>

<h1 align="center">CareClock</h1>

<p align="center">O remédio certo, na hora certa, para quem você cuida.</p>

> **Projeto em desenvolvimento.** Ainda não está nas lojas e não substitui orientação médica.

## O problema

Quem cuida dos remédios de outra pessoa carrega tudo na cabeça: horário, receita que vence, caixa que acaba, o que levar na viagem. O CareClock tira isso da memória e coloca em um lugar só.

## O que o app faz

- **Hoje:** mostra as doses do dia, suas e de quem você cuida, e registra cada uma com um toque.
- **Cadastro:** busca em mais de 24 mil apresentações de medicamentos, montadas a partir das listas públicas da ANVISA e da CMED, ou lê o código de barras da caixa.
- **Estoque:** calcula quando cada remédio vai acabar e avisa antes.
- **Receitas:** acompanha a validade.
- **Viagem:** diz o que levar, com dias extras de segurança.
- **Sem internet:** os dados ficam no celular, então o uso do dia a dia não depende de conexão.

O cuidado compartilhado entre várias pessoas está em construção ([docs/FASE-7.md](docs/FASE-7.md)).

## Como foi feito

A ideia e as decisões de produto são minhas. O código foi escrito por IA (Claude Code), com skills e agentes, e revisado ao longo do caminho: agentes procurando falhas, crítica de cada tela, testes automatizados e uso no celular. O projeto também serviu para eu aprender a delegar e a vistoriar esse trabalho.

## Tecnologias

Expo e React Native, Expo Router, TypeScript, SQLite com Drizzle, Supabase (conta e compartilhamento) e Jest.

## Como rodar

```bash
npm install
npx expo start
```

| Comando | Para quê |
| --- | --- |
| `npm test` | Testes do app |
| `npx expo lint` | Padrão do código |
| `npx tsc --noEmit` | Tipos |

O servidor local está explicado em [supabase/README.md](supabase/README.md), e o catálogo de medicamentos em [docs/CATALOGO.md](docs/CATALOGO.md).
