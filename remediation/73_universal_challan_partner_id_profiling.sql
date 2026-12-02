-- 73 — Universal challan partner_id profiling (READ-ONLY; run on a non-production snapshot).
-- SELECT-only. Never auto-matches a name to a partner. Candidates are for HUMAN review.
-- Covers every external-party operational challan. partner_id columns that already exist
-- are profiled directly; where a table has no partner_id column that is flagged as a
-- schema gap (report 73), not queried.

-- SALES DISPATCH (partner_id column exists)
SELECT 'dispatch_challans' AS txn, count(*) total, count(partner_id) with_partner,
       count(*)-count(partner_id) null_partner FROM dispatch_challans;

-- SUBCONTRACT CHALLANS (knitting/dyeing/finishing/jobwork — partner_id column exists)
SELECT 'subcontract_challans' AS txn, job_type, count(*) total,
       count(partner_id) with_partner, count(*)-count(partner_id) null_partner
FROM subcontract_challans GROUP BY job_type ORDER BY job_type;

-- PURCHASE / MATERIAL INWARD (GRN) — profile whatever partner/supplier column exists
--   (adjust column names to the actual schema; flagged in report 73 if absent)
SELECT 'grn' AS txn, count(*) total FROM grn;                           -- supplier identity column TBD
SELECT 'purchase_orders' AS txn, count(*) total,
       count(partner_id) with_partner FROM purchase_orders;            -- if partner_id present

-- SALES RETURNS (operational returns)
SELECT 'sales_return_items' AS txn, count(*) total,
       count(DISTINCT roll_id) FILTER (WHERE roll_id IS NOT NULL) AS with_roll
FROM sales_return_items;

-- Candidate review for NULL-partner challans (HUMAN review only; exact case-folded name compare)
WITH n AS (SELECT DISTINCT customer_name AS party FROM dispatch_challans WHERE partner_id IS NULL
           UNION SELECT DISTINCT vendor_name FROM subcontract_challans WHERE partner_id IS NULL)
SELECT p.party,
       count(pr.partner_id) FILTER (WHERE pr.partner_id IS NOT NULL) AS candidate_count,
       CASE WHEN count(pr.partner_id) FILTER (WHERE pr.partner_id IS NOT NULL)=0 THEN 'NONE'
            WHEN count(pr.partner_id) FILTER (WHERE pr.partner_id IS NOT NULL)=1 THEN 'ONE_CANDIDATE'
            ELSE 'MULTIPLE_CANDIDATES' END AS review_class
FROM n LEFT JOIN partners pr ON lower(btrim(pr.company_name))=lower(btrim(n.party))
GROUP BY p.party ORDER BY review_class, p.party;
