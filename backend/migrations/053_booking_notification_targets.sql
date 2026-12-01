-- Keep older merchant inbox links, which identify a merchant, readable by the client.
-- New notifications carry the exact booking ID for both participants.
CREATE FUNCTION booking_state_notification() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE label text;
BEGIN
 IF TG_OP='UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
 -- The source lifecycle sends its own messages with the recorded cancellation reason.
 IF NEW.status='cancelled' AND NEW.system_cancellation_reason<>'' THEN RETURN NEW; END IF;
 label:=CASE NEW.status
  WHEN 'pending_confirm' THEN '预约已提交，等待确认'
  WHEN 'confirmed' THEN '预约已确认'
  WHEN 'completed' THEN '服务已完成'
  WHEN 'cancelled' THEN '预约已取消'
  WHEN 'declined' THEN '商家未接受本次预约'
  WHEN 'expired' THEN '预约等待超时'
  ELSE '预约状态已更新' END;
 INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
 VALUES(NEW.user_id,'预约动态',label,'booking',NEW.id);
 INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
 SELECT owner.user_id,'门店预约动态',label,'merchant-booking-record',NEW.id
 FROM service_catalog service
 JOIN verified_merchants merchant ON merchant.id=service.merchant_id AND merchant.status='active'
 JOIN merchant_members owner ON owner.merchant_id=merchant.id AND owner.status='active' AND owner.role='owner'
 WHERE service.id=NEW.service_id AND owner.user_id<>NEW.user_id;
 RETURN NEW;
END $$;

DROP TRIGGER booking_notification ON booking_requests;
CREATE TRIGGER booking_notification AFTER INSERT OR UPDATE OF status ON booking_requests
 FOR EACH ROW EXECUTE FUNCTION booking_state_notification();
