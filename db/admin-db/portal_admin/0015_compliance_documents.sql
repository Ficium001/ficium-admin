-- 0015_compliance_documents.sql — staff define the required documents and can
-- upload a bank's document (portal-api db/087).
--
-- * doc_type.set on the existing change_request workflow: the people who ask
--   for and approve compliance waivers also ask for and approve a change to
--   the required documents (it moves every bank's ability to bid). Never your
--   own request.
-- * A staff upload is one person (compliance.review), recorded here like a
--   document review; portal-api refuses that same person's review of it, so a
--   second person always approves it.
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO governance.op (op, request_permission, approve_permission, read_permission, description) VALUES
  ('doc_type.set', 'compliance.request', 'compliance.approve', 'compliance.read',
   'Add, change, retire or restore a document every bank of a type must hold');

CREATE TABLE compliance.document_upload (
  command_id     uuid PRIMARY KEY DEFAULT util.uuid_v7(),
  institution_id uuid NOT NULL,
  doc_type_id    uuid NOT NULL,
  storage_path   text NOT NULL CHECK (length(storage_path) BETWEEN 10 AND 300),
  file_name      text NOT NULL CHECK (length(btrim(file_name)) BETWEEN 1 AND 200),
  mime_type      text NOT NULL CHECK (mime_type IN ('application/pdf','image/png','image/jpeg')),
  expiry_date    date,
  uploader_id    uuid NOT NULL REFERENCES iam.admin_user(id),
  result         jsonb,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX document_upload_institution_idx ON compliance.document_upload (institution_id, created_at DESC);
CREATE INDEX document_upload_uploader_idx ON compliance.document_upload (uploader_id);
COMMENT ON TABLE compliance.document_upload IS
  'A bank document uploaded by Ficium staff (portal-api document.register). The uploader cannot approve it.';

CREATE FUNCTION api.document_upload_prepare(p_institution_id uuid, p_doc_type_id uuid, p_storage_path text,
  p_file_name text, p_mime_type text, p_expiry_date date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('compliance.review'); u compliance.document_upload;
BEGIN
  INSERT INTO compliance.document_upload
    (institution_id, doc_type_id, storage_path, file_name, mime_type, expiry_date, uploader_id)
  VALUES (p_institution_id, p_doc_type_id, btrim(p_storage_path), btrim(p_file_name), p_mime_type,
          p_expiry_date, a)
  RETURNING * INTO u;
  RETURN jsonb_build_object(
    'op', 'document.register', 'command_id', u.command_id, 'maker_sub', iam.portal_subject(a),
    'args', jsonb_strip_nulls(jsonb_build_object(
      'institution_id', u.institution_id, 'doc_type_id', u.doc_type_id, 'storage_path', u.storage_path,
      'file_name', u.file_name, 'mime_type', u.mime_type, 'expiry_date', u.expiry_date)));
END $$;

CREATE FUNCTION api.document_upload_record_result(p_command_id uuid, p_result jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('compliance.review'); u compliance.document_upload;
BEGIN
  UPDATE compliance.document_upload SET result = p_result
   WHERE command_id = p_command_id AND uploader_id = a AND result IS NULL
  RETURNING * INTO u;
  IF NOT FOUND THEN RAISE EXCEPTION 'nothing to record for this upload' USING ERRCODE = '22023'; END IF;
  PERFORM audit.record('document.uploaded', 'institution_doc', coalesce(p_result #>> '{data,id}', u.command_id::text),
                       NULL, NULL, to_jsonb(u) - 'storage_path');
END $$;

REVOKE ALL ON compliance.document_upload FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION api.document_upload_prepare(uuid, uuid, text, text, text, date),
                           api.document_upload_record_result(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.document_upload_prepare(uuid, uuid, text, text, text, date),
                          api.document_upload_record_result(uuid, jsonb) TO portal_admin_api;
GRANT SELECT ON compliance.document_upload TO portal_admin_readonly;
