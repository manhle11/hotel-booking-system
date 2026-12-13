-- Older transfer events store department names. Only backfill unambiguous matches.
WITH unique_names AS (
    SELECT name_vi, min(id::text)::uuid AS id
    FROM qm_department
    GROUP BY name_vi
    HAVING count(*) = 1
)
UPDATE qm_ticket_event e
SET payload = e.payload || jsonb_strip_nulls(jsonb_build_object(
    'previousDepartmentId', previous.id,
    'departmentId', (SELECT id FROM unique_names WHERE name_vi = e.payload->>'department')
))
FROM unique_names previous
WHERE previous.name_vi = e.payload->>'previousDepartment'
  AND e.payload->>'previousDepartmentId' IS NULL;

CREATE INDEX idx_qm_ticket_department_history
    ON qm_ticket_event(ticket_id, created_at, id) WHERE payload->>'previousDepartment' IS NOT NULL;
