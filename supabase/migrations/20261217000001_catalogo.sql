-- Catálogo de medicamentos (docs/CATALOGO.md, "Atualização sem nova versão") ----------------
-- Pasta pública: qualquer um baixa pelo endereço /storage/v1/object/public/catalog/<arquivo>, sem login.
-- Só dados abertos da ANVISA/CMED; nunca dado de pessoa.
-- Sem nenhuma política em storage.objects para esta pasta: anon e authenticated não enviam, não trocam,
-- não movem e não apagam. Só a chave secreta (service_role, que ignora RLS) publica, pelo publicador
-- (scripts/catalog/publish.mjs). Até 20 MiB por arquivo, só JSON.
-- O limite geral do Storage (config.jsonc, storage.file_size_limit) precisa ser pelo menos 20 MiB.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('catalog', 'catalog', true, 20971520, array['application/json']);
