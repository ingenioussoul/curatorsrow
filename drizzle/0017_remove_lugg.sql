-- Lugg sends a different crew each time, so it isn't one we can recommend.
DELETE FROM "people" WHERE "id" = '00000000-0000-4000-8000-000000000001' AND "name" ILIKE 'lugg%';
