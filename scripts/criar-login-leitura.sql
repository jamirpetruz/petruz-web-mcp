-- Cria o login "petruz_mcp" que só consegue LER o banco PETRUZ.
-- Execute como administrador (sa), informando a senha por variável:
--   sqlcmd -S 127.0.0.1,1433 -U sa -i scripts\criar-login-leitura.sql -v SENHA="SenhaForte@123"
-- Depois, no .env: DB_USER=petruz_mcp e DB_PASSWORD=<a mesma senha>.
-- Pode ser executado de novo: só cria o que ainda não existe.

USE master;
IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = 'petruz_mcp')
  CREATE LOGIN petruz_mcp WITH PASSWORD = '$(SENHA)', CHECK_POLICY = ON, DEFAULT_DATABASE = PETRUZ;
GO

USE PETRUZ;
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = 'petruz_mcp')
  CREATE USER petruz_mcp FOR LOGIN petruz_mcp WITH DEFAULT_SCHEMA = dbo;

-- Leitura de todas as tabelas e views
ALTER ROLE db_datareader ADD MEMBER petruz_mcp;

-- Bloqueio explícito de escrita (DENY vence qualquer GRANT recebido por outro papel)
DENY INSERT, UPDATE, DELETE, ALTER, EXECUTE, REFERENCES, CREATE TABLE, CREATE VIEW,
     CREATE PROCEDURE, CREATE FUNCTION TO petruz_mcp;

-- Necessário para as ferramentas de exploração:
--   VIEW DEFINITION    → petruz_get_object_definition (código de views/procedures)
--   VIEW DATABASE STATE → contagem de linhas e tamanho das tabelas (sys.dm_db_partition_stats)
GRANT VIEW DEFINITION TO petruz_mcp;
GRANT VIEW DATABASE STATE TO petruz_mcp;
GO

-- Sem acesso a contas, senhas, tokens e permissões por usuário (DENY vence o db_datareader)
DECLARE @sql nvarchar(max) = N'';
SELECT @sql += N'DENY SELECT ON ' + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(name) + N' TO petruz_mcp;'
FROM sys.tables
WHERE name IN ('Users', 'GRUPOSUSUARIO', 'USUARIOSGRUPO', 'PERMISSOESUSUARIO') OR name LIKE 'oauth[_]%';
EXEC (@sql);
GO

-- Conferência: deve listar SELECT como GRANT e INSERT/UPDATE/DELETE como DENY
SELECT permission_name, state_desc
FROM sys.database_permissions
WHERE grantee_principal_id = DATABASE_PRINCIPAL_ID('petruz_mcp')
ORDER BY state_desc, permission_name;
SELECT r.name AS papel FROM sys.database_role_members m
JOIN sys.database_principals r ON r.principal_id = m.role_principal_id
WHERE m.member_principal_id = DATABASE_PRINCIPAL_ID('petruz_mcp');
GO
