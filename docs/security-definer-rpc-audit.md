# Audit of authenticated `SECURITY DEFINER` RPCs

Reviewed the live Supabase project `ezqelrhialezszepehco` on 2026-12-08. The inventory query selected `public` functions that are `SECURITY DEFINER` and executable by `authenticated`; it returned 75 functions. Each definition was reviewed for its caller identity/role check and the data scope of its reads and writes. No broad `EXECUTE` revokes were made.

## Results

| Guard pattern                                         |  Count | Review result                                                                                                                                                                                                                                                |
| ----------------------------------------------------- | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tenant owner/manager helper (`owner_tenant`)          |     41 | Helper resolves the requested active tenant and denies missing membership or roles other than owner/manager. Reads and writes are tenant-scoped; updates/deletes of supplied IDs include tenant scope or are protected by composite tenant foreign keys.     |
| Booking owner/manager helper (`owner_booking_tenant`) |      5 | Resolves the booking’s tenant and requires owner/manager membership before the operation. Follow-up changes use the resolved tenant and booking ID.                                                                                                          |
| Owner-only helper (`owner_tenant_owner`)              |      5 | Requires exact owner membership; manager access is denied.                                                                                                                                                                                                   |
| Direct membership, actor, or identity guard           |     14 | Each function checks the current authenticated user and tenant membership/role, or restricts results to the caller’s own booking/notification/ticket. `owner_available_plans` only returns active public plan choices after requiring an authenticated user. |
| Staff-scoped                                          |      2 | Requires staff membership with a resource assignment; booking queries and status changes are limited to that assigned resource.                                                                                                                              |
| Authorization helper                                  |      5 | Returns only the current caller’s membership/role/resource, or allows media access only to an owner of the tenant in the object path.                                                                                                                        |
| Customer-owned booking/token                          |      3 | Cancellation/listing are scoped to `auth.uid()`; claiming requires authentication and a matching token hash, and cannot replace a booking already claimed by another user.                                                                                   |
| **Total**                                             | **75** | **No access-control bypass found in the reviewed definitions.**                                                                                                                                                                                              |

## Function inventory

### Tenant owner/manager helper — 41

`owner_audit_history`, `owner_audit_history_page`, `owner_billing_documents`, `owner_billing_notifications`, `owner_billing_notifications_page`, `owner_block`, `owner_bookings`, `owner_bookings_page`, `owner_create_booking`, `owner_daily_metrics`, `owner_delete_promo`, `owner_delete_resource`, `owner_delete_schedule_exception`, `owner_delete_service`, `owner_mark_billing_notifications_read`, `owner_notification_bounces`, `owner_notification_jobs`, `owner_notification_retry`, `owner_notification_settings`, `owner_notification_status`, `owner_notification_templates`, `owner_payments`, `owner_plan_usage`, `owner_promo_codes`, `owner_publish_review`, `owner_repeat_stats`, `owner_request_manual_payment`, `owner_reviews`, `owner_reviews_page`, `owner_schedule_exceptions`, `owner_source_stats`, `owner_stats`, `owner_update_schedule_settings`, `owner_upsert_notification_template`, `owner_upsert_promo`, `owner_upsert_resource`, `owner_upsert_schedule_exception`, `owner_upsert_service`, `owner_waitlist`, `owner_waitlist_page`, `owner_waitlist_status`.

### Booking owner/manager helper — 5

`owner_add_payment`, `owner_cancel`, `owner_erase_customer`, `owner_reschedule`, `owner_set_status`.

### Owner-only helper — 5

`owner_telegram_code`, `owner_telegram_links`, `owner_update_config`, `owner_update_legal`, `owner_update_notification_settings`.

### Direct membership, actor, or identity guard — 14

`owner_archive_status`, `owner_available_plans`, `owner_mark_price_changes_read`, `owner_me`, `owner_pending_price_change`, `owner_platform_announcements`, `owner_platform_feature_flags`, `owner_respond_price_change`, `owner_subscription`, `owner_support_create`, `owner_support_list`, `owner_support_reply`, `owner_telegram_unlink`, `owner_unblock`.

### Staff-scoped — 2

`staff_bookings`, `staff_set_status`.

### Authorization helper — 5

`is_member`, `media_ok`, `member_resource`, `member_role`, `owner_access`.

### Customer-owned booking/token — 3

`cancel_my_booking`, `claim_booking`, `my_bookings`.

## Notes and limits

- The review confirms the authorization logic in the definitions currently deployed in Supabase. It does not replace a future review when any RPC or its helper changes.
- The helper-based design means permission checks are centralized. Keeping authenticated execution for these application RPCs is intentional; revoking it in bulk would break application flows.
- No database mutation was necessary based on this review.
