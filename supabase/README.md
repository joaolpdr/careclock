# Servidor do CareClock (local, só dados fictícios)

Contrato: [docs/SERVIDOR.md](../docs/SERVIDOR.md). Tabelas e funções: `migrations/`. Testes: `tests/`.

Precisa de `colima`, `docker` e `psql` (todos pelo Homebrew).

```bash
npm run server start   # liga a máquina virtual e o servidor (a 1ª vez baixa as imagens)
npm run server reset   # recria o banco do zero a partir das migrações
npm run server test    # roda os testes
npm run server stop    # desliga tudo e libera a memória
```

Mudou `config.jsonc` ou um modelo de e-mail (`templates/`)? Rode `sh supabase/local.sh stop` e `start`: o `reset` só recria o banco.
Os e-mails de código (login) não saem do computador: aparecem no Mailpit, em http://127.0.0.1:54324.

As chaves locais são lidas em tempo de execução. Nenhuma chave real deve entrar neste repositório.
