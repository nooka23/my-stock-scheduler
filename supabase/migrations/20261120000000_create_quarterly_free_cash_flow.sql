-- DART cash-flow statements are cumulative within the fiscal year. This
-- materialized projection deliberately exposes only derived, public facts.
-- Definition: operating cash flow less cash paid for property, plant and
-- equipment; intangible assets and proceeds from asset sales are excluded.
CREATE MATERIALIZED VIEW IF NOT EXISTS public.company_quarterly_free_cash_flow AS
WITH latest AS (
  SELECT DISTINCT ON (j.scope->>'stock_code', j.scope->>'year', j.scope->>'quarter', p.metadata->>'fs_div')
    j.scope->>'stock_code' AS company_code,
    (j.scope->>'year')::integer AS year,
    (j.scope->>'quarter')::integer AS quarter,
    p.metadata->>'fs_div' AS fs_div,
    o.payload
  FROM trend_research.jobs j
  JOIN trend_research.pages p ON p.job_id = j.id
  JOIN trend_research.raw_objects o ON o.sha256 = p.object_sha256
  WHERE j.provider = 'DART_TREND_V1' AND j.dataset = 'financials'
    AND p.content_type = 'application/json'
    AND j.scope->>'stock_code' ~ '^[0-9]{6}$'
    AND j.scope->>'year' ~ '^[0-9]{4}$'
    AND j.scope->>'quarter' IN ('1','2','3','4')
    AND p.metadata->>'fs_div' IN ('CFS','OFS')
  ORDER BY j.scope->>'stock_code', j.scope->>'year', j.scope->>'quarter', p.metadata->>'fs_div', p.committed_at DESC, p.page_key DESC
), facts AS (
  SELECT l.company_code,l.year,l.quarter,l.fs_div, item->>'account_id' AS account_id,
    replace(item->>'thstrm_amount', ',', '')::numeric AS amount
  FROM latest l
  CROSS JOIN LATERAL jsonb_array_elements(convert_from(l.payload,'UTF8')::jsonb->'list') item
  WHERE item->>'sj_div' = 'CF' AND item->>'currency' = 'KRW'
    AND item->>'thstrm_amount' ~ '^[-]?[0-9,]+$'
    AND item->>'account_id' IN ('ifrs-full_CashFlowsFromUsedInOperatingActivities', 'ifrs_CashFlowsFromUsedInOperatingActivities', 'ifrs-full_PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities', 'ifrs_PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities')
), totals AS (
  SELECT company_code,year,quarter,fs_div,
    CASE WHEN count(DISTINCT amount) FILTER (WHERE account_id IN ('ifrs-full_CashFlowsFromUsedInOperatingActivities','ifrs_CashFlowsFromUsedInOperatingActivities')) = 1 THEN max(amount) FILTER (WHERE account_id IN ('ifrs-full_CashFlowsFromUsedInOperatingActivities','ifrs_CashFlowsFromUsedInOperatingActivities')) END AS operating_cash_flow,
    CASE WHEN count(DISTINCT abs(amount)) FILTER (WHERE account_id IN ('ifrs-full_PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities','ifrs_PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities')) = 1 THEN max(abs(amount)) FILTER (WHERE account_id IN ('ifrs-full_PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities','ifrs_PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities')) END AS capex
  FROM facts GROUP BY company_code,year,quarter,fs_div
), quarterly AS (
  SELECT cur.company_code,cur.year,cur.quarter,cur.fs_div,
    CASE WHEN cur.quarter = 1 THEN cur.operating_cash_flow - cur.capex
      ELSE (cur.operating_cash_flow - cur.capex) - (prev.operating_cash_flow - prev.capex) END AS free_cash_flow
  FROM totals cur LEFT JOIN totals prev ON prev.company_code=cur.company_code AND prev.year=cur.year AND prev.quarter=cur.quarter-1 AND prev.fs_div=cur.fs_div
)
SELECT * FROM quarterly WHERE free_cash_flow IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS company_quarterly_free_cash_flow_key ON public.company_quarterly_free_cash_flow (company_code,year,quarter,fs_div);
REVOKE ALL ON public.company_quarterly_free_cash_flow FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.company_quarterly_free_cash_flow TO anon, authenticated, service_role;
COMMENT ON MATERIALIZED VIEW public.company_quarterly_free_cash_flow IS 'DART 분기 FCF (원): 영업현금흐름 - 유형자산 취득액. 무형자산 제외. 분기별 누적 차감. 원본 수집 후 REFRESH MATERIALIZED VIEW 필요.';
