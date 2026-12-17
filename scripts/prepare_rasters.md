# Lokale Raster für die Entwaldungsprüfung (`DEFORESTATION_PROVIDER=raster`)

Nur nötig, wenn ohne Whisp-API gearbeitet werden soll (z. B. kein Internet am Server oder eigene Datenhoheit).
Struktur (siehe `worker/chacra_worker/raster.py`), alle Ebenen einer Zone im **gleichen Raster** (EPSG:4326, ~0,0001° ≈ 10 m):

```
RASTER_DIR/zonas.json                      {"villa_rica": {"bbox": [-75.40, -10.85, -75.10, -10.60], "nombre": "Villa Rica"}}
RASTER_DIR/villa_rica/jrc_bosque2020.tif   1 = Wald 2020 (JRC GFC2020)
RASTER_DIR/villa_rica/hansen_perdida.tif   Verlustjahr - 2000 (Hansen GFC)
RASTER_DIR/villa_rica/geobosques_perdida.tif  Verlustjahr - 2000 (Geobosques)
RASTER_DIR/villa_rica/alertas_perdida.tif  Jahr - 2000 (GLAD-S2)
RASTER_DIR/villa_rica/radd_perdida.tif     Jahr - 2000 (RADD, optional)
RASTER_DIR/villa_rica/worldcover2020.tif   ESA WorldCover 2020
RASTER_DIR/villa_rica/natural2020.tif      Natural Forests 2020, 0–100 (optional)
RASTER_DIR/villa_rica/altura2020.tif       Kronenhöhe 2020 in m (optional)
```

NoData = 255 (uint8). Jahreswerte als „Jahr − 2000“ (z. B. 22 = 2022).

## Mit Google Earth Engine (Python-API, kostenloses Non-Profit-/Forschungskonto)

```python
import ee; ee.Initialize(project="IHR-PROJEKT")
bbox = ee.Geometry.Rectangle([-75.40, -10.85, -75.10, -10.60])
scale, crs = 10, "EPSG:4326"
layers = {
  "jrc_bosque2020": ee.ImageCollection("JRC/GFC2020/V2").mosaic().unmask(0).uint8(),
  "hansen_perdida": ee.Image("UMD/hansen/global_forest_change_2024_v1_12").select("lossyear").selfMask().unmask(255).uint8(),
  "worldcover2020": ee.ImageCollection("ESA/WorldCover/v100").first().uint8(),
  # GLAD-S2 / RADD: Asset-Namen im GEE-Katalog bzw. bei GFW prüfen (ändern sich mit neuen Versionen)
}
for name, img in layers.items():
    ee.batch.Export.image.toDrive(image=img.clip(bbox), description=name, folder="chacra_rasters",
        region=bbox, scale=scale, crs=crs, maxPixels=1e10, fileFormat="GeoTIFF").start()
```

Die Asset-IDs (Versionen) vor dem Export im GEE-Datenkatalog prüfen; Hansen erscheint jährlich neu.
Geobosques: Download als GeoTIFF unter https://geobosques.minam.gob.pe (Pérdida de bosque, año), dann mit
`gdalwarp -te W S E N -tr 0.0001 0.0001 -t_srs EPSG:4326 -dstnodata 255 in.tif geobosques_perdida.tif` und
`gdal_calc.py --calc "where(A>0, A-2000, 255)"` auf das Schema bringen.

## In Betrieb nehmen

```bash
docker compose cp ./rasters/. worker:/data/rasters/    # oder Volume "rasters" befüllen
# .env: DEFORESTATION_PROVIDER=raster, WORKER_WITH_RASTER=true
docker compose up -d --build worker
```

Parzellen außerhalb aller Zonen erhalten den Status „error“ („Error en el análisis: Parzelle liegt außerhalb der vorbereiteten Raster-Zonen“) und sind in der App sichtbar.
