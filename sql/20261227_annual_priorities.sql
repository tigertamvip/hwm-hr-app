-- ===== 公司与部门年度三件大事：独立权威记录 =====
-- 本脚本仅用于测试环境验证。当前不执行于生产数据库。
-- 每个公司/部门、每个年度仅一条记录；员工周计划不保存副本。
-- scope_key：公司为 global；部门为负责人 UID。部门成员以系统维护的直属关系递归认定。

CREATE TABLE IF NOT EXISTS hwm_annual_priorities (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope         TEXT NOT NULL CHECK (scope IN ('company', 'department')),
  scope_key     TEXT NOT NULL,
  year          INTEGER NOT NULL CHECK (year BETWEEN 2020 AND 2100),
  items         JSONB NOT NULL DEFAULT '[]'::jsonb
                CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 3),
  owner_uid     TEXT NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by    TEXT NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (scope, scope_key, year)
);

CREATE INDEX IF NOT EXISTS idx_hwm_annual_priorities_lookup
  ON hwm_annual_priorities (scope, scope_key, year, updated_at DESC);

ALTER TABLE hwm_annual_priorities ENABLE ROW LEVEL SECURITY;

-- 当前自定义登录环境的临时兼容策略（仅 anon；禁止 DELETE）。
-- 这些策略用于现阶段功能测试，不等于最终服务端权限边界。
-- 2027 服务端认证上线时必须删除以下三条兼容策略，再启用按负责人/部门的最小权限。
DROP POLICY IF EXISTS "annual_select_compat" ON hwm_annual_priorities;
DROP POLICY IF EXISTS "annual_insert_compat" ON hwm_annual_priorities;
DROP POLICY IF EXISTS "annual_update_compat" ON hwm_annual_priorities;
CREATE POLICY "annual_select_compat" ON hwm_annual_priorities FOR SELECT TO anon USING (true);
CREATE POLICY "annual_insert_compat" ON hwm_annual_priorities FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "annual_update_compat" ON hwm_annual_priorities FOR UPDATE TO anon USING (true) WITH CHECK (true);

-- 正式策略必须满足：公司记录仅总经理可写；部门记录仅对应部门负责人可写；
-- 员工只读公司与本部门记录；updated_by 必须与当前认证身份一致。
-- 推荐由服务端 RPC 执行版本校验：更新时同时匹配 scope/scope_key/year/version，
-- 并将 version 递增，防止旧页面覆盖新内容。

-- Realtime 仅作即时刷新加速层，页面聚焦与60秒对账仍是必要补偿。
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE hwm_annual_priorities;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
