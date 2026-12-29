-- 社区内容表（学习中心 learning / 合理化建议 ideas 共用）
-- V0.7.2a：在 Supabase SQL Editor 执行一次即可，执行后学习中心与合理化建议切换为全员实时共享。
-- 未执行前，前端自动降级本机存储（localStorage），功能可完整体验。
create table if not exists hwm_community (
  id bigint generated always as identity primary key,
  module text not null,              -- 'learning' 学习中心 | 'ideas' 合理化建议
  category text not null,            -- learning: policy/article/book/idea/topic ; ideas: tech/quality/cost/team/risk/other
  title text default '',
  content text default '',
  author_uid text default '',
  author_name text default '',
  file_url text default '',          -- 制度中心 PDF（base64 dataURL）
  file_name text default '',
  likes int default 0,
  liked_by jsonb default '[]'::jsonb,  -- 点赞人 uid 数组（每人一票）
  comments jsonb default '[]'::jsonb,  -- 跟帖/跟进建议 [{uid,name,text,ts}]
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists hwm_community_mc on hwm_community(module, category);
create index if not exists hwm_community_created on hwm_community(created_at desc);

alter table hwm_community enable row level security;
create policy "allow_all" on hwm_community for all using (true) with check (true);
