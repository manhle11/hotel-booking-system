#!/usr/bin/env python3
"""Prepare fictional PMS review fixtures and separate human/model comparison sheets."""

import argparse
import csv
import json
import random
import subprocess
import uuid
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CORPUS = ROOT / "docs/quality-module/fixtures/room-review-cases.csv"
IDENTITY = str(uuid.uuid5(uuid.NAMESPACE_URL, "hanbay:quality-room-review-corpus:v1"))
EMAIL = "quality.room.corpus@example.test"
KINDS = ("positive", "negative", "mixed", "neutral", "challenge")


def load_cases(path):
    with path.open(encoding="utf-8-sig", newline="") as handle:
        cases = list(csv.DictReader(handle))
    if not cases:
        raise ValueError("The room review corpus is empty")
    grouped = defaultdict(list)
    for case in cases:
        room, slot = case["room_number"], int(case["case_no"])
        if case["case_id"] != f"R{room}-{slot:02}" or not 1 <= slot <= 5:
            raise ValueError("Invalid case identifier")
        if case["case_type"] != KINDS[slot - 1] or not 1 <= int(case["rating"]) <= 5:
            raise ValueError("Invalid case category or rating")
        if not case["text"].strip() or len(case["text"]) > 1000 or not case["reference_intent"]:
            raise ValueError("Invalid comment or missing review reference")
        grouped[room].append(slot)
    if any(sorted(slots) != [1, 2, 3, 4, 5] for slots in grouped.values()):
        raise ValueError("Every room must have exactly five cases")
    normalized = [" ".join(case["text"].casefold().split()) for case in cases]
    if len(set(normalized)) != len(cases):
        raise ValueError("Duplicate comment text in the corpus")
    return cases


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def seed_sql(cases, rollback):
    values = ",\n".join(
        f"({literal(c['room_number'])},{int(c['case_no'])},{int(c['rating'])},{literal(c['text'])})"
        for c in cases
    )
    ending = "ROLLBACK" if rollback else "COMMIT"
    return f"""-- Fictional fixtures; no model labels are inserted by this script.
BEGIN;
SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh';
SELECT pg_advisory_xact_lock(hashtext('hanbay-quality-room-review-corpus-v1'));
DO $$ BEGIN
    IF current_database()<>'hotelbooking_db' THEN
        RAISE EXCEPTION 'Room review fixtures require local hotelbooking_db';
    END IF;
END $$;
CREATE TEMP TABLE room_review_cases(room_number text,case_no integer,rating integer,comment text,
    PRIMARY KEY(room_number,case_no),UNIQUE(comment)) ON COMMIT DROP;
INSERT INTO room_review_cases VALUES
{values};
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM room_review_cases c LEFT JOIN rooms r USING(room_number) WHERE r.id IS NULL)
        OR EXISTS (SELECT 1 FROM rooms r LEFT JOIN room_review_cases c USING(room_number) WHERE c.case_no IS NULL)
    THEN
        RAISE EXCEPTION 'Corpus rooms differ from current inventory; no fixtures added';
    END IF;
    IF EXISTS (SELECT 1 FROM room_review_cases GROUP BY room_number HAVING count(*)<>5) THEN
        RAISE EXCEPTION 'Expected five comments for every room';
    END IF;
END $$;
INSERT INTO users(id,email,full_name,status)
VALUES ({literal(IDENTITY)},{literal(EMAIL)},'Khách kiểm thử theo phòng','INACTIVE')
ON CONFLICT DO NOTHING;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM users WHERE id={literal(IDENTITY)} AND email={literal(EMAIL)}) THEN
        RAISE EXCEPTION 'Conflicting room corpus identity; no fixtures added';
    END IF;
END $$;
CREATE TEMP TABLE room_review_plan ON COMMIT DROP AS
SELECT c.*,r.id AS room_id,r.room_type_id,
    'AI-RM-' || replace(r.id::text,'-','') || '-' || lpad(c.case_no::text,2,'0') AS booking_code,
    date_trunc('day',CURRENT_TIMESTAMP)
        - make_interval(days => (mod((dense_rank() OVER(ORDER BY r.room_number)-1)::integer*7
            +(c.case_no-1)*5,28)+1)) + interval '18 hours' AS reviewed_at
FROM room_review_cases c JOIN rooms r USING(room_number);
INSERT INTO bookings(booking_code,booked_by,room_type_id,assigned_room_id,check_in_date,check_out_date,
    adult_count,child_count,status,total_amount,paid_amount,checked_in_at,checked_out_at,created_at,updated_at)
SELECT booking_code,{literal(IDENTITY)},room_type_id,room_id,reviewed_at::date-1,reviewed_at::date,
    1,0,'CHECKED_OUT',0,0,reviewed_at-interval '28 hours',reviewed_at-interval '6 hours',
    reviewed_at-interval '3 days',reviewed_at-interval '6 hours'
FROM room_review_plan ON CONFLICT(booking_code) DO NOTHING;
DO $$ BEGIN
    IF EXISTS (
        SELECT 1 FROM room_review_plan p JOIN bookings b USING(booking_code)
        WHERE b.booked_by IS DISTINCT FROM {literal(IDENTITY)}::uuid
            OR b.assigned_room_id IS DISTINCT FROM p.room_id OR b.room_type_id<>p.room_type_id
    ) THEN
        RAISE EXCEPTION 'Conflicting room corpus booking; no fixtures added';
    END IF;
END $$;
INSERT INTO room_type_reviews(id,booking_id,room_type_id,reviewer_id,reviewer_name,rating,comment,
    created_at,updated_at)
SELECT gen_random_uuid(),b.id,p.room_type_id,{literal(IDENTITY)},
    'Khách thử phòng ' || p.room_number || ' / ' || p.case_no,p.rating,p.comment,p.reviewed_at,p.reviewed_at
FROM room_review_plan p JOIN bookings b USING(booking_code)
ON CONFLICT(booking_id) DO NOTHING;
DO $$ BEGIN
    IF EXISTS (
        SELECT 1 FROM room_review_plan p JOIN bookings b USING(booking_code)
        LEFT JOIN room_type_reviews r ON r.booking_id=b.id
        GROUP BY p.room_number HAVING count(r.id)<>5
    ) THEN
        RAISE EXCEPTION 'Incomplete room corpus; fixtures rolled back';
    END IF;
END $$;
SELECT count(*) AS fixture_reviews,count(DISTINCT p.room_number) AS rooms
FROM room_review_plan p JOIN bookings b USING(booking_code)
JOIN room_type_reviews r ON r.booking_id=b.id;
{ending};
"""


def write_csv(path, fields, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields, extrasaction="ignore", lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def export_model(cases, path):
    query = f"""
SELECT coalesce(json_agg(row_to_json(result)),'[]') FROM (
    SELECT r.room_number,right(b.booking_code,2)::integer AS case_no,
        v.id AS source_review_id,q.id AS quality_review_id,q.status,q.text_clean,
        coalesce((SELECT json_agg(json_build_object('aspect',a.aspect_code,'label_vi',c.label_vi,
            'sentiment',a.sentiment,'confidence',a.confidence,'model_version',a.model_version,
            'corrected_sentiment',a.corrected_sentiment)
            ORDER BY a.aspect_code)
            FROM qm_review_aspect a JOIN qm_aspect_catalog c ON c.code=a.aspect_code
            WHERE a.review_id=q.id),'[]') AS model_aspects,
        (SELECT count(*) FROM qm_ticket t WHERE t.review_id=q.id) AS tickets
    FROM bookings b JOIN rooms r ON r.id=b.assigned_room_id
    JOIN room_type_reviews v ON v.booking_id=b.id
    LEFT JOIN qm_review q ON q.source='PMS_REVIEW' AND q.external_id=v.id::text
    WHERE b.booked_by={literal(IDENTITY)} AND v.reviewer_id=b.booked_by
        AND b.booking_code LIKE 'AI-RM-%'
    ORDER BY r.room_number,case_no
) result;
"""
    command = [
        "docker", "compose", "-f", "docker-compose.yml", "-f", "docker-compose.quality.yml",
        "exec", "-T", "postgres", "sh", "-c",
        'exec psql -X -v ON_ERROR_STOP=1 -qAt -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
    ]
    output = subprocess.run(command, input=query, text=True, capture_output=True, cwd=ROOT, check=True)
    observed = json.loads(output.stdout)
    by_case = {f"R{row['room_number']}-{row['case_no']:02}": row for row in observed}
    if set(by_case) != {case["case_id"] for case in cases}:
        raise ValueError("Database fixture cases differ from the corpus")
    rows = []
    sentiments = {"POSITIVE": "Tích cực", "NEGATIVE": "Tiêu cực", "NEUTRAL": "Trung tính"}
    for case in cases:
        row = by_case[case["case_id"]]
        summary = "; ".join(
            f"{aspect['label_vi']}: {sentiments[aspect['sentiment']]} ({aspect['confidence']:.0%})"
            for aspect in row["model_aspects"]
        ) or ("Không xuất khía cạnh" if row["status"] == "ANALYZED" else "Chưa phân tích")
        rows.append({**case, **row, "model_summary": summary,
                     "model_aspects": json.dumps(row["model_aspects"], ensure_ascii=False)})
    fields = list(cases[0]) + [
        "source_review_id", "quality_review_id", "status", "text_clean", "model_summary", "model_aspects", "tickets",
    ]
    write_csv(path, fields, rows)
    print(json.dumps({"exported": len(rows), "statuses": dict(Counter(row["status"] for row in rows))}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--corpus", type=Path, default=CORPUS)
    parser.add_argument("--sql-output", type=Path)
    parser.add_argument("--human-output", type=Path)
    parser.add_argument("--results-output", type=Path)
    parser.add_argument("--rollback", action="store_true", help="Emit a transaction-only seed dry run")
    args = parser.parse_args()
    if not any((args.sql_output, args.human_output, args.results_output)):
        parser.error("Choose --sql-output, --human-output or --results-output")
    cases = load_cases(args.corpus)
    if args.sql_output:
        args.sql_output.write_text(seed_sql(cases, args.rollback), encoding="utf-8")
        print(f"Prepared {len(cases)} cases for {len(cases)//5} rooms: {args.sql_output}")
    if args.human_output:
        # Hide stars, case categories, references and model output for independent text annotation.
        shuffled = list(cases)
        random.Random(20261201).shuffle(shuffled)
        write_csv(args.human_output,
                  ["case_id", "room_number", "text", "human_aspects", "human_sentiments", "human_verdict", "human_notes"],
                  shuffled)
        print(f"Prepared independent human annotation sheet: {args.human_output}")
    if args.results_output:
        export_model(cases, args.results_output)


if __name__ == "__main__":
    main()
