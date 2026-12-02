-- User-facing replies are separate from staff audit notes. Existing replies remain private.
ALTER TABLE advertisers ADD COLUMN review_response varchar(500);
ALTER TABLE ad_campaigns ADD COLUMN review_response varchar(500);
