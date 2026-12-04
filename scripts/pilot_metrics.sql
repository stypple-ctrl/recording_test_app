-- 시범 운영 성공 지표 (PRD 11장). 4주가 끝나면 맨 위 두 값만 바꿔서 실행:
--   supabase db query --remote --read-only -f scripts/pilot_metrics.sql
-- 기준: 그 반의 게시 숙제 중 마감이 시작일 이후인 것. "선생님 평가"(설문)는 여기서 못 셈.
with p as (select '【시범 반 이름】'::text as class_name, date '2027-01-01' as since),
hw as (
  select a.* from public.assignments a join public.classes c on c.id = a.class_id, p
  where c.name = p.class_name and a.status = 'published' and a.due_at >= p.since and a.due_at < now()
),
st as (select s.id from public.students s join public.classes c on c.id = s.class_id, p where c.name = p.class_name and s.is_active),
sub as (select x.* from public.submissions x join hw on hw.id = x.assignment_id where x.is_latest and x.student_id in (select id from st)),
fb as (select f.* from public.feedbacks f join sub on sub.id = f.submission_id where f.status = 'approved'),
flag as ( -- "확인 필요"에 걸린 제출: 너무 짧음·소리 작음(SY-02) 또는 AI 2차 점검(SY-03)
  select sub.id from sub join hw on hw.id = sub.assignment_id left join public.analyses an on an.submission_id = sub.id
  where an.raw->>'check' is not null or sub.duration_sec < hw.min_sec
     or sub.silent_ratio > (select value from public.app_settings where key = 'silent_ratio_max')
)
select '제출률 (마감 안, 목표 85%↑)' as 지표,
  round(100.0 * (select count(distinct (x.assignment_id, x.student_id)) from public.submissions x join hw on hw.id = x.assignment_id
     where x.student_id in (select id from st) and not x.is_late) / nullif((select count(*) from hw) * (select count(*) from st), 0), 1) as 값,
  format('%s칸 중', (select count(*) from hw) * (select count(*) from st)) as 비고
union all select '불량 제출 비율 (목표 10%↓)', round(100.0 * (select count(*) from flag) / nullif((select count(*) from sub), 0), 1), format('제출 %s건 중', (select count(*) from sub))
union all select '선생님 검토 시간 (초/명, 목표 30↓)', (select round(avg(review_sec), 1) from fb), format('한 건씩 승인 %s건 기준, 기록 없는 %s건(일괄 승인 등) 제외', (select count(review_sec) from fb), (select count(*) from fb where review_sec is null))
union all select 'AI 초안 수정률 (4주차 목표 30%↓)', round(100.0 * (select count(*) from fb join sub on sub.id = fb.submission_id join hw on hw.id = sub.assignment_id
     where fb.edited and hw.due_at >= now() - interval '7 days') / nullif((select count(*) from fb join sub on sub.id = fb.submission_id join hw on hw.id = sub.assignment_id
     where hw.due_at >= now() - interval '7 days'), 0), 1), '마지막 1주(4주차) 숙제 기준'
union all select 'AI 초안 수정률 (전체)', round(100.0 * (select count(*) from fb where edited) / nullif((select count(*) from fb), 0), 1), format('승인 %s건 중', (select count(*) from fb))
union all select '별점 수정률 (목표 20%↓)', round(100.0 * (select count(*) from fb where (ai_draft->>'stars')::int is distinct from stars and ai_draft ? 'stars')
     / nullif((select count(*) from fb where ai_draft ? 'stars'), 0), 1), 'AI 별점이 있던 승인 기준'
union all select '분석 실패율 (목표 3%↓)', round(100.0 * (select count(*) from public.analysis_jobs j join sub on sub.id = j.submission_id where j.state = 'error')
     / nullif((select count(*) from public.analysis_jobs j join sub on sub.id = j.submission_id), 0), 1), '지금 "분석 실패"로 남은 것';
