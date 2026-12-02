# 95 — Sales & Sales Returns Mapping

**Date:** 2026-12-02 · **HEAD:** `93a56c2`. Design; the existing Sales `document_type=9` implementation is **preserved and must not break**. Builds on reports 44–65, 77.

## Sales dispatch — IMPLEMENTED & TESTED (mock)
- Source: `dispatch_challans`/`dispatch_items`; `/api/dispatch`.
- **Canonical customer identity:** validated `partner_id` (role CUSTOMER) + `customer_name` snapshot; frontend selector; mandatory-partner gate (env-OFF until selector live). No name inference.
- **Canonical item identity:** `roll_id→rolls.fabric_item_id→items` (loader).
- Roll-wise dispatch, weight/qty, pricing/rates, taxable value, GST fields → DocBridge **Sale type 9** envelope; `stock_ledger` OUT; connector accepted≠posted (`AWAITING_BUSY`).
- **Tests preserved:** `busy-dispatch-loader` (11), `busy-docbridge-sale` (17), `busy-sales-dispatch-flow` (6), `dispatch-partner-identity` (9), `dispatch-mandatory-partner` (5), `sales-pipeline-e2e` (18). **Must stay green.**
- **No MES tax invoice on dispatch** (decoupled, reports 67/71).
- Additional charges (freight/other): **no documented DocBridge field** → VENDOR-DEPENDENT (report 100).

## Sales returns — PLAN
- Source: `sales_returns`/`sales_return_items` + `src/lib/returns.js`; `SalesReturns` page.
- **Canonical customer identity:** confirm/add `sales_returns.partner_id`; validate CUSTOMER; selector.
- **Original transaction reference:** link the return to the **original dispatch** and **validate the same `partner_id`** (consistency) — a return must carry the original party identity.
- Returned roll identification (`roll_id`), return qty/weight, QC inspection, restock/rejection (stock IN on restock) — operational.
- DocBridge direction MES→BUSY; `sale_return=3` is **documented** but field mapping/original-sale linkage/credit-note handling are **unconfirmed** → VENDOR-DEPENDENT; no mapping built.

## Identity resolution (both)
DocBridge derives the BUSY customer + items from `busy_master_mapping` using the challan's `partner_id` and the line items' `item_id` — **never** from free-text names.

## Status
- **IMPLEMENTED & TESTED:** Sales dispatch + DocBridge Sale type 9 (mock), customer partner identity.
- **PLAN:** sales-return `partner_id` + original-dispatch consistency + return mapping.
- **VENDOR-DEPENDENT:** `sale_return=3` semantics, additional-charges field, live send.

---
*Design; Sales type-9 preserved (tests intact); sales-return partner + original-reference planned; identity via mapping not names; no vendor type invented; nothing committed/pushed.*
