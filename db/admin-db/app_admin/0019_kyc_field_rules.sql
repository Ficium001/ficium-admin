-- 0019_kyc_field_rules.sql — which KYC fields a borrower must fill (KJ, UAT 17 Dec 2026).
--
-- Five field rules join the KYC policy as req_* keys in kyc.check_setting, so
-- they reuse everything the checks already have: optimistic versions, reasons,
-- the hash-chained audit log, the 'kyc.policy_changed' snapshot to the App DB,
-- and four-eyes. "On" means the field is mandatory. Making a field mandatory is
-- immediate (stricter); making it optional is a request a different admin
-- approves (kyc.approve), exactly like switching a check off.
--
-- Not configurable on purpose: ID document, document type and number, date of
-- birth and selfie. Without them nothing is verified.
--
-- Proof of address starts optional: KJ's decision at UAT. The App DB migration
-- 20261217200000_kyc_field_rules_and_vault_copies seeds the same values, so the
-- two databases agree before the first snapshot.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

ALTER TABLE kyc.check_setting DROP CONSTRAINT check_setting_check_key_check;
ALTER TABLE kyc.check_setting ADD CONSTRAINT check_setting_check_key_check CHECK (check_key IN (
  'ai_analysis','face_match','duplicate_face','ocr_name_match','proof_of_address','velocity_check',
  'document_reuse','liveness_check','mrz_validation','permit_check',
  'req_proof_of_address','req_address_line1','req_city','req_postal_code','req_permit'));

INSERT INTO kyc.check_setting (check_key, enabled) VALUES
  ('req_proof_of_address', false),
  ('req_address_line1',    true),
  ('req_city',             true),
  ('req_postal_code',      false),
  ('req_permit',           true);
