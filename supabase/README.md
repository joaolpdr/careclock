# Servidor do CareClock (local, só dados fictícios)

Contrato: [docs/SERVIDOR.md](../docs/SERVIDOR.md). Tabelas e funções: `migrations/`. Testes: `tests/`.

Precisa de `colima`, `docker` e `psql` (todos pelo Homebrew).

```bash
npm run server start   # liga a máquina virtual e o servidor (a 1ª vez baixa as imagens)
npm run server reset   # recria o banco do zero a partir das migrações
npm run server test    # roda os testes
npm run server stop    # desliga tudo e libera a memória
```

As chaves locais são lidas em tempo de execução. Nenhuma chave real deve entrar neste repositório.
