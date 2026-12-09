-- Aetheris Markets: the platform's options disclosures were seeded with the old "Aetheris Markets" name. Disclosures are
-- append-only, so the current version of each (tenant, product) is republished as the next version with the brand
-- name updated. Acceptance of any published version keeps a client eligible (suitability.rs), so no client is
-- asked again; new acceptances record the new version.
INSERT INTO disclosures (tenant_id, product, version, title, body_md, published_at)
SELECT d.tenant_id, d.product, d.version + 1,
       replace(d.title, 'Aetheris Markets', 'Aetheris Markets'),
       replace(d.body_md, 'Aetheris Markets', 'Aetheris Markets'),
       now()
  FROM disclosures d
 WHERE d.version = (SELECT max(x.version) FROM disclosures x WHERE x.tenant_id = d.tenant_id AND x.product = d.product)
   AND (d.title LIKE '%Aetheris Markets%' OR d.body_md LIKE '%Aetheris Markets%');
