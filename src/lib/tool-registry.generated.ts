/* AUTO-GENERATED — do not edit by hand.
 * Regenerate: node scripts/gen-tool-registry.mjs
 *
 * Every backend RPC the frontend calls, and which surface calls it. This is the
 * source of truth that seeds ai_tool_definitions.surfaces and that the drift test
 * checks the codebase against. rbac_* / admin_* are deliberately excluded (console
 * plumbing, not governable product tools).
 * 142 functions.
 */
export const TOOL_REGISTRY: Record<string, string[]> = {
  "activate_yearly_subscription": [
    "credits"
  ],
  "claim_bonus_reward": [
    "credits"
  ],
  "claim_challenge": [
    "credits"
  ],
  "create_ledger": [
    "create-entry"
  ],
  "create_stock_item": [
    "create-entry"
  ],
  "create_voucher": [
    "create-entry"
  ],
  "forecast_cash_flow": [
    "dashboard"
  ],
  "get_app_created_records": [
    "create-entry"
  ],
  "get_average_customer_value": [
    "sales"
  ],
  "get_bank_balance_summary": [
    "chat"
  ],
  "get_bank_book_by_ledger_date_range": [
    "chat"
  ],
  "get_bank_ledgers": [
    "settings"
  ],
  "get_bank_statement_ledger": [
    "chat"
  ],
  "get_billwise_receivables": [
    "chat"
  ],
  "get_billwise_receivables_for_party": [
    "outstanding"
  ],
  "get_calculated_group_ledgers_signed": [
    "chat"
  ],
  "get_cash_bank_breakdown": [
    "chat",
    "dashboard",
    "today",
    "work"
  ],
  "get_cash_flow_summary": [
    "chat",
    "today",
    "work"
  ],
  "get_challenge_claims": [
    "credits"
  ],
  "get_closing_stock_value": [
    "chat"
  ],
  "get_company_ledger_groups": [
    "create-entry"
  ],
  "get_company_ledgers": [
    "create-entry",
    "reports"
  ],
  "get_company_profile": [
    "chat"
  ],
  "get_company_stock_groups": [
    "create-entry"
  ],
  "get_company_stock_items": [
    "create-entry"
  ],
  "get_company_units": [
    "create-entry"
  ],
  "get_comprehensive_cash_flow": [
    "chat"
  ],
  "get_credit_note_total": [
    "chat",
    "sales"
  ],
  "get_credit_notes_by_party_date_range": [
    "chat"
  ],
  "get_customer_sales_metrics": [
    "sales"
  ],
  "get_daily_sales_total": [
    "daybook"
  ],
  "get_day_book": [
    "chat"
  ],
  "get_debit_note_total": [
    "chat"
  ],
  "get_delivery_note_total": [
    "chat"
  ],
  "get_distinct_voucher_types": [
    "chat",
    "create-entry",
    "daybook"
  ],
  "get_drill_cash_bank_accounts": [
    "dashboard"
  ],
  "get_drill_ledger_transactions": [
    "dashboard"
  ],
  "get_drill_purchase_total": [
    "dashboard"
  ],
  "get_drill_vouchers_by_type": [
    "dashboard",
    "daybook"
  ],
  "get_expense_breakdown_by_ledger": [
    "chat",
    "dashboard",
    "reports",
    "work"
  ],
  "get_expenses_by_date_range": [
    "chat",
    "today",
    "work"
  ],
  "get_financial_snapshot_lines": [
    "reports"
  ],
  "get_financial_snapshots": [
    "reports"
  ],
  "get_godown_stock_balances": [
    "chat"
  ],
  "get_group": [
    "chat"
  ],
  "get_gst_bifurcation": [
    "chat",
    "work"
  ],
  "get_gstr1_outward_detail": [
    "gst"
  ],
  "get_gstr2b_books_detail": [
    "gst"
  ],
  "get_inventory_forecasting_data": [
    "chat",
    "inventory"
  ],
  "get_invoice_details_by_party": [
    "chat"
  ],
  "get_item_monthly_movement": [
    "inventory"
  ],
  "get_item_overview": [
    "inventory"
  ],
  "get_item_top_parties": [
    "inventory"
  ],
  "get_item_transactions": [
    "inventory"
  ],
  "get_journal_vouchers_by_date_range": [
    "chat"
  ],
  "get_last_sync_time": [
    "shared"
  ],
  "get_ledger": [
    "chat"
  ],
  "get_ledger_details": [
    "chat"
  ],
  "get_ledger_report": [
    "chat"
  ],
  "get_ledger_transactions": [
    "reports"
  ],
  "get_monthly_profit_breakdown": [
    "dashboard"
  ],
  "get_monthly_revenue_breakdown": [
    "sales"
  ],
  "get_monthly_sales_breakdown": [
    "chat",
    "sales",
    "work"
  ],
  "get_monthly_sales_data": [
    "dashboard",
    "daybook",
    "gst",
    "inventory",
    "outstanding",
    "reports",
    "sales",
    "today",
    "work"
  ],
  "get_monthly_sales_trend": [
    "chat"
  ],
  "get_monthly_sales_trend_fy": [
    "chat"
  ],
  "get_my_access": [
    "access"
  ],
  "get_nature": [
    "chat"
  ],
  "get_ocr_drafts": [
    "entries"
  ],
  "get_order_gross_profit": [
    "sales"
  ],
  "get_party_average_payment_days": [
    "outstanding"
  ],
  "get_party_collections": [
    "chat"
  ],
  "get_party_contacts": [
    "outstanding"
  ],
  "get_party_reminder_settings": [
    "outstanding"
  ],
  "get_party_sales_by_month": [
    "outstanding"
  ],
  "get_party_wise_sales": [
    "sales"
  ],
  "get_party_wise_sales_paginated": [
    "chat",
    "sales"
  ],
  "get_party_wise_sold_stock": [
    "chat"
  ],
  "get_party_wise_sold_stock_items": [
    "chat"
  ],
  "get_payables_from_ledger": [
    "chat",
    "dashboard",
    "outstanding",
    "today",
    "work"
  ],
  "get_payment_total": [
    "chat"
  ],
  "get_period_comparison_spr": [
    "chat"
  ],
  "get_pnl_group_totals": [
    "chat"
  ],
  "get_prioritized_payables": [
    "today"
  ],
  "get_product_gross_margin": [
    "chat"
  ],
  "get_product_sales_metrics": [
    "sales"
  ],
  "get_profit_and_loss_statement": [
    "chat",
    "dashboard",
    "work"
  ],
  "get_purchase_order_total": [
    "chat"
  ],
  "get_purchase_summary": [
    "chat"
  ],
  "get_purchase_total": [
    "chat"
  ],
  "get_purchase_with_inventory_details": [
    "daybook"
  ],
  "get_receipt_note_total": [
    "chat"
  ],
  "get_receipt_total": [
    "chat"
  ],
  "get_receivables_from_ledger": [
    "chat",
    "dashboard",
    "outstanding",
    "today",
    "work"
  ],
  "get_referral_stats": [
    "credits"
  ],
  "get_revenue_by_date_range": [
    "outstanding",
    "today"
  ],
  "get_salary_ledger_history": [
    "chat"
  ],
  "get_sales_bills_data_paginated": [
    "chat",
    "daybook",
    "sales"
  ],
  "get_sales_group_summary": [
    "chat"
  ],
  "get_sales_invoices_list": [
    "chat"
  ],
  "get_sales_order_total": [
    "chat"
  ],
  "get_sales_summary_with_breakdown": [
    "chat"
  ],
  "get_sales_total": [
    "chat",
    "metric-drill-sheet",
    "sales",
    "work"
  ],
  "get_sales_voucher_by_name": [
    "chat"
  ],
  "get_shared_party_bills": [
    "page"
  ],
  "get_shared_voucher_invoice": [
    "dashboard"
  ],
  "get_slow_moving_stock": [
    "chat"
  ],
  "get_smart_followups": [
    "outstanding"
  ],
  "get_stock": [
    "chat"
  ],
  "get_stock_in_hand_balances": [
    "inventory"
  ],
  "get_stock_item_ranking": [
    "chat",
    "work"
  ],
  "get_stock_items_data": [
    "chat"
  ],
  "get_stock_items_paginated": [
    "chat",
    "inventory"
  ],
  "get_stock_movement": [
    "chat"
  ],
  "get_stock_summary": [
    "chat"
  ],
  "get_stock_valuation_summary": [
    "chat"
  ],
  "get_subscription_status": [
    "admin",
    "credits"
  ],
  "get_supplier_purchase_summary": [
    "chat"
  ],
  "get_tds_summary": [
    "chat",
    "work"
  ],
  "get_top_customers_by_sales": [
    "chat",
    "sales",
    "work"
  ],
  "get_top_expense_heads": [
    "chat"
  ],
  "get_total_customers": [
    "sales"
  ],
  "get_upcoming_receivable_bills": [
    "chat",
    "work"
  ],
  "get_user_companies": [
    "access",
    "admin",
    "chat",
    "credits",
    "sales",
    "shared",
    "today"
  ],
  "get_user_credit_balance": [
    "admin",
    "credits"
  ],
  "get_user_engagement_bonuses": [
    "credits"
  ],
  "get_voucher": [
    "chat"
  ],
  "get_voucher_count_by_date_range": [
    "dashboard"
  ],
  "get_voucher_dispatch_details": [
    "chat"
  ],
  "get_voucher_header": [
    "chat"
  ],
  "get_voucher_party_details": [
    "chat"
  ],
  "get_voucher_total_amount": [
    "chat",
    "dashboard",
    "daybook",
    "reports"
  ],
  "get_voucher_types_data": [
    "daybook"
  ],
  "get_vouchers_by_date": [
    "chat"
  ],
  "get_yoy_revenue_growth": [
    "chat"
  ],
  "log_receivable_followup": [
    "outstanding"
  ],
  "redeem_referral_code": [
    "credits"
  ],
  "search_sales_vouchers": [
    "chat"
  ],
  "track_engagement_action": [
    "credits"
  ],
  "upsert_party_contact": [
    "outstanding"
  ],
  "upsert_party_reminder_settings": [
    "outstanding"
  ],
  "use_credits": [
    "credits"
  ]
};
