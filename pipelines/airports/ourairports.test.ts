import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, toAirports } from "./ourairports.js";

const HEADER = "id,ident,type,name,latitude_deg,longitude_deg,elevation_ft,continent,iso_country,iso_region,municipality,scheduled_service,gps_code,iata_code,local_code,home_link,wikipedia_link,keywords";

test("parseCsv reads quoted commas and doubled quotes", () => {
  assert.deepEqual(parseCsv('a,"b, c","d ""e"""\r\n1,2,3\n'), [["a", "b, c", 'd "e"'], ["1", "2", "3"]]);
});

test("toAirports keeps scheduled large and medium airports with IATA codes, sorted by code", () => {
  const csv = [
    HEADER,
    '2,KSFO,large_airport,"San Francisco International Airport",37.61899948120117,-122.375,13,NA,US,US-CA,"San Francisco, CA",yes,KSFO,SFO,SFO,,,',
    '1,RJTT,large_airport,"Tokyo Haneda International Airport",35.552299,139.779999,35,AS,JP,JP-13,Tokyo,yes,RJTT,HND,,,,',
    "3,XXXX,small_airport,Tiny Strip,1,1,0,NA,US,US-CA,Nowhere,yes,,TNY,,,,",
    "4,YYYY,medium_airport,No Service,1,1,0,NA,US,US-CA,Nowhere,no,,NSV,,,,",
    "5,ZZZZ,medium_airport,No Code,1,1,0,NA,US,US-CA,Nowhere,yes,,,,,,",
  ].join("\n");
  assert.deepEqual(toAirports(parseCsv(csv)), [
    { iata: "HND", name: "Tokyo Haneda International Airport", country: "JP", region: "JP-13", lat: 35.5523, lon: 139.78 },
    { iata: "SFO", name: "San Francisco International Airport", country: "US", region: "US-CA", lat: 37.619, lon: -122.375 },
  ]);
});

test("when two airports share a code, the large one wins", () => {
  const csv = [
    HEADER,
    "1,AAAA,medium_airport,Old Field,1,1,0,NA,US,US-CA,X,yes,,ABC,,,,",
    "2,BBBB,large_airport,New Field,2,2,0,NA,US,US-CA,X,yes,,ABC,,,,",
  ].join("\n");
  assert.deepEqual(toAirports(parseCsv(csv)).map((a) => a.name), ["New Field"]);
});

test("a CSV without the expected columns fails with the column's name", () => {
  assert.throws(() => toAirports(parseCsv("id,name\n1,x\n")), /iata_code/);
});

test("Chinese provinces use their current ISO 3166-2 letter codes", () => {
  const csv = [
    HEADER,
    '1,ZBAA,large_airport,"Beijing Capital International Airport",40.08,116.58,116,AS,CN,CN-11,Beijing,yes,ZBAA,PEK,,,,',
    '2,ZWWW,large_airport,"Urumqi Diwopu International Airport",43.9,87.47,2125,AS,CN,CN-65,Urumqi,yes,ZWWW,URC,,,,',
    '3,ZSPD,large_airport,"Shanghai Pudong International Airport",31.14,121.8,13,AS,CN,CN-SH,Shanghai,yes,ZSPD,PVG,,,,',
  ].join("\n");
  assert.deepEqual(toAirports(parseCsv(csv)).map((a) => a.region), ["CN-BJ", "CN-SH", "CN-XJ"]);
});

test("a Chinese region code with no known letter form is kept as printed", () => {
  const csv = [HEADER, "1,XXXX,large_airport,Somewhere,1,1,0,AS,CN,CN-99,X,yes,,ZZZ,,,,"].join("\n");
  assert.deepEqual(toAirports(parseCsv(csv)).map((a) => a.region), ["CN-99"]);
});
