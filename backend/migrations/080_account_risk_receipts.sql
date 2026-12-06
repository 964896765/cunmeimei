ALTER TABLE trust_actions ADD COLUMN risk_effect jsonb CHECK (risk_effect IS NULL OR jsonb_typeof(risk_effect)='object');

ALTER TABLE trust_appeals ADD COLUMN review_effect text CHECK (
 review_effect IS NULL OR (status<>'pending' AND review_effect IN (
  'lifted','already_ended','different_action','reverification_required','upheld'
 ))
);
