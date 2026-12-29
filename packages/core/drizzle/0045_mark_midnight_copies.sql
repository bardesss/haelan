-- A workout with copies on either side of midnight counts on the day of its best ranked copy alone from
-- here on, as in the list, and a sauna's or an excluded workout's copy follows it across midnight (derive/
-- deriveDay.ts). Only the days on both sides of two exercise sessions that overlap can change, so those
-- are worked out again, instead of every day of everybody as a DERIVATION_VERSION bump would do.
INSERT INTO `derive_queue` (`person_id`, `local_date`, `queued_at_ms`)
SELECT DISTINCT a.`person_id`, a.`local_date`, unixepoch() * 1000
FROM `sessions` a
JOIN `sessions` b ON b.`person_id` = a.`person_id` AND b.`kind` = 'exercise'
	AND b.`local_date` IN (date(a.`local_date`, '-1 day'), date(a.`local_date`, '+1 day'))
	AND b.`start_ms` < a.`end_ms` AND a.`start_ms` < b.`end_ms`
WHERE a.`kind` = 'exercise'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- An exclusion near a merge by hand counts in another way too: the merge stands for the copies that are
-- kept, and an excluded one no longer decides what else it joins (standIns in derive/handMerge.ts). So the
-- days of the merged workouts are worked out again as well, two for a merge at most.
INSERT INTO `derive_queue` (`person_id`, `local_date`, `queued_at_ms`)
SELECT DISTINCT s.`person_id`, s.`local_date`, unixepoch() * 1000
FROM `workout_merges` m
JOIN `sessions` s ON s.`person_id` = m.`person_id` AND s.`kind` = 'exercise'
	AND ((s.`source_id` = m.`first_source_id` AND s.`external_id` = m.`first_external_id`)
		OR (s.`source_id` = m.`second_source_id` AND s.`external_id` = m.`second_external_id`))
WHERE true
ON CONFLICT DO NOTHING;
