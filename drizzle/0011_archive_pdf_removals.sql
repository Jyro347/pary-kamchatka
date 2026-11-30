INSERT OR IGNORE INTO lesson_archives (lesson_id, reason, created_at)
SELECT l.id, 'pdf_removed', c.published_at
FROM import_drafts d
JOIN json_each(d.data_json, '$.items') item
JOIN schedule_changes c ON c.id = 'import:' || d.id || ':' || json_extract(item.value, '$.id')
JOIN lessons l ON l.id = c.lesson_id
WHERE d.state = 'published'
  AND json_type(d.data_json, '$.template') = 'object'
  AND l.week_start = d.week_start
  AND l.status = 'cancelled'
  AND l.updated_at = c.published_at
  AND c.kind = 'cancelled'
  AND json_extract(item.value, '$.reviewReason') LIKE 'Эта пара отсутствует в PDF%'
  AND NOT EXISTS (
    SELECT 1 FROM schedule_changes later
    WHERE later.lesson_id = l.id AND later.id <> c.id AND later.published_at >= c.published_at
  );
