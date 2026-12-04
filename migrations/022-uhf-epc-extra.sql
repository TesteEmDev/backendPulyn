-- ========================================
-- Migração: tag UHF extra da pulseira
-- ========================================
-- Mesmo esquema que o backend cria ao subir (migrations/uhf.js, ensureUhfSchema), para rodar à mão no PostgreSQL da
-- nuvem ANTES de atualizar as instalações locais: a sincronização para de enviar a tabela pulseira se a nuvem não
-- tiver a coluna nova ("colunas ausentes na nuvem: epcExtra").
--
--   pulseira.epcExtra  tag UHF extra (24 hex) presa à pulseira, vinculada pela recepção. Quando existe, é ela que vale
--                      no mapa de calor; sem ela vale o EPC da pulseira (pulseira.epc ou o código NFC com zeros).
--                      Única por empresa (o backend também confere que ela não é o epc de nenhuma pulseira).
--
-- Idempotente: pode rodar mais de uma vez.

BEGIN;

ALTER TABLE "pulseira" ADD COLUMN IF NOT EXISTS "epcExtra" varchar(24);
CREATE UNIQUE INDEX IF NOT EXISTS "ux_pulseira_empresa_epcextra" ON "pulseira" ("empresaId", "epcExtra") WHERE "epcExtra" IS NOT NULL;

COMMIT;
