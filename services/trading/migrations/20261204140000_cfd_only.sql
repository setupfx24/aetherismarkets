-- Aetheris Markets is CFD-only (USD and cent account types). Options trading is removed from the platform:
-- the Options account type is switched off for every broker, so no new options account can be opened, and the
-- engine refuses new option exposure (engine::options::module_gate, options book RFQs). Existing option positions,
-- if any, can still be closed or settle at expiry; nothing is deleted.
UPDATE groups SET enabled = false, updated_at = now() WHERE product = 'options';
