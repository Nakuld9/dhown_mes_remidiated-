-- 59 — Historical partner_id assessment: READ-ONLY profiling & categorisation.
-- Run ONLY against a non-production snapshot. SELECT-only; no UPDATE/DELETE/DDL.
-- Does NOT match customer_name to partners automatically; candidates are for HUMAN review.

-- 1. Coverage: how many dispatches already carry a partner_id.
SELECT count(*) AS total_dispatches,
       count(partner_id) AS with_partner_id,
       count(*) - count(partner_id) AS null_partner_id
FROM dispatch_challans;

-- 2. NULL-partner dispatches by type (only commercial FG/GREIGE become Sales).
SELECT dispatch_type, count(*) AS null_partner_count
FROM dispatch_challans
WHERE partner_id IS NULL
GROUP BY dispatch_type
ORDER BY dispatch_type;

-- 3. Distinct free-text customer names on NULL-partner dispatches (volume per name).
--    Output is aggregate; review in a controlled setting (may contain customer names).
SELECT customer_name, count(*) AS dispatches
FROM dispatch_challans
WHERE partner_id IS NULL
GROUP BY customer_name
ORDER BY count(*) DESC;

-- 4. CANDIDATE matches for human review ONLY (never auto-applied).
--    Classifies each distinct NULL-partner customer_name by how it compares to the
--    partner master on an exact, case-folded, trimmed name. A '1:1' candidate is a
--    SUGGESTION for a human to confirm, not an identity.
WITH names AS (
  SELECT DISTINCT customer_name FROM dispatch_challans WHERE partner_id IS NULL
),
matches AS (
  SELECT n.customer_name,
         p.partner_id, p.company_name, p.is_active
  FROM names n
  LEFT JOIN partners p
    ON lower(btrim(p.company_name)) = lower(btrim(n.customer_name))
)
SELECT customer_name,
       count(partner_id) FILTER (WHERE partner_id IS NOT NULL) AS candidate_partner_count,
       CASE
         WHEN count(partner_id) FILTER (WHERE partner_id IS NOT NULL) = 0 THEN 'NONE'
         WHEN count(partner_id) FILTER (WHERE partner_id IS NOT NULL) = 1 THEN 'ONE_CANDIDATE'
         ELSE 'MULTIPLE_CANDIDATES'
       END AS review_class,
       bool_or(is_active) AS any_candidate_active
FROM matches
GROUP BY customer_name
ORDER BY review_class, customer_name;

-- 5. Summary of review classes (how much is confidently reviewable vs ambiguous).
WITH names AS (
  SELECT DISTINCT customer_name FROM dispatch_challans WHERE partner_id IS NULL
),
m AS (
  SELECT n.customer_name,
         count(p.partner_id) AS c
  FROM names n
  LEFT JOIN partners p ON lower(btrim(p.company_name)) = lower(btrim(n.customer_name))
  GROUP BY n.customer_name
)
SELECT CASE WHEN c=0 THEN 'NONE' WHEN c=1 THEN 'ONE_CANDIDATE' ELSE 'MULTIPLE_CANDIDATES' END AS review_class,
       count(*) AS distinct_names
FROM m GROUP BY 1 ORDER BY 1;
