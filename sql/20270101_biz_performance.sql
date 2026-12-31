-- V0.7.3o 经营业绩共享表（Tiger 2026-12-31 定稿）
-- 用途：公司经营业绩信息区——总经理录入/编辑，全体中心负责人页面实时同步只读。
-- 保密边界：客户端双闸门（归属人=中心负责人/总经理 且 查看者=中心负责人/总经理/admin 才渲染），普通员工页面不出现。
-- 执行方式：在 Supabase SQL Editor 执行本文件一次（与 20261229_community.sql 同流程）。

create table if not exists public.hwm_biz_performance (
  year int primary key,
  payload jsonb not null default '{}'::jsonb,   -- {subtitle, indicators:[{key,name,target,actual,dept,direction,unit}]}
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);

-- 实时同步：确保 supabase_realtime 发布包含本表（GM 保存后各中心负责人页面自动刷新）
-- 若 hwm_annual_priorities 已在发布列表中，通常无需单独执行；报错"已存在"可忽略。
do $$
begin
  begin
    alter publication supabase_realtime add table public.hwm_biz_performance;
  exception when duplicate_object then
    null;
  end;
end $$;

-- 注释
comment on table public.hwm_biz_performance is 'MBO+AI：经营业绩信息区共享数据（总经理录入，中心负责人只读）';
