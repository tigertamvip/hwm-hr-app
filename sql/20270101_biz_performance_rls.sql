-- ============================================================
-- MBO+AI目标计划管理系统 · hwm_biz_performance RLS 策略修复
-- 背景：Supabase 新表默认开启 RLS，建表时漏配策略导致
--       "new row violates row-level security policy"（总经理保存经营数据被拒）。
-- 权限模型：与系统其他 hwm_* 表一致——数据库层放开（anon 可读写），
--           业务权限（仅总经理可编辑、中心负责人只读、普通员工不渲染）由前端控制。
-- 执行方式：Supabase Dashboard → SQL Editor → 粘贴运行（幂等，可重复执行）
-- ============================================================

alter table public.hwm_biz_performance enable row level security;

drop policy if exists "biz_perf_select_all" on public.hwm_biz_performance;
drop policy if exists "biz_perf_insert_all" on public.hwm_biz_performance;
drop policy if exists "biz_perf_update_all" on public.hwm_biz_performance;

create policy "biz_perf_select_all" on public.hwm_biz_performance
  for select using (true);

create policy "biz_perf_insert_all" on public.hwm_biz_performance
  for insert with check (true);

create policy "biz_perf_update_all" on public.hwm_biz_performance
  for update using (true) with check (true);
