# GPX export and Garmin Connect

ApolloRun generates GPX 1.1 in the browser from the selected course or recorded activity. Saved items remain downloadable offline after the application shell has been cached. Location coordinates use WGS84 and GPX names the latitude and longitude attributes individually. A course retains every coordinate of its ordered LineString. Planned GPX includes endpoint elevations in metres when a dataset declares them reliable. The shipped Copernicus surface-model estimates appear in the app profile and are omitted from planned GPX. Missing heights and interior points without elevation have no elevation field.

Recorded runs include UTC ISO timestamps on accepted GPS fixes. Pausing, resuming and gaps greater than 35 seconds start another track segment. The exporter preserves these breaks. GPS elevations are included when the device reports finite altitude and vertical uncertainty at most 20 m. Mobile providers can use different vertical datums and GPS heights may differ from a watch or DEM.

## Import a planned course

1. Download the planned route using **Export to Garmin** or the GPX control in Saved.
2. On a phone, share or open the GPX with Garmin Connect. On Garmin Connect Web, choose **Training & Planning › Courses › Import** and select the file.
3. Choose the Running course type, give the course a recognizable name and save it.
4. In Garmin Connect, choose **Send to Device**, select the paired watch and sync.
5. On a Forerunner 945, open the course under **Navigation › Courses**. The watch's **Follow Course** routing preference preserves the imported path when following it.

Garmin documents the course import, transfer and watch navigation separately. [Course import](https://support.garmin.com/en-US/?faq=wKuZXCaZRP4mWPX5aRz5h5) · [Forerunner 945 courses](https://www8.garmin.com/manuals/webhelp/forerunner945/EN-US/GUID-5046014D-7ECC-4D01-9ED3-41E44055F579.html) · [Forerunner 945 routing settings](https://www8.garmin.com/manuals/webhelp/forerunner945/EN-US/GUID-4D9C1A64-B6FE-466C-87D7-5A31C3CFDED5.html)

## Import a completed activity

Open **Saved › Runs**, choose a recorded run, then export its activity GPX. On Garmin Connect Web choose **Import Data** and select the file. Garmin requires timestamps for activity imports. The user controls each transfer to Garmin. [Garmin activity import](https://support.garmin.com/en-CA/?faq=Ht3ZP52Kju075uKvqTqu99) · [Activity file requirements](https://support.garmin.com/en-IN/?faq=j3epr66mmJ0V26Yq0SO6IA)

## Verification and limitations

Unit tests cover latitude/longitude, GPX XML escaping, continuity, per-point elevation, timestamps and pause segmentation. The reference schema is published by Topografix. Run the extra schema test with a local official XSD and libxml2's xmllint installed. [GPX 1.1 specification](https://www.topografix.com/GPX/1/1/) · [Download schema](https://www.topografix.com/GPX/1/1/gpx.xsd)

```sh
cd frontend
curl -fLsS https://www.topografix.com/GPX/1/1/gpx.xsd -o /tmp/gpx11.xsd
GPX_SCHEMA=/tmp/gpx11.xsd npm test -- src/gpx.test.ts
```

Physical Forerunner 945 receiving, display, navigation prompts, elapsed-time interpretation across GPX segment breaks and Garmin Connect account import require manual verification. Check the map, distance, point order and discontinuities on the watch and in the account before relying on a course. TCX Course with CoursePoint cues is a potential extension for explicit turn instructions. It would need separate schema and device validation. GPX export currently supplies track geometry.
