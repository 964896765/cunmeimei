CREATE INDEX merchant_services_cursor_idx
 ON service_catalog(merchant_id,created_at DESC,id DESC) WHERE merchant_id IS NOT NULL;
CREATE INDEX merchant_bookings_cursor_idx
 ON booking_requests(service_id,created_at DESC,id DESC);
