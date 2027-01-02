const test = require("node:test");
const assert = require("node:assert/strict");
const {
  resolveMovieKind,
  extractItemYear,
  matchesMovieYear,
  matchesMovieGenre,
  matchesMovieStatus,
  filterMovieResults,
  sortMovieResults,
} = require("./movieFilter");

test("resolveMovieKind resolves from type, id prefix, isSingleMovie, and episodes_json", () => {
  assert.equal(resolveMovieKind({ type: "Movie" }), "movie");
  assert.equal(resolveMovieKind({ type: "TV Series" }), "tv");
  assert.equal(resolveMovieKind({ id: "movie:550" }), "movie");
  assert.equal(resolveMovieKind({ id: "tv:1396" }), "tv");
  assert.equal(resolveMovieKind({ id: "abc", isSingleMovie: true }), "movie");
  assert.equal(resolveMovieKind({ id: "abc", isSingleMovie: false }), "tv");
  assert.equal(
    resolveMovieKind({ id: "abc", episodes_json: JSON.stringify({ 1: 10, 2: 8 }) }),
    "tv",
  );
  assert.equal(resolveMovieKind({ id: "abc" }), null);
});

test("extractItemYear extracts 4-digit year from releaseYear, year, released, releaseDate, aired, release_date, first_air_date, and title", () => {
  assert.equal(extractItemYear({ releaseYear: 2025 }), 2025);
  assert.equal(extractItemYear({ year: 2024 }), 2024);
  assert.equal(extractItemYear({ released: "2022-03-04" }), 2022);
  assert.equal(extractItemYear({ releaseDate: "2010-07-16" }), 2010);
  assert.equal(extractItemYear({ aired: "May 2019" }), 2019);
  assert.equal(extractItemYear({ release_date: "1999-03-31" }), 1999);
  assert.equal(extractItemYear({ first_air_date: "2016-07-15" }), 2016);
  assert.equal(extractItemYear({ title: "Dune (2021)" }), 2021);
  assert.equal(extractItemYear({ title: "No Year" }), null);
});

test("matchesMovieYear supports exact years, decades, pre_1980, and Older", () => {
  assert.equal(matchesMovieYear(2024, "2024"), true);
  assert.equal(matchesMovieYear(2024, 2024), true);
  assert.equal(matchesMovieYear(2023, "2024"), false);
  assert.equal(matchesMovieYear(2005, "2000s"), true);
  assert.equal(matchesMovieYear(1999, "2000s"), false);
  assert.equal(matchesMovieYear(1994, "1990s"), true);
  assert.equal(matchesMovieYear(1985, "1980s"), true);
  assert.equal(matchesMovieYear(1975, "pre_1980"), true);
  assert.equal(matchesMovieYear(1980, "pre_1980"), false);
  assert.equal(matchesMovieYear(2008, "Older"), true);
  assert.equal(matchesMovieYear(2012, "Older"), false);
  assert.equal(matchesMovieYear(null, "2024"), false);
  assert.equal(matchesMovieYear(null, ""), true);
});

test("filterMovieResults excludes items missing year when some items have years, and preserves all when none have years", () => {
  const mixed = [
    { id: "1", title: "Has 2024", releaseYear: 2024 },
    { id: "2", title: "Missing Year" },
  ];
  assert.deepEqual(
    filterMovieResults(mixed, { year: "2024" }).map((i) => i.id),
    ["1"],
  );

  const noYears = [
    { id: "a", title: "Minimal A" },
    { id: "b", title: "Minimal B" },
  ];
  assert.deepEqual(
    filterMovieResults(noYears, { year: "2024" }).map((i) => i.id),
    ["a", "b"],
  );
});

test("filterMovieResults filters by format, genre, year, status, tag, and downloadStatus", () => {
  const items = [
    {
      id: "movie:550",
      title: "Fight Club",
      type: "Movie",
      genres: "Drama, Thriller",
      aired: "1999-10-15",
      status: "Released",
      CustomTag: '["Favorites"]',
      Downloaded: [1],
    },
    {
      id: "tv:1396",
      title: "Breaking Bad",
      type: "TV",
      genres: ["Crime", "Drama"],
      releaseDate: "2008-01-20",
      status: "Ended",
      CustomTag: "Completed",
      Downloaded: [],
    },
    {
      id: "movie:603",
      title: "The Matrix",
      type: "Movie",
      genres: [{ name: "Action" }, { name: "Science Fiction" }],
      year: 1999,
      status: "Released",
      CustomTag: "",
      Downloaded: [],
    },
    {
      id: "tv:94605",
      title: "Arcane",
      type: "Series",
      genres: "Animation, Sci-Fi, Action",
      release_date: "2021-11-06",
      status: "Returning Series",
      CustomTag: "Watching",
      Downloaded: [1, 2],
    },
  ];

  // Format
  assert.deepEqual(
    filterMovieResults(items, { format: "movie" }).map((i) => i.id),
    ["movie:550", "movie:603"],
  );
  assert.deepEqual(
    filterMovieResults(items, { format: "tv" }).map((i) => i.id),
    ["tv:1396", "tv:94605"],
  );

  // Genre (string, array, object array, Sci-Fi <-> Science Fiction alias)
  assert.deepEqual(
    filterMovieResults(items, { genre: "Sci-Fi" }).map((i) => i.id),
    ["movie:603", "tv:94605"],
  );
  assert.equal(matchesMovieGenre("Science Fiction", "Sci-Fi"), true);
  assert.equal(matchesMovieGenre("Sci-Fi", "Science Fiction"), true);

  // Year (exact and Older)
  assert.deepEqual(
    filterMovieResults(items, { year: "2021" }).map((i) => i.id),
    ["tv:94605"],
  );
  assert.deepEqual(
    filterMovieResults(items, { year: "Older" }).map((i) => i.id),
    ["movie:550", "tv:1396", "movie:603"],
  );

  // Status
  assert.equal(matchesMovieStatus("Returning Series", "airing"), true);
  assert.equal(matchesMovieStatus("Ended", "completed"), true);
  assert.equal(matchesMovieStatus("Released", "completed"), true);
  assert.deepEqual(
    filterMovieResults(items, { status: "airing" }).map((i) => i.id),
    ["tv:94605"],
  );
  assert.deepEqual(
    filterMovieResults(items, { status: "completed" }).map((i) => i.id),
    ["movie:550", "tv:1396", "movie:603"],
  );

  // Tag
  assert.deepEqual(
    filterMovieResults(items, { tag: "Favorites" }).map((i) => i.id),
    ["movie:550"],
  );
  assert.deepEqual(
    filterMovieResults(items, { tag: "downloads" }).map((i) => i.id),
    ["movie:550", "tv:94605"],
  );

  // Download status
  assert.deepEqual(
    filterMovieResults(items, { downloadStatus: "downloaded" }).map((i) => i.id),
    ["movie:550", "tv:94605"],
  );
  assert.deepEqual(
    filterMovieResults(items, { downloadStatus: "not_downloaded" }).map((i) => i.id),
    ["tv:1396", "movie:603"],
  );
});

test("sortMovieResults sorts by title, year, rating (missing last), and preserves order by default", () => {
  const items = [
    { id: "1", title: "Charlie", year: 2020, rating: 7.5 },
    { id: "2", title: "Alpha", year: null, score: null },
    { id: "3", title: "Bravo", releaseDate: "2023-05-01", rating: 9.1 },
  ];

  assert.deepEqual(
    sortMovieResults(items, "title_asc").map((i) => i.id),
    ["2", "3", "1"],
  );
  assert.deepEqual(
    sortMovieResults(items, "title_desc").map((i) => i.id),
    ["1", "3", "2"],
  );
  assert.deepEqual(
    sortMovieResults(items, "year_desc").map((i) => i.id),
    ["3", "1", "2"],
  );
  assert.deepEqual(
    sortMovieResults(items, "year_asc").map((i) => i.id),
    ["1", "3", "2"],
  );
  assert.deepEqual(
    sortMovieResults(items, "rating_desc").map((i) => i.id),
    ["3", "1", "2"],
  );
  assert.deepEqual(
    sortMovieResults(items, "").map((i) => i.id),
    ["1", "2", "3"],
  );
});
