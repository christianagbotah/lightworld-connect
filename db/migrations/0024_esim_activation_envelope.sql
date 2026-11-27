-- Development guardrail: reject obvious plaintext or non-eSIM blobs in
-- encrypted_activation_data. This is NOT proof of AES-GCM authenticity.
-- Only the application vault's authenticated decryption can verify a payload.
-- Commercial supplier provisioning and customer reveal remain disabled.
ALTER TABLE entitlements
  ADD CONSTRAINT lwc_esim_activation_envelope_only CHECK (
    encrypted_activation_data IS NULL OR (
      channel = 'esim'
      AND octet_length(encrypted_activation_data) BETWEEN 39 AND 4165
      AND substring(encrypted_activation_data FROM 1 FOR 8) =
        decode('4c57434553494d31', 'hex') -- ASCII LWCESIM1
      AND get_byte(encrypted_activation_data, 8) BETWEEN 1 AND 32
    )
  );

COMMENT ON COLUMN entitlements.encrypted_activation_data IS
  'Restricted encrypted eSIM activation envelope only; not a successful provisioning flag. Do not SELECT into ordinary API responses or logs.';
