-- The V9.2 neighbor pass remains the starting point and the reference mean.
create function app_private.pod_improve_neighbors(scores jsonb, plan jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare left_room uuid[]; right_room uuid[]; trial_left uuid[]; trial_right uuid[];
  best_left uuid[]; best_right uuid[]; a uuid; b uuid; baseline numeric; candidate numeric; offset_at int;
begin
  -- One pass over neighboring groups. Already published groups never enter this plan.
  for offset_at in 0..jsonb_array_length(plan)-2 loop
    left_room:=array(select value::uuid from jsonb_array_elements_text(plan->offset_at));
    right_room:=array(select value::uuid from jsonb_array_elements_text(plan->(offset_at+1)));
    baseline:=app_private.pod_group_score(scores,left_room)+app_private.pod_group_score(scores,right_room);
    best_left:=left_room;
    best_right:=right_room;
    foreach a in array left_room loop
      foreach b in array right_room loop
        if exists(select 1 from unnest(left_room) x where x<>a and app_private.pod_score_between(scores,b,x) is null)
          or exists(select 1 from unnest(right_room) x where x<>b and app_private.pod_score_between(scores,a,x) is null)
          then continue; end if;
        trial_left:=array_replace(left_room,a,b);
        trial_right:=array_replace(right_room,b,a);
        candidate:=app_private.pod_group_score(scores,trial_left)+app_private.pod_group_score(scores,trial_right);
        if candidate>baseline then
          baseline:=candidate;
          best_left:=trial_left;
          best_right:=trial_right;
        end if;
      end loop;
    end loop;
    plan:=jsonb_set(plan,array[offset_at::text],to_jsonb(best_left));
    plan:=jsonb_set(plan,array[(offset_at+1)::text],to_jsonb(best_right));
  end loop;
  return plan;
end $$;

create function app_private.pod_pair_mean(scores jsonb, members uuid[]) returns double precision
language sql immutable set search_path='' as $$
  select avg(app_private.pod_score_between(scores,a.uid,b.uid))::double precision
  from unnest(members) a(uid) join unnest(members) b(uid) on a.uid<b.uid
$$;

create or replace function app_private.pod_improve(scores jsonb, plan jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare group_count int:=jsonb_array_length(plan);
  fit double precision[]; trial double precision[]; sizes int[]; initial_mean double precision;
  baseline double precision; candidate double precision; weighted_mean double precision; person_count int;
  left_idx int; right_idx int; pass int; a uuid; b uuid;
  left_group uuid[]; right_group uuid[]; next_left uuid[]; next_right uuid[];
  best_left uuid[]; best_right uuid[]; best_left_idx int; best_right_idx int; best_fit double precision[];
begin
  if group_count<2 then return plan; end if;
  plan:=app_private.pod_improve_neighbors(scores,plan);
  select array_agg(app_private.pod_pair_mean(scores,members) order by idx),
      array_agg(cardinality(members) order by idx),sum(cardinality(members))
    into fit,sizes,person_count
    from (select idx,array(select value::uuid from jsonb_array_elements_text(room)) members
      from jsonb_array_elements(plan) with ordinality g(room,idx)) grouped;
  select sum(fit[i]*sizes[i])/person_count into initial_mean from generate_subscripts(fit,1) i;
  select avg(x)+0.25*min(x)-0.25*stddev_pop(x) into baseline from unnest(fit) x;

  -- At most three best improving swaps. Prioritize the four lowest-scoring groups.
  -- Group sizes, eligibility and every published assignment stay fixed.
  for pass in 1..3 loop
    best_left_idx:=null;
    for left_idx in select i from generate_subscripts(fit,1) i order by fit[i],i limit 4 loop
      left_group:=array(select value::uuid from jsonb_array_elements_text(plan->(left_idx-1)));
      for right_idx in 1..group_count loop
        if left_idx=right_idx then continue; end if;
        right_group:=array(select value::uuid from jsonb_array_elements_text(plan->(right_idx-1)));
        foreach a in array left_group loop
          foreach b in array right_group loop
            if exists(select 1 from unnest(left_group) x where x<>a and app_private.pod_score_between(scores,b,x) is null)
              or exists(select 1 from unnest(right_group) x where x<>b and app_private.pod_score_between(scores,a,x) is null)
              then continue; end if;
            next_left:=array_replace(left_group,a,b);
            next_right:=array_replace(right_group,b,a);
            trial:=fit;
            trial[left_idx]:=app_private.pod_pair_mean(scores,next_left);
            trial[right_idx]:=app_private.pod_pair_mean(scores,next_right);
            select sum(trial[i]*sizes[i])/person_count into weighted_mean from generate_subscripts(trial,1) i;
            if weighted_mean+1e-10 < initial_mean-greatest(abs(initial_mean)*0.05,1e-10) then continue; end if;
            select avg(x)+0.25*min(x)-0.25*stddev_pop(x) into candidate from unnest(trial) x;
            if candidate>baseline+1e-10 then
              baseline:=candidate;
              best_left_idx:=left_idx;
              best_right_idx:=right_idx;
              best_left:=next_left;
              best_right:=next_right;
              best_fit:=trial;
            end if;
          end loop;
        end loop;
      end loop;
    end loop;
    exit when best_left_idx is null;
    plan:=jsonb_set(jsonb_set(plan,array[(best_left_idx-1)::text],to_jsonb(best_left)),
      array[(best_right_idx-1)::text],to_jsonb(best_right));
    fit:=best_fit;
  end loop;
  return plan;
end $$;
