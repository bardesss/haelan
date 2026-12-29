-- The unnamed copy of an excluded sauna is excluded with it from here on (copiesOfExcluded in
-- derive/workoutSessions.ts), so the stored figures of a day that has one are out of date. Every day
-- with an excluded exercise session is worked out again: a few more than needed, and far fewer than a
-- DERIVATION_VERSION bump would take, which works out every day of everybody.
INSERT INTO `derive_queue` (`person_id`, `local_date`, `queued_at_ms`)
SELECT DISTINCT s.`person_id`, s.`local_date`, unixepoch() * 1000
FROM `overrides` o
JOIN `sessions` s ON s.`person_id` = o.`person_id`
	AND s.`id` = CASE WHEN json_valid(o.`target_key`) THEN json_extract(o.`target_key`, '$.session') END
WHERE o.`scope` = 'session' AND o.`action` = 'exclude' AND s.`kind` = 'exercise'
ON CONFLICT DO NOTHING;
