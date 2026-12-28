-- Gives a position to the entrances that never got one: shops, hotels, campuses, laundromats and homes added while
-- surveying a building were saved without it. It is the centre of the entrance's placed buildings, as
-- 20260501000000_add_entrance_centroid and computeEntranceCentroid work it out. An entrance that has a position keeps
-- it, and one whose buildings have none stays without. Idempotent.

UPDATE "BuildingEntrance" AS e
SET "latitude" = sub."lat", "longitude" = sub."lng"
FROM (
  SELECT j."B" AS "entrance_id",
         AVG(b."latitude") AS "lat",
         AVG(b."longitude") AS "lng"
  FROM "_BuildingToBuildingEntrance" AS j
  JOIN "Building" AS b ON b."id" = j."A"
  WHERE b."latitude" IS NOT NULL AND b."longitude" IS NOT NULL
  GROUP BY j."B"
) AS sub
WHERE e."id" = sub."entrance_id"
  AND (e."latitude" IS NULL OR e."longitude" IS NULL);
