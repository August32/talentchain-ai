-- PostgreSQL 16 人才分析库与 Vanna 专属只读账号初始化脚本 (对齐 ADR-005 & 04 §3 Part B)
DO
$$
BEGIN
   IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'vanna_readonly') THEN
      CREATE ROLE vanna_readonly WITH LOGIN PASSWORD 'vanna_ro_2026';
   END IF;
END
$$;

GRANT CONNECT ON DATABASE talent_analytics TO vanna_readonly;
GRANT USAGE ON SCHEMA public TO vanna_readonly;

-- 确保只读角色永不具备任何写/建表权限，具体 5 张分析表的 SELECT 授权在建表迁移后精细绑定
REVOKE CREATE ON SCHEMA public FROM vanna_readonly;
ALTER ROLE vanna_readonly SET default_transaction_read_only = on;
