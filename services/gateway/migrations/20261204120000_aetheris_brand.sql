-- Aetheris Markets: the platform owner's tenant takes the new brand name and palette.
-- (Light: #D90429 red primary on #EDF2F4; dark: #006466 teal → #4D194D purple on vantablack. The owner tenant
-- renders the stock theme from @aetherismarkets/ui; these values are what the Back Office shows and white-label copies start from.)
UPDATE tenants
   SET name = 'Aetheris Markets',
       legal_name = 'Aetheris Markets',
       brand = COALESCE(brand, '{}'::jsonb) || '{"primary": "#006466", "accent": "#4D194D"}'::jsonb
 WHERE slug = 'aetherismarkets';
