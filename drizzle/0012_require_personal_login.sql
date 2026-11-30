-- Old app instances can still register accounts while the update rolls out.
ALTER TABLE users ADD COLUMN login_change_required INTEGER NOT NULL DEFAULT 1 CHECK(login_change_required IN (0,1));

-- The old registration used a group prefix followed by 6 and 2 hex digits.
-- Check all group names because the user may have changed groups since signup.
WITH legacy_prefixes(prefix) AS (
  SELECT replace(replace(replace(replace(replace(replace(replace(replace(
    name, ' ', ''), '.', ''), 'ИБ', 'IB'), 'ИИ', 'AI'),
    'ИСп', 'ISP'), 'ИСв', 'ISV'), 'ИС', 'IS'), 'Д', 'D')
  FROM groups
)
UPDATE users
SET login_change_required = EXISTS (
  SELECT 1 FROM legacy_prefixes
  WHERE substr(users.login, 1, length(prefix)) = prefix
    AND substr(users.login, length(prefix) + 1) GLOB
      '-[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]-[0-9A-F][0-9A-F]'
);
