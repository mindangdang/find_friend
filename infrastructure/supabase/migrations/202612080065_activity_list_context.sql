create function public.activity_list_context(program_ids uuid[], group_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if coalesce(cardinality(program_ids),0)>60 or coalesce(cardinality(group_ids),0)>60 then
    raise exception '활동을 60개까지 확인할 수 있어요.';
  end if;
  if not coalesce(app_private.active(auth.uid()),false) then return '[]'::jsonb; end if;
  return (
    with distances as (
      select 'program' scope,c.id,round(extensions.st_distance(origin.point,venue.point)::numeric/1000,1) km,
        null::int active30,app_private.mock() mock
      from app_private.experience_cohorts c
      join app_private.experience_programs p on p.id=c.program
      join public.user_locations origin on origin.user_id=auth.uid()
      join lateral (
        select v.point from app_private.v7_venues v where v.enabled and v.area=p.region and (
          v.label=p.venue or (p.fixture and app_private.mock() and
            p.venue='해 질 녘 산책회 · 공개 모임 공간' and v.id='mangwon'))
        order by v.id limit 1
      ) venue on true
      where c.id=any(program_ids) and app_private.experience_public(c)
    ), groups as materialized (
      select id,public.community_activity_summary(id) summary from (select distinct unnest(group_ids) id) selected
    ), combined as (
      select * from distances
      union all
      select 'community',id,null,(summary->>'active30')::int,false from groups where summary is not null
    )
    select coalesce(jsonb_agg(jsonb_build_object('scope',scope,'id',id,'km',km,'active30',active30,'mock',mock)),'[]')
    from combined
  );
end $$;
revoke all on function public.activity_list_context(uuid[],uuid[]) from public,anon,authenticated;
grant execute on function public.activity_list_context(uuid[],uuid[]) to authenticated;
